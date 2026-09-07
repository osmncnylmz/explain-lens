import { formatDuration, formatRows } from '../format'
import { effectiveScan, innerChild, isIndexBacked, subtreeSome, targetName } from './helpers'
import { THRESHOLDS } from './thresholds'
import { nodeRule, type Rule } from './types'

const T = THRESHOLDS.nestedLoop

export const nestedLoopRule: Rule = nodeRule({
  id: 'nested-loop-blowup',
  name: 'Nested loop re-running an unindexed inner side',
  description:
    'A nested loop repeats its inner input once per outer row. That is cheap when the inner ' +
    'side is an index lookup and quadratic when it is not.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    if (node.raw['Node Type'] !== 'Nested Loop') return null

    const inner = innerChild(node)
    if (inner === null || inner.neverExecuted) return null
    if (inner.loops < T.minLoops) return null

    // Memoize exists precisely to make this pattern safe: the inner side is
    // cached across loops, so repeated execution is not the problem.
    if (subtreeSome(inner, (candidate) => candidate.raw['Node Type'] === 'Memoize')) return null

    const scan = effectiveScan(inner)
    if (isIndexBacked(scan)) return null

    const rowsPerPass = (scan.actualRowsPerLoop ?? 0) + (scan.rowsRemovedByFilter ?? 0)
    const rowsExamined = rowsPerPass * inner.loops
    if (rowsExamined < T.minInnerRows) return null

    const innerWork = inner.inclusiveMs
    const severity =
      innerWork / Math.max(plan.summary.totalTimeMs, 0.0001) >= T.criticalShare
        ? 'critical'
        : 'warning'

    return {
      title:
        'Nested Loop re-runs a ' +
        scan.nodeType +
        ' ' +
        formatRows(inner.loops) +
        ' times',
      severity,
      observation:
        'The inner side was executed ' +
        formatRows(inner.loops) +
        ' times, and each pass is a ' +
        scan.nodeType +
        ' over ' +
        targetName(scan) +
        ' reading ' +
        formatRows(rowsPerPass) +
        ' rows - ' +
        formatRows(rowsExamined) +
        ' rows in total, ' +
        formatDuration(innerWork) +
        ' of work.',
      impact:
        'Nested loop cost is outer rows times inner cost. Without an index on the inner side ' +
        'that product grows with both tables, so the query degrades as the data does. ' +
        'Note that the inner node reports its time per loop, which is why this is easy to miss.',
      suggestion:
        'Add an index on ' +
        targetName(scan) +
        ' covering the join condition so the inner side becomes an index scan. If no useful ' +
        'index is possible, let the planner build a hash join instead (check enable_hashjoin, ' +
        'and give it enough work_mem) - a single pass over both inputs beats ' +
        formatRows(inner.loops) +
        ' passes over one.',
      weight: 1 + innerWork / Math.max(plan.summary.totalTimeMs, 0.0001),
    }
  },
})
