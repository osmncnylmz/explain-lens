import { formatKb, formatRows } from '../format'
import { THRESHOLDS } from './thresholds'
import { nodeRule, type Rule } from './types'

const T = THRESHOLDS.spill

interface Spill {
  what: string
  detail: string
  suggestion: string
}

function detectSpill(node: {
  raw: Record<string, unknown>
  nodeType: string
  sortMethod: string | null
  sortSpaceType: string | null
  sortSpaceUsedKb: number | null
  hashBatches: number | null
  originalHashBatches: number | null
  diskUsageKb: number | null
  actualRowsTotal: number | null
}): Spill | null {
  const type = node.raw['Node Type']

  if (
    node.sortSpaceType === 'Disk' ||
    (node.sortMethod !== null && /external/i.test(node.sortMethod))
  ) {
    return {
      what: 'sorted on disk',
      detail:
        'Sort Method: ' +
        (node.sortMethod ?? 'external merge') +
        ', ' +
        formatKb(node.sortSpaceUsedKb) +
        ' written to temporary files' +
        (node.actualRowsTotal === null ? '' : ' for ' + formatRows(node.actualRowsTotal) + ' rows') +
        '.',
      suggestion:
        'Give the sort more memory (SET work_mem to something above ' +
        formatKb(node.sortSpaceUsedKb) +
        ' for this query or role), reduce the rows reaching the sort, or add an index that ' +
        'already provides the required order so the sort disappears entirely.',
    }
  }

  if (
    (type === 'Hash' || type === 'Hash Join') &&
    node.hashBatches !== null &&
    node.hashBatches > 1
  ) {
    const planned = node.originalHashBatches
    return {
      what: 'hashed in ' + node.hashBatches + ' batches',
      detail:
        'The hash table did not fit in work_mem, so the join was split into ' +
        node.hashBatches +
        ' batches' +
        (planned !== null && planned !== node.hashBatches
          ? ' (' + planned + ' planned, so the split happened at run time)'
          : '') +
        '. Each extra batch means both inputs are written to and read back from disk.',
      suggestion:
        'Raise work_mem so the build side fits in one batch, or shrink the build side - ' +
        'filter earlier, or select fewer columns so each row is narrower.',
    }
  }

  if (node.diskUsageKb !== null && node.diskUsageKb > 0) {
    return {
      what: 'spilled the hash table to disk',
      detail:
        'The aggregate exceeded work_mem and wrote ' + formatKb(node.diskUsageKb) + ' to disk.',
      suggestion:
        'Raise work_mem, or reduce the number of distinct groups reaching the aggregate.',
    }
  }

  return null
}

export const diskSpillRule: Rule = nodeRule({
  id: 'disk-spill',
  name: 'Spilled to disk',
  description:
    'A sort, hash join or hash aggregate exceeded work_mem and had to use temporary files.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    const spill = detectSpill(node)
    if (spill === null) return null

    const temp = node.buffers.tempRead + node.buffers.tempWritten
    return {
      title: node.nodeType + ' ' + spill.what,
      severity: node.exclusiveShare >= T.criticalShare ? 'critical' : 'warning',
      observation:
        spill.detail +
        (temp > 0 ? ' Temp buffers: ' + formatRows(temp) + ' blocks read + written.' : ''),
      impact:
        'Temporary files turn a CPU-bound operation into an I/O-bound one, and they are ' +
        'written through the operating system rather than shared buffers, so the cost is ' +
        'paid on every execution.',
      suggestion: spill.suggestion,
      weight: 1 + node.exclusiveShare,
    }
  },
})

export { detectSpill }
