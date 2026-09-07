import { formatRatio, formatRows } from '../format'
import { equalityColumns, hasExpressionPredicate, predicatesOf, stopsEarly } from './helpers'
import { THRESHOLDS } from './thresholds'
import { nodeRule, type Rule } from './types'

const T = THRESHOLDS.estimate

/**
 * A wrong estimate on a scan is inherited by every node above it, so the
 * ancestors would all report the same problem. A node only counts as the
 * origin of a misestimate when no child is already about as wrong.
 */
function isEstimateOrigin(node: {
  estimateError: number | null
  children: { estimateError: number | null }[]
}): boolean {
  const error = node.estimateError
  if (error === null) return false
  return node.children.every(
    (child) => child.estimateError === null || child.estimateError < error * T.inheritedFactor,
  )
}

function suggestFor(predicateText: string): string {
  if (hasExpressionPredicate(predicateText)) {
    return (
      'The predicate wraps a column in an expression, and PostgreSQL keeps no statistics for ' +
      'expressions. Either rewrite it so the bare column is compared, or create a matching ' +
      'expression index / CREATE STATISTICS on the expression so the planner gets real numbers.'
    )
  }
  if (equalityColumns(predicateText).length >= 2) {
    return (
      'Several columns are filtered at once. The planner multiplies their selectivities as if ' +
      'they were independent, which collapses the estimate when they are correlated. ' +
      'CREATE STATISTICS (dependencies, ndistinct) on those columns teaches it otherwise.'
    )
  }
  return (
    'Run ANALYZE on the table first. If the estimate is still wrong, raise the column ' +
    'statistics target (ALTER TABLE ... ALTER COLUMN ... SET STATISTICS) so the histogram ' +
    'describes the distribution more finely.'
  )
}

export const badEstimateRule: Rule = nodeRule({
  id: 'bad-row-estimate',
  name: 'Bad row estimate',
  description:
    'The number of rows the planner expected differs from what the node actually produced ' +
    'by more than an order of magnitude, in either direction.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    const error = node.estimateError
    const estimated = node.planRows
    const actual = node.actualRowsPerLoop
    if (error === null || estimated === null || actual === null) return null
    if (error < T.warning) return null
    if (Math.max(estimated, actual) < T.minRows) return null
    // A node under a LIMIT was cut short on purpose; its estimate covered the
    // full result, so "fewer rows than expected" says nothing about statistics.
    if (node.estimateDirection === 'over' && stopsEarly(node, plan)) return null
    if (!isEstimateOrigin(node)) return null

    const under = node.estimateDirection === 'under'
    const predicate = predicatesOf(node)[0]
    const severity = error >= T.critical ? 'critical' : 'warning'

    return {
      title:
        'Row estimate ' +
        (under ? 'too low' : 'too high') +
        ' by ' +
        formatRatio(error) +
        ' on ' +
        node.nodeType,
      severity,
      observation:
        'The planner expected ' +
        formatRows(estimated) +
        ' rows per loop and got ' +
        formatRows(actual) +
        (node.loops > 1 ? ' (over ' + formatRows(node.loops) + ' loops)' : '') +
        '.' +
        (predicate ? ' ' + predicate.key + ': ' + predicate.text : ''),
      impact: under
        ? 'Everything above this node was costed for a fraction of the real data. That is how ' +
          'plans end up with a nested loop where a hash join belonged, or a sort that was ' +
          'sized for memory and then spilled.'
        : 'Overestimating pushes the planner towards heavyweight strategies - a hash join and ' +
          'a full scan where an index lookup would have been enough.',
      suggestion: suggestFor(predicate?.text ?? ''),
      weight: Math.log10(error) + node.exclusiveShare,
    }
  },
})

export { isEstimateOrigin }
