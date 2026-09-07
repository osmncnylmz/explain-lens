import type { ParsedPlan } from '../../types/plan'
import { badEstimateRule } from './badEstimate'
import { diskSpillRule } from './diskSpill'
import { dominantNodeRule } from './dominantNode'
import { heapFetchesRule } from './heapFetches'
import { lossyBitmapRule } from './lossyBitmap'
import { nestedLoopRule } from './nestedLoop'
import { parallelWorkersRule } from './parallelWorkers'
import { planningTimeRule } from './planningTime'
import { seqScanFilterRule } from './seqScanFilter'
import { SEVERITY_ORDER, type Finding, type Rule } from './types'

/**
 * Registration order only affects the rules reference in the UI; findings are
 * ranked by severity and weight.
 */
export const RULES: readonly Rule[] = [
  dominantNodeRule,
  badEstimateRule,
  nestedLoopRule,
  diskSpillRule,
  seqScanFilterRule,
  heapFetchesRule,
  lossyBitmapRule,
  parallelWorkersRule,
  planningTimeRule,
]

export function analyzePlan(plan: ParsedPlan, rules: readonly Rule[] = RULES): Finding[] {
  const findings = rules.flatMap((rule) => rule.evaluate(plan))
  return findings.sort((a, b) => {
    const bySeverity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    if (bySeverity !== 0) return bySeverity
    if (b.weight !== a.weight) return b.weight - a.weight
    return a.id.localeCompare(b.id)
  })
}

/** Findings grouped by the node they point at, for the tree badges. */
export function findingsByNode(findings: readonly Finding[]): Map<string, Finding[]> {
  const map = new Map<string, Finding[]>()
  for (const finding of findings) {
    if (finding.nodeId === null) continue
    const list = map.get(finding.nodeId)
    if (list) list.push(finding)
    else map.set(finding.nodeId, [finding])
  }
  return map
}

export { badEstimateRule } from './badEstimate'
export { diskSpillRule } from './diskSpill'
export { dominantNodeRule } from './dominantNode'
export { heapFetchesRule } from './heapFetches'
export { lossyBitmapRule } from './lossyBitmap'
export { nestedLoopRule } from './nestedLoop'
export { parallelWorkersRule } from './parallelWorkers'
export { planningTimeRule } from './planningTime'
export { seqScanFilterRule } from './seqScanFilter'
export { THRESHOLDS } from './thresholds'
export { SEVERITY_ORDER, type Finding, type Rule, type Severity } from './types'
