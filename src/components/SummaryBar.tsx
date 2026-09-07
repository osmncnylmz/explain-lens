import { formatDuration, formatPercent, formatRatio } from '../analysis/format'
import type { ParsedPlan } from '../types/plan'

function Stat({
  label,
  value,
  detail,
  onClick,
  emphasis = false,
}: {
  label: string
  value: string
  detail?: string | undefined
  onClick?: (() => void) | undefined
  emphasis?: boolean
}) {
  // Spans rather than divs: half of these render inside a <button>, which is
  // only allowed to contain phrasing content.
  const body = (
    <>
      <span className="block text-2xs font-medium tracking-[0.08em] text-ink-subtle uppercase">
        {label}
      </span>
      <span
        className={
          'mt-1 block truncate tnum ' +
          (emphasis ? 'text-xl font-semibold text-ink' : 'text-md font-medium text-ink')
        }
      >
        {value}
      </span>
      {detail !== undefined && (
        <span className="mt-0.5 block truncate text-xs text-ink-muted" title={detail}>
          {detail}
        </span>
      )}
    </>
  )

  const className =
    'min-w-0 rounded-lg border border-line bg-surface px-3.5 py-3 text-left transition-colors'

  return onClick ? (
    <button type="button" onClick={onClick} className={className + ' hover:border-accent-line hover:bg-accent-soft'}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  )
}

export function SummaryBar({
  plan,
  onSelectNode,
}: {
  plan: ParsedPlan
  onSelectNode: (nodeId: string) => void
}) {
  const { summary } = plan
  const slowest = summary.slowestNodeId === null ? null : plan.byId.get(summary.slowestNodeId)
  const worst =
    summary.worstEstimateNodeId === null ? null : plan.byId.get(summary.worstEstimateNodeId)

  return (
    <section aria-label="Plan summary" className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
      <Stat
        label="Execution"
        value={plan.hasTimings ? formatDuration(summary.executionTimeMs ?? summary.totalTimeMs) : 'not measured'}
        detail={
          plan.hasTimings
            ? summary.triggerTimeMs > 0
              ? 'plus ' + formatDuration(summary.triggerTimeMs) + ' in triggers'
              : undefined
            : 'run with ANALYZE for timings'
        }
        emphasis
      />
      <Stat
        label="Planning"
        value={formatDuration(summary.planningTimeMs)}
        detail={
          summary.planningTimeMs !== null && summary.executionTimeMs
            ? formatPercent(summary.planningTimeMs / summary.executionTimeMs, 0) + ' of execution'
            : undefined
        }
      />
      <Stat
        label="Nodes"
        value={String(summary.nodeCount)}
        detail={summary.maxDepth + ' levels deep'}
      />
      <Stat
        label="Slowest node (self)"
        value={slowest ? formatDuration(slowest.exclusiveMs) : '-'}
        detail={slowest ? slowest.label + ' - ' + formatPercent(slowest.exclusiveShare) : undefined}
        {...(slowest ? { onClick: () => { onSelectNode(slowest.id) } } : {})}
      />
      <Stat
        label="Worst estimate"
        value={worst?.estimateError ? formatRatio(worst.estimateError) : '-'}
        detail={
          worst
            ? (worst.estimateDirection === 'under' ? 'under-estimated at ' : 'over-estimated at ') +
              worst.label
            : undefined
        }
        {...(worst ? { onClick: () => { onSelectNode(worst.id) } } : {})}
      />
    </section>
  )
}
