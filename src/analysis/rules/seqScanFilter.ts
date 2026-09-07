import { formatPercent, formatRows } from '../format'
import { filterText, targetName } from './helpers'
import { THRESHOLDS } from './thresholds'
import { nodeRule, type Rule } from './types'

const T = THRESHOLDS.seqScanFilter

export const seqScanFilterRule: Rule = nodeRule({
  id: 'seq-scan-filter',
  name: 'Sequential scan discarding most rows',
  description:
    'A sequential scan reads the whole table and its filter throws almost everything away - ' +
    'work an index could have skipped entirely.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    if (node.raw['Node Type'] !== 'Seq Scan') return null

    const removedPerLoop = node.rowsRemovedByFilter
    const keptPerLoop = node.actualRowsPerLoop
    if (removedPerLoop === null || keptPerLoop === null || removedPerLoop === 0) return null

    const scannedPerLoop = removedPerLoop + keptPerLoop
    if (scannedPerLoop === 0) return null
    const fraction = removedPerLoop / scannedPerLoop
    const removedTotal = removedPerLoop * node.loops
    if (fraction < T.fraction || removedTotal < T.minRowsRemoved) return null

    const severity =
      node.exclusiveShare >= 0.2 ? 'critical' : fraction >= T.severeFraction ? 'warning' : 'info'
    const filter = filterText(node)
    const relation = targetName(node)

    return {
      title: 'Seq Scan on ' + relation + ' discards ' + formatPercent(fraction) + ' of what it reads',
      severity,
      observation:
        'The scan read ' +
        formatRows(scannedPerLoop * node.loops) +
        ' rows and kept ' +
        formatRows(keptPerLoop * node.loops) +
        ', dropping ' +
        formatRows(removedTotal) +
        '.' +
        (filter ? ' Filter: ' + filter : ''),
      impact:
        'Every discarded row still costs a heap page visit and a predicate evaluation. On a ' +
        'table that keeps growing this scan gets linearly slower while the useful output stays ' +
        'the same size.',
      suggestion:
        'Add an index that matches the filter so the rows are never read' +
        (filter ? ' - CREATE INDEX ... ON ' + relation + ' (<columns from the filter>)' : '') +
        '. If the predicate is not selective enough for an index to help, a partial index on ' +
        'exactly this condition often is.',
      weight: fraction + node.exclusiveShare,
    }
  },
})
