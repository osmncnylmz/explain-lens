import { useRef, useState, type DragEvent } from 'react'
import type { PlanParseError } from '../analysis/parse'
import { SAMPLE_PLANS, type SamplePlan } from '../samples'
import { AlertIcon, CheckIcon, CopyIcon, UploadIcon } from './Icons'
import { CodeBlock } from './primitives'

const EXPLAIN_SNIPPET = `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
SELECT ...;`

const MAX_FILE_BYTES = 12 * 1024 * 1024

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true)
            setTimeout(() => {
              setCopied(false)
            }, 1600)
          })
          .catch(() => {
            setCopied(false)
          })
      }}
      className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-2xs font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
    >
      {copied ? <CheckIcon width={12} height={12} /> : <CopyIcon width={12} height={12} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

export function PlanInput({
  value,
  onChange,
  onSubmit,
  onSelectSample,
  onFileError,
  error,
  busy,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onSelectSample: (sample: SamplePlan) => void
  onFileError: (message: string) => void
  error: PlanParseError | null
  busy: boolean
}) {
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const readFile = (file: File): void => {
    if (file.size > MAX_FILE_BYTES) {
      onFileError(
        'That file is ' +
          Math.round(file.size / 1024 / 1024) +
          ' MB. Plans this large are almost always the wrong file - the limit here is 12 MB.',
      )
      return
    }
    file
      .text()
      .then((text) => {
        onChange(text)
      })
      .catch(() => {
        onFileError('The file could not be read.')
      })
  }

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file) readFile(file)
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 lg:py-16">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          Read a PostgreSQL query plan at a glance.
        </h1>
        <p className="mt-3 text-md leading-relaxed text-ink-muted">
          Paste <code className="font-mono text-sm text-ink">EXPLAIN (ANALYZE, BUFFERS,</code>{' '}
          <code className="font-mono text-sm text-ink">FORMAT JSON)</code> output and get the tree,
          the time each node really spent, and a list of the things worth fixing. Everything runs in
          this tab - no upload, no account, works offline.
        </p>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => {
              setDragging(false)
            }}
            onDrop={onDrop}
            className={
              'relative rounded-xl border-2 border-dashed transition-colors ' +
              'focus-within:border-accent focus-within:ring-1 focus-within:ring-accent ' +
              (dragging ? 'border-accent bg-accent-soft' : 'border-line bg-surface')
            }
          >
            <label htmlFor="plan-input" className="sr-only">
              EXPLAIN JSON
            </label>
            <textarea
              id="plan-input"
              value={value}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              onChange={(event) => {
                onChange(event.target.value)
              }}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') onSubmit()
              }}
              placeholder={'[\n  {\n    "Plan": {\n      "Node Type": "Seq Scan",\n      ...'}
              className="scroll-shell block h-64 w-full resize-y rounded-[10px] bg-transparent p-4 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-subtle focus:outline-none sm:h-72"
              aria-describedby={error ? 'plan-input-error' : 'plan-input-help'}
              aria-invalid={error !== null}
            />
            {dragging && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[10px] bg-accent-soft/90 text-sm font-medium text-accent">
                Drop the .json file
              </div>
            )}
          </div>

          {error && (
            <div
              id="plan-input-error"
              role="alert"
              className="mt-3 flex gap-2.5 rounded-lg border border-critical-line bg-critical-soft p-3"
            >
              <AlertIcon className="mt-0.5 shrink-0 text-critical" width={15} height={15} />
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{error.message}</p>
                {error.hint !== undefined && (
                  <p className="mt-1 text-sm text-ink-muted">{error.hint}</p>
                )}
                {error.detail !== undefined && (
                  <p className="mt-1.5 font-mono text-xs break-all text-ink-subtle">
                    {error.detail}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSubmit}
              disabled={busy}
              className="inline-flex h-9 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {busy ? 'Analysing...' : 'Visualise plan'}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:border-line-strong"
            >
              <UploadIcon width={14} height={14} />
              Choose a file
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.txt,application/json,text/plain"
              // Opened by the button above, so it is labelled but kept out of
              // the tab order rather than sitting there as a second stop.
              aria-label="Plan JSON file"
              tabIndex={-1}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) readFile(file)
                event.target.value = ''
              }}
            />
            <p id="plan-input-help" className="text-xs text-ink-subtle">
              or drop a file above.{' '}
              <kbd className="rounded border border-line bg-surface-sunken px-1 py-px font-mono text-2xs text-ink-muted">
                Cmd/Ctrl + Enter
              </kbd>{' '}
              to run.
            </p>
          </div>

          <div className="mt-8">
            <h2 className="text-2xs font-semibold tracking-[0.08em] text-ink-subtle uppercase">
              Or start from a real plan
            </h2>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {SAMPLE_PLANS.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => {
                    onSelectSample(sample)
                  }}
                  className="rounded-lg border border-line bg-surface p-3 text-left transition-colors hover:border-accent-line hover:bg-accent-soft"
                >
                  <span className="block text-sm font-medium text-ink">{sample.title}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-ink-muted">
                    {sample.blurb}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <aside className="space-y-4">
          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="text-sm font-semibold text-ink">Capturing a plan</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
              Run this in psql or any client. <code className="font-mono">ANALYZE</code> actually
              executes the statement, so be careful with writes - wrap them in a transaction you
              roll back.
            </p>
            <div className="mt-3">
              <CodeBlock label="sql">{EXPLAIN_SNIPPET}</CodeBlock>
              <div className="mt-2 flex justify-end">
                <CopyButton text={EXPLAIN_SNIPPET} />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="text-sm font-semibold text-ink">What it accepts</h2>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-ink-muted">
              <li>The array PostgreSQL emits, or a single unwrapped object.</li>
              <li>
                psql&apos;s aligned output, with the <code className="font-mono">QUERY PLAN</code>{' '}
                header and trailing <code className="font-mono">+</code> markers still attached.
              </li>
              <li>
                A plan without <code className="font-mono">ANALYZE</code> - you get the tree and the
                estimates, but no timings.
              </li>
              <li>
                <code className="font-mono">BUFFERS</code> and{' '}
                <code className="font-mono">VERBOSE</code> output, if present, is shown in the node
                panel.
              </li>
            </ul>
          </div>
        </aside>
      </div>
    </div>
  )
}
