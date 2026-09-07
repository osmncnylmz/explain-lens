import { formatRows } from '../format'
import { targetName } from './helpers'
import { nodeRule, type Rule } from './types'

export const lossyBitmapRule: Rule = nodeRule({
  id: 'lossy-bitmap-scan',
  name: 'Bitmap scan degraded to page granularity',
  description:
    'The bitmap outgrew work_mem, so PostgreSQL kept whole pages instead of individual tuple ' +
    'pointers and had to re-check every row on those pages.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    if (node.raw['Node Type'] !== 'Bitmap Heap Scan') return null

    const lossyBlocks = node.raw['Lossy Heap Blocks']
    const lossy = typeof lossyBlocks === 'number' ? lossyBlocks : 0
    const rechecked = node.rowsRemovedByIndexRecheck ?? 0
    if (lossy === 0 && rechecked === 0) return null

    const exact = node.raw['Exact Heap Blocks']
    const exactBlocks = typeof exact === 'number' ? exact : 0

    return {
      title: 'Bitmap Heap Scan on ' + targetName(node) + ' went lossy',
      severity: node.exclusiveShare >= 0.2 ? 'warning' : 'info',
      observation:
        formatRows(lossy) +
        ' lossy heap blocks against ' +
        formatRows(exactBlocks) +
        ' exact ones' +
        (rechecked > 0
          ? ', and the recheck discarded ' + formatRows(rechecked * node.loops) + ' rows'
          : '') +
        '.',
      impact:
        'A lossy bitmap remembers only that a page matched, not which rows did, so the scan ' +
        'reads every tuple on those pages and re-evaluates the condition. The index stops ' +
        'saving I/O exactly when the result set is large enough for it to matter.',
      suggestion:
        'Raise work_mem so the bitmap keeps per-tuple precision. If the condition matches a ' +
        'large fraction of the table anyway, a sequential scan may genuinely be the cheaper ' +
        'plan - or the query needs a more selective predicate.',
      weight: node.exclusiveShare,
    }
  },
})
