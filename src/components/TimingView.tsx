import { useMemo, useState } from 'react'
import { formatDuration, formatPercent, formatRows } from '../analysis/format'
import { heatColor, heatFromShare, type ThemeMode } from '../analysis/heat'
import type { Finding } from '../analysis/rules'
import type { ParsedPlan } from '../types/plan'
import { SEVERITY_STYLE } from './severity'

const INITIAL_ROWS = 25

function SeverityMark({ severity, title }: { severity: Finding['severity']; title: string }) {
  const style = SEVERITY_STYLE[severity]
  return (
    <span className="shrink-0" title={title}>
      <style.Icon width={12} height={12} className={style.text} />
    </span>
  )
}

export function TimingView({
  plan,
  findingsByNode,
  selectedId,
  onSelect,
  mode,
}: {
  plan: ParsedPlan
  findingsByNode: ReadonlyMap<string, Finding[]>
  selectedId: string | null
  onSelect: (id: string) => void
  mode: ThemeMode
}) {
  const [showAll, setShowAll] = useState(false)

  const ranked = useMemo(
    () => [...plan.nodes].sort((a, b) => b.exclusiveMs - a.exclusiveMs),
    [plan],
  )
  const max = ranked[0]?.exclusiveMs ?? 0
  const rows = showAll ? ranked : ranked.slice(0, INITIAL_ROWS)

  if (!plan.hasTimings) {
    return (
      <div className="flex flex-1 items-center justify-center p-10 text-center">
        <p className="max-w-sm text-sm text-ink-muted">
          This plan was captured without <code className="font-mono">ANALYZE</code>, so there are no
          measured timings to break down. Re-run the statement with{' '}
          <code className="font-mono">EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)</code> to see where
          the time goes.
        </p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
        <p className="text-xs text-ink-muted">
          Self time per node, loops already multiplied in. Bars are relative to the slowest.
        </p>
      </div>

      <div className="scroll-shell min-h-0 flex-1 overflow-auto">
        <ol className="divide-y divide-line">
          {rows.map((node, index) => {
            const findings = findingsByNode.get(node.id) ?? []
            const worst = findings[0]
            const width = max > 0 ? Math.max((node.exclusiveMs / max) * 100, node.exclusiveMs > 0 ? 0.75 : 0) : 0
            return (
              <li key={node.id}>
                <button
                  type="button"
                  onClick={() => {
                    onSelect(node.id)
                  }}
                  aria-current={selectedId === node.id}
                  className={
                    'flex w-full items-center gap-3 px-3 py-2 text-left transition-colors ' +
                    (selectedId === node.id ? 'bg-accent-soft' : 'hover:bg-surface-sunken')
                  }
                >
                  <span className="w-5 shrink-0 text-right text-2xs text-ink-subtle tnum">
                    {index + 1}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-1.5">
                      <span className="truncate text-sm font-medium text-ink">{node.nodeType}</span>
                      {node.relationName !== null && (
                        <span className="truncate text-xs text-ink-muted">{node.relationName}</span>
                      )}
                      {node.loops > 1 && (
                        <span className="shrink-0 text-2xs text-ink-subtle tnum">
                          x{formatRows(node.loops)}
                        </span>
                      )}
                      {worst && (
                        <SeverityMark
                          severity={worst.severity}
                          title={findings.map((finding) => finding.title).join('\n')}
                        />
                      )}
                    </span>
                    <span className="mt-1 block h-2 w-full overflow-hidden rounded-full bg-surface-inset">
                      <span
                        className="block h-full rounded-full"
                        style={{
                          width: width + '%',
                          backgroundColor: heatColor(heatFromShare(node.exclusiveShare), mode),
                        }}
                      />
                    </span>
                  </span>

                  <span className="w-24 shrink-0 text-right">
                    <span className="block text-sm font-medium text-ink tnum">
                      {formatDuration(node.exclusiveMs)}
                    </span>
                    <span className="block text-2xs text-ink-subtle tnum">
                      {formatPercent(node.exclusiveShare, node.exclusiveShare < 0.1 ? 1 : 0)}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>

        {ranked.length > INITIAL_ROWS && (
          <div className="border-t border-line p-3">
            <button
              type="button"
              onClick={() => {
                setShowAll((value) => !value)
              }}
              className="rounded-md border border-line px-2.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              {showAll ? 'Show top ' + INITIAL_ROWS : 'Show all ' + ranked.length + ' nodes'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
