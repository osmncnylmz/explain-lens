import type { PlanNode } from '../../types/plan'
import { formatDuration, formatPercent } from '../format'
import { THRESHOLDS } from './thresholds'
import type { Rule } from './types'

const T = THRESHOLDS.dominantNode

/** Where to look first, once you know which node owns the time. */
function whereToLook(node: PlanNode): string {
  const type = node.raw['Node Type']
  if (type === 'Seq Scan') return 'An index on the filter columns, or a narrower scan.'
  if (type === 'Sort' || type === 'Incremental Sort')
    return (
      'Three ways out of a sort, and they are not equally good. Sorting fewer rows is the ' +
      'real fix. Sorting them in memory is the one you can try in a session. An index that ' +
      'already provides the order deletes the node entirely.'
    )
  if (type === 'Hash') return 'Shrink the build side.'
  if (type === 'Hash Join' || type === 'Merge Join' || type === 'Nested Loop')
    return 'Look at the join strategy, then at the row estimates that talked the planner into it.'
  if (/Aggregate/.test(type)) return 'Fewer groups, or fewer rows arriving to be grouped.'
  if (type === 'Index Scan' || type === 'Index Only Scan' || type === 'Bitmap Heap Scan')
    return 'The index is doing its job. The question is how many rows it still has to visit.'
  return 'Start here. Everything else in this plan is rounding error by comparison.'
}

export const dominantNodeRule: Rule = {
  id: 'dominant-node',
  name: 'One node owns the query',
  description:
    'A single node accounts for most of the execution time on its own, once the time of its ' +
    'children is excluded.',
  evaluate: (plan) => {
    if (!plan.hasTimings || plan.nodes.length < 2) return []
    if (plan.summary.totalTimeMs < T.minTotalMs) return []
    const slowest = plan.nodes.reduce((best, node) =>
      node.exclusiveMs > best.exclusiveMs ? node : best,
    )
    const share = slowest.exclusiveShare
    if (share < T.info) return []

    const severity = share >= T.critical ? 'critical' : share >= T.warning ? 'warning' : 'info'

    return [
      {
        id: 'dominant-node@' + slowest.id,
        ruleId: 'dominant-node',
        title: slowest.nodeType + ' is ' + formatPercent(share) + ' of the whole query',
        severity,
        nodeId: slowest.id,
        observation:
          slowest.label +
          ' spent ' +
          formatDuration(slowest.exclusiveMs) +
          ' in its own work, out of ' +
          formatDuration(plan.summary.totalTimeMs) +
          ' total execution time.',
        impact:
          'This is where the query actually goes. Improving anything else can only reclaim ' +
          formatPercent(1 - share) +
          ' of the runtime, even in the best case.',
        suggestion: whereToLook(slowest),
        weight: 10 + share,
      },
    ]
  },
}
