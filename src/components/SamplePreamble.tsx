import { useState } from 'react'
import type { SamplePlan } from '../samples'
import { ChevronDown, ChevronRight, CloseIcon } from './Icons'
import { CodeBlock } from './primitives'

/** Context strip shown above a bundled sample, explaining what it demonstrates. */
export function SamplePreamble({
  sample,
  onDismiss,
}: {
  sample: SamplePlan
  onDismiss: () => void
}) {
  const [open, setOpen] = useState(false)
  const sql = sample.setup.length > 0 ? sample.setup.join('\n') + '\n\n' + sample.sql : sample.sql

  return (
    <section className="shrink-0 rounded-xl border border-accent-line bg-accent-soft">
      <div className="flex items-start gap-3 px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2 className="text-sm font-semibold text-ink">{sample.title}</h2>
            <span className="text-2xs tracking-wide text-ink-subtle uppercase">sample plan</span>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-ink-muted">{sample.story}</p>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => {
              setOpen((value) => !value)
            }}
            className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            {open ? <ChevronDown width={12} height={12} /> : <ChevronRight width={12} height={12} />}
            {open ? 'Hide the query' : 'Show the query'}
          </button>
          {open && (
            <div className="mt-2 max-w-3xl">
              <CodeBlock label="sql">{sql}</CodeBlock>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Hide sample description"
          className="-mr-1 rounded p-1 text-ink-subtle transition-colors hover:bg-surface hover:text-ink"
        >
          <CloseIcon width={14} height={14} />
        </button>
      </div>
    </section>
  )
}
