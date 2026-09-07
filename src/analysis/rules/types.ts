import type { ParsedPlan, PlanNode } from '../../types/plan'

export type Severity = 'critical' | 'warning' | 'info'

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
}

export interface Finding {
  /** Unique within a plan: `<ruleId>@<nodeId>`. */
  id: string
  ruleId: string
  /** Short headline, e.g. `Row estimate off by 122x`. */
  title: string
  severity: Severity
  /** The node the finding is attached to, or `null` for plan-wide findings. */
  nodeId: string | null
  /** What the plan actually says. Facts only. */
  observation: string
  /** Why that matters for query performance. */
  impact: string
  /** What to try next. */
  suggestion: string
  /**
   * Ranking key inside a severity band, higher first. Rules use the share of
   * execution time they can attribute to the finding where that makes sense.
   */
  weight: number
}

export interface Rule {
  id: string
  /** Human name, shown in the rules reference. */
  name: string
  /** One sentence describing what the rule looks for. */
  description: string
  evaluate: (plan: ParsedPlan) => Finding[]
}

/** Builds a rule that inspects one node at a time. */
export function nodeRule(
  spec: Omit<Rule, 'evaluate'> & {
    check: (node: PlanNode, plan: ParsedPlan) => Omit<Finding, 'id' | 'ruleId' | 'nodeId'> | null
  },
): Rule {
  const { check, ...meta } = spec
  return {
    ...meta,
    evaluate: (plan) =>
      plan.nodes.flatMap((node) => {
        const finding = check(node, plan)
        return finding === null
          ? []
          : [{ ...finding, id: meta.id + '@' + node.id, ruleId: meta.id, nodeId: node.id }]
      }),
  }
}
