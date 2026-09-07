import {
  formatDuration,
  formatKb,
  formatPercent,
  formatRatio,
  formatRows,
  formatRowsCompact,
} from '../analysis/format'
import type { Finding } from '../analysis/rules'
import type { PlanNode } from '../types/plan'
import { ChevronDown, ChevronRight } from './Icons'
import { Chip } from './primitives'
import { severityStyle } from './severity'

/** Short name of what the node reads, when there is one. */
function targetOf(node: PlanNode): string | null {
  if (node.relationName) return node.relationName + (node.alias && node.alias !== node.relationName ? ' ' + node.alias : '')
  if (node.cteName) return node.cteName
  const fn = node.raw['Function Name']
  return typeof fn === 'string' ? fn : null
}

function estimateTone(error: number): 'warning' | 'critical' {
  return error >= 100 ? 'critical' : 'warning'
}

function FindingMarks({ findings }: { findings: readonly Finding[] }) {
  if (findings.length === 0) return null
  const title = findings.map((finding) => finding.title).join('\n')
  return (
    <span className="flex shrink-0 items-center gap-0.5" title={title}>
      {findings.slice(0, 3).map((finding) => {
        const style = severityStyle(finding.severity)
        return (
          <style.Icon key={finding.id} width={13} height={13} className={style.text} strokeWidth={1.7} />
        )
      })}
      {findings.length > 3 && (
        <span className="text-2xs font-medium text-ink-subtle">+{findings.length - 3}</span>
      )}
      <span className="sr-only">
        {findings.length} {findings.length === 1 ? 'finding' : 'findings'}
      </span>
    </span>
  )
}

export function PlanNodeCard({
  node,
  heat,
  selected,
  expanded,
  hasChildren,
  findings,
  showTimings,
  showBuffers,
  onToggle,
}: {
  node: PlanNode
  heat: string
  selected: boolean
  expanded: boolean
  hasChildren: boolean
  findings: readonly Finding[]
  showTimings: boolean
  showBuffers: boolean
  onToggle: () => void
}) {
  const target = targetOf(node)
  const buffers = node.buffers
  const bufferTotal = buffers.sharedHit + buffers.sharedRead + buffers.localHit + buffers.localRead
  const tempTotal = buffers.tempRead + buffers.tempWritten

  return (
    <div
      className={
        'relative overflow-hidden rounded-lg border bg-surface transition-colors ' +
        (selected
          ? 'border-accent ring-1 ring-accent'
          : 'border-line hover:border-line-strong')
      }
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-[3px]"
        style={{ backgroundColor: showTimings ? heat : 'var(--line-strong)' }}
      />
      <div className="py-2 pr-2.5 pl-3">
        <div className="flex items-start gap-2">
          {hasChildren ? (
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              onClick={(event) => {
                event.stopPropagation()
                onToggle()
              }}
              className="-my-0.5 -ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-subtle hover:bg-surface-sunken hover:text-ink"
            >
              {expanded ? (
                <ChevronDown width={13} height={13} />
              ) : (
                <ChevronRight width={13} height={13} />
              )}
            </button>
          ) : (
            <span aria-hidden="true" className="-ml-0.5 w-5 shrink-0" />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
              <span className="text-sm font-semibold text-ink">{node.nodeType}</span>
              {target !== null && <span className="text-sm text-ink-muted">on {target}</span>}
              {node.indexName !== null && (
                <span className="font-mono text-xs text-ink-subtle">{node.indexName}</span>
              )}
              {node.subplanName !== null && (
                <Chip tone="info">{node.subplanName}</Chip>
              )}
              {node.neverExecuted && <Chip tone="neutral">never executed</Chip>}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {node.actualRowsPerLoop !== null && !node.neverExecuted && (
                <Chip title="Actual rows per loop, and what the planner estimated">
                  <span className="font-medium text-ink">
                    {formatRowsCompact(node.actualRowsPerLoop)}
                  </span>
                  <span className="text-ink-subtle">rows</span>
                  {node.planRows !== null && (
                    <span className="text-ink-subtle">
                      / est {formatRowsCompact(node.planRows)}
                    </span>
                  )}
                </Chip>
              )}
              {node.estimateError !== null && node.estimateError >= 2 && (
                <Chip
                  tone={estimateTone(node.estimateError)}
                  title={
                    'Estimated ' +
                    formatRows(node.planRows) +
                    ', actual ' +
                    formatRows(node.actualRowsPerLoop)
                  }
                >
                  {formatRatio(node.estimateError)}{' '}
                  {node.estimateDirection === 'under' ? 'more' : 'fewer'} than planned
                </Chip>
              )}
              {node.loops > 1 && (
                <Chip
                  tone={node.loops >= 1000 ? 'warning' : 'neutral'}
                  title="Times this node was executed. Its reported time is per loop."
                >
                  <span className="text-ink-subtle">loops</span>
                  <span className="font-medium text-ink">{formatRows(node.loops)}</span>
                </Chip>
              )}
              {node.sortMethod !== null && (
                <Chip tone={node.sortSpaceType === 'Disk' ? 'warning' : 'neutral'}>
                  {node.sortMethod}
                  {node.sortSpaceUsedKb !== null && ' - ' + formatKb(node.sortSpaceUsedKb)}
                </Chip>
              )}
              {node.hashBatches !== null && node.hashBatches > 1 && (
                <Chip tone="warning">{node.hashBatches} hash batches</Chip>
              )}
              {node.heapFetches !== null && node.heapFetches > 0 && (
                <Chip tone={node.heapFetches > (node.actualRowsTotal ?? 0) * 0.5 ? 'warning' : 'neutral'}>
                  {formatRowsCompact(node.heapFetches)} heap fetches
                </Chip>
              )}
              {showBuffers && bufferTotal > 0 && (
                <Chip title="Buffer blocks: cache hits and reads, summed over every loop">
                  <span className="text-ink-subtle">buffers</span>
                  <span>{formatRowsCompact(buffers.sharedHit + buffers.localHit)} hit</span>
                  {buffers.sharedRead + buffers.localRead > 0 && (
                    <span>· {formatRowsCompact(buffers.sharedRead + buffers.localRead)} read</span>
                  )}
                </Chip>
              )}
              {tempTotal > 0 && (
                <Chip tone="warning">{formatRowsCompact(tempTotal)} temp blocks</Chip>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-start gap-2">
            <FindingMarks findings={findings} />
            {showTimings && (
              <div className="text-right">
                <div className="text-sm font-semibold text-ink tnum">
                  {formatDuration(node.exclusiveMs)}
                </div>
                <div className="text-2xs text-ink-subtle tnum">
                  {formatPercent(node.exclusiveShare, node.exclusiveShare < 0.1 ? 1 : 0)} self
                  {node.exclusiveClamped && ' *'}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
