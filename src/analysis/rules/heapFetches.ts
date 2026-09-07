import { formatPercent, formatRows } from '../format'
import { targetName } from './helpers'
import { THRESHOLDS } from './thresholds'
import { nodeRule, type Rule } from './types'

const T = THRESHOLDS.heapFetches

export const heapFetchesRule: Rule = nodeRule({
  id: 'index-only-heap-fetches',
  name: 'Index-only scan that keeps visiting the heap',
  description:
    'An index-only scan that still fetches most rows from the table is not index-only in ' +
    'practice. Either the visibility map is stale or the index does not cover the query.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    if (node.raw['Node Type'] !== 'Index Only Scan') return null

    const fetches = node.heapFetches
    if (fetches === null || fetches < T.minFetches) return null

    const rows = node.actualRowsTotal ?? 0
    const ratio = fetches / Math.max(rows, 1)
    if (ratio < T.ratio) return null

    const severity = ratio >= T.severeRatio ? 'warning' : 'info'

    return {
      title:
        'Index Only Scan on ' + targetName(node) + ' made ' + formatRows(fetches) + ' heap fetches',
      severity: node.exclusiveShare >= 0.25 && ratio >= T.severeRatio ? 'critical' : severity,
      observation:
        formatRows(fetches) +
        ' heap fetches for ' +
        formatRows(rows) +
        ' rows returned (' +
        formatPercent(ratio) +
        ')' +
        (node.indexName === null ? '' : ', using ' + node.indexName) +
        '.',
      impact:
        'An index-only scan may skip the table only for pages the visibility map marks ' +
        'all-visible. After a burst of writes those bits are cleared and the scan quietly ' +
        'degrades into an index scan with a random heap access per row. The plan still says ' +
        '"Index Only Scan"; the I/O does not.',
      suggestion:
        'VACUUM the table and watch the fetch count. It usually collapses, and the lasting ' +
        'fix on a table written to this often is a lower autovacuum_vacuum_scale_factor for ' +
        'it. A count that does not move means the index is missing a column the query reads, ' +
        'which INCLUDE can add without widening the key.',
      weight: ratio + node.exclusiveShare,
    }
  },
})
