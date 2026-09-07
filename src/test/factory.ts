import { buildPlan } from '../analysis/model'
import type { ParsedPlan, RawExplainResult, RawPlanNode } from '../types/plan'

/**
 * Builds a raw plan node with sensible ANALYZE defaults, so a test only has to
 * state the fields it actually cares about.
 */
export function node(
  nodeType: string,
  fields: Partial<Omit<RawPlanNode, 'Node Type'>> = {},
  children: RawPlanNode[] = [],
): RawPlanNode {
  const base: RawPlanNode = {
    'Node Type': nodeType,
    'Startup Cost': 0,
    'Total Cost': 100,
    'Plan Rows': 100,
    'Plan Width': 8,
    'Actual Startup Time': 0.01,
    'Actual Total Time': 1,
    'Actual Rows': 100,
    'Actual Loops': 1,
  }
  const result: RawPlanNode = { ...base, ...fields }
  if (children.length > 0) result.Plans = children
  return result
}

export function explain(
  plan: RawPlanNode,
  extra: Partial<Omit<RawExplainResult, 'Plan'>> = {},
): RawExplainResult {
  return {
    Plan: plan,
    'Planning Time': 0.2,
    'Execution Time': plan['Actual Total Time'] as number,
    Triggers: [],
    ...extra,
  }
}

export function planOf(
  plan: RawPlanNode,
  extra: Partial<Omit<RawExplainResult, 'Plan'>> = {},
): ParsedPlan {
  return buildPlan(explain(plan, extra))
}

/** Sum of every node's self time; must equal the root's subtree time. */
export function totalExclusive(plan: ParsedPlan): number {
  return plan.nodes.reduce((sum, current) => sum + current.exclusiveMs, 0)
}
