import {
  formatBlocks,
  formatDuration,
  formatPercent,
  formatRatio,
  formatRows,
} from '../analysis/format'
import type { ParsedPlan, PlanNode } from '../types/plan'
import { Chip, Field, SectionTitle } from './primitives'

/** Keys rendered by a dedicated section, so the raw dump does not repeat them. */
const HANDLED_KEYS = new Set([
  'Plans',
  'Node Type',
  'Strategy',
  'Partial Mode',
  'Parallel Aware',
  'Async Capable',
  'Parent Relationship',
  'Subplan Name',
  'Relation Name',
  'Index Name',
  'Alias',
  'CTE Name',
  'Schema',
  'Actual Startup Time',
  'Actual Total Time',
  'Actual Rows',
  'Actual Loops',
  'Plan Rows',
  'Plan Width',
  'Startup Cost',
  'Total Cost',
  'Rows Removed by Filter',
  'Shared Hit Blocks',
  'Shared Read Blocks',
  'Shared Dirtied Blocks',
  'Shared Written Blocks',
  'Local Hit Blocks',
  'Local Read Blocks',
  'Local Dirtied Blocks',
  'Local Written Blocks',
  'Temp Read Blocks',
  'Temp Written Blocks',
])

const CONDITION_KEYS = [
  'Filter',
  'Index Cond',
  'Recheck Cond',
  'Join Filter',
  'Hash Cond',
  'Merge Cond',
  'TID Cond',
  'One-Time Filter',
  'Cache Key',
  'Group Key',
  'Sort Key',
  'Presorted Key',
  'Hash Key',
  'Partition Key',
  'Output',
] as const

function renderValue(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 6 })
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

function BufferRow({ label, values }: { label: string; values: [string, number][] }) {
  if (values.every(([, value]) => value === 0)) return null
  return (
    <tr className="border-t border-line">
      <th scope="row" className="py-1 pr-3 text-left font-medium text-ink-muted">
        {label}
      </th>
      {values.map(([key, value]) => (
        <td key={key} className="py-1 pr-3 text-right text-ink tnum">
          {value === 0 ? <span className="text-ink-subtle">-</span> : formatBlocks(value)}
        </td>
      ))}
    </tr>
  )
}

/**
 * Shows the arithmetic behind the node's self time. Exclusive time is the
 * number the whole UI is ranked by, so it should be possible to check it by
 * hand rather than taken on trust.
 */
function TimeBreakdown({ node, plan }: { node: PlanNode; plan: ParsedPlan }) {
  const subtracted = node.children.filter((child) => child.parentRelationship !== 'InitPlan')
  return (
    <div className="rounded-md border border-line bg-surface-sunken p-2.5 font-mono text-xs">
      <div className="flex justify-between gap-3">
        <span className="text-ink-muted">
          subtree ({formatDuration(node.actualTotalTimeMs)}
          {node.loops > 1 ? ' x ' + formatRows(node.loops) + ' loops' : ''})
        </span>
        <span className="text-ink tnum">{formatDuration(node.inclusiveMs)}</span>
      </div>
      {subtracted.map((child) => (
        <div key={child.id} className="flex justify-between gap-3">
          <span className="truncate text-ink-muted">- {child.nodeType}</span>
          <span className="shrink-0 text-ink tnum">{formatDuration(child.inclusiveMs)}</span>
        </div>
      ))}
      {node.initPlanCharges.map((charge) => (
        <div key={charge.nodeId} className="flex justify-between gap-3">
          <span className="truncate text-ink-muted" title="Charged here because this node consumes its result">
            - {charge.label}
          </span>
          <span className="shrink-0 text-ink tnum">{formatDuration(charge.ms)}</span>
        </div>
      ))}
      <div className="mt-1 flex justify-between gap-3 border-t border-line pt-1">
        <span className="font-semibold text-ink">= self</span>
        <span className="font-semibold text-ink tnum">{formatDuration(node.exclusiveMs)}</span>
      </div>
      {node.exclusiveClamped && (
        <p className="mt-1.5 font-sans text-2xs leading-snug text-warning">
          The children add up to more than the parent. Under a Gather that is normal, since each
          worker&apos;s time is counted separately, so the self time is clamped to zero.
        </p>
      )}
      {!plan.hasTimings && (
        <p className="mt-1.5 font-sans text-2xs text-ink-subtle">No ANALYZE data in this plan.</p>
      )}
    </div>
  )
}

export function NodeDetailPanel({ node, plan }: { node: PlanNode; plan: ParsedPlan }) {
  const conditions = CONDITION_KEYS.flatMap((key) => {
    const value = node.raw[key]
    if (value === undefined) return []
    return [{ key, text: Array.isArray(value) ? value.join('\n') : renderValue(value) }]
  })
  const conditionKeys = new Set<string>(conditions.map((condition) => condition.key))
  const extras = Object.entries(node.raw).filter(
    ([key]) => !HANDLED_KEYS.has(key) && !conditionKeys.has(key),
  )
  const buffers = node.buffers

  return (
    <div className="scroll-shell min-h-0 flex-1 space-y-4 overflow-auto p-3">
      <header>
        <h3 className="text-md leading-snug font-semibold text-ink">{node.nodeType}</h3>
        <p className="mt-0.5 text-sm text-ink-muted">{node.label}</p>
        <div className="mt-2 flex flex-wrap gap-1">
          {node.parentRelationship !== null && <Chip>{node.parentRelationship} child</Chip>}
          {node.subplanName !== null && <Chip tone="info">{node.subplanName}</Chip>}
          {node.neverExecuted && <Chip tone="warning">never executed</Chip>}
          <Chip title="Position in the plan tree">depth {node.depth}</Chip>
        </div>
      </header>

      {plan.hasTimings && (
        <section className="space-y-2">
          <SectionTitle>Time</SectionTitle>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            <Field label="Self time">
              {formatDuration(node.exclusiveMs)}{' '}
              <span className="text-ink-subtle">({formatPercent(node.exclusiveShare, 1)})</span>
            </Field>
            <Field label="Subtree time">{formatDuration(node.inclusiveMs)}</Field>
            <Field label="Per loop (total)">{formatDuration(node.actualTotalTimeMs)}</Field>
            <Field label="Per loop (startup)">{formatDuration(node.actualStartupTimeMs)}</Field>
          </dl>
          <TimeBreakdown node={node} plan={plan} />
        </section>
      )}

      <section className="space-y-2">
        <SectionTitle>Rows</SectionTitle>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          <Field label="Actual (per loop)">{formatRows(node.actualRowsPerLoop)}</Field>
          <Field label="Estimated (per loop)">{formatRows(node.planRows)}</Field>
          <Field label="Loops">{formatRows(node.loops)}</Field>
          <Field label="Actual (total)">{formatRows(node.actualRowsTotal)}</Field>
          {node.estimateError !== null && (
            <Field label="Estimate error">
              {formatRatio(node.estimateError)}{' '}
              <span className="text-ink-subtle">
                {node.estimateDirection === 'under' ? 'too low' : node.estimateDirection === 'over' ? 'too high' : 'exact'}
              </span>
            </Field>
          )}
          {node.rowsRemovedByFilter !== null && (
            <Field label="Removed by filter (per loop)">
              {formatRows(node.rowsRemovedByFilter)}
            </Field>
          )}
          {node.planWidth !== null && <Field label="Row width">{node.planWidth} bytes</Field>}
          {node.totalCost !== null && (
            <Field label="Estimated cost">
              {formatRows(node.startupCost)}..{formatRows(node.totalCost)}
            </Field>
          )}
        </dl>
      </section>

      {conditions.length > 0 && (
        <section className="space-y-2">
          <SectionTitle>Conditions</SectionTitle>
          <dl className="space-y-2">
            {conditions.map((condition) => (
              <div key={condition.key}>
                <dt className="text-2xs font-medium tracking-wide text-ink-subtle uppercase">
                  {condition.key}
                </dt>
                <dd className="scroll-shell mt-0.5 overflow-x-auto rounded border border-line bg-surface-sunken px-2 py-1.5 font-mono text-xs whitespace-pre-wrap text-ink">
                  {condition.text}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {plan.hasBuffers && (
        <section className="space-y-2">
          <SectionTitle aside={<span className="text-2xs text-ink-subtle">summed over all loops</span>}>
            Buffers
          </SectionTitle>
          <div className="scroll-shell overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-2xs tracking-wide text-ink-subtle uppercase">
                  <th className="pb-1 pr-3 text-left font-medium">Kind</th>
                  <th className="pb-1 pr-3 text-right font-medium">Hit</th>
                  <th className="pb-1 pr-3 text-right font-medium">Read</th>
                  <th className="pb-1 pr-3 text-right font-medium">Dirtied</th>
                  <th className="pb-1 pr-3 text-right font-medium">Written</th>
                </tr>
              </thead>
              <tbody>
                <BufferRow
                  label="Shared"
                  values={[
                    ['hit', buffers.sharedHit],
                    ['read', buffers.sharedRead],
                    ['dirtied', buffers.sharedDirtied],
                    ['written', buffers.sharedWritten],
                  ]}
                />
                <BufferRow
                  label="Local"
                  values={[
                    ['hit', buffers.localHit],
                    ['read', buffers.localRead],
                    ['dirtied', buffers.localDirtied],
                    ['written', buffers.localWritten],
                  ]}
                />
                <BufferRow
                  label="Temp"
                  values={[
                    ['hit', 0],
                    ['read', buffers.tempRead],
                    ['dirtied', 0],
                    ['written', buffers.tempWritten],
                  ]}
                />
              </tbody>
            </table>
          </div>
        </section>
      )}

      {extras.length > 0 && (
        <section className="space-y-2">
          <SectionTitle aside={<span className="text-2xs text-ink-subtle">as reported</span>}>
            Everything else
          </SectionTitle>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            {extras.map(([key, value]) => (
              <Field key={key} label={key}>
                <span className="font-mono text-xs break-words whitespace-pre-wrap">
                  {renderValue(value)}
                </span>
              </Field>
            ))}
          </dl>
        </section>
      )}
    </div>
  )
}
