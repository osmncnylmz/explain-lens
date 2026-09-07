import { formatDuration, formatRatio } from '../format'
import { THRESHOLDS } from './thresholds'
import type { Rule } from './types'

const T = THRESHOLDS.planningTime

export const planningTimeRule: Rule = {
  id: 'planning-dominates',
  name: 'Planning costs more than execution',
  description:
    'The planner spent longer choosing a plan than the executor spent running it, which makes ' +
    'the plan itself the bottleneck.',
  evaluate: (plan) => {
    const planning = plan.summary.planningTimeMs
    const execution = plan.summary.executionTimeMs
    if (planning === null || execution === null || execution <= 0) return []
    if (planning < T.minMs || planning / execution < T.ratio) return []

    return [
      {
        id: 'planning-dominates@plan',
        ruleId: 'planning-dominates',
        title: 'Planning took ' + formatRatio(planning / execution) + ' as long as execution',
        severity: planning / execution >= 3 ? 'warning' : 'info',
        nodeId: null,
        observation:
          'Planning time ' +
          formatDuration(planning) +
          ' versus execution time ' +
          formatDuration(execution) +
          '.',
        impact:
          'For a statement this cheap to run, planning is the cost. At high call rates the ' +
          'planner becomes a CPU bottleneck on its own.',
        suggestion:
          'A prepared statement, so the plan is paid for once instead of on every call. Where ' +
          'the cost is breadth rather than repetition, many partitions or a dozen-table join, ' +
          'the levers are partition pruning and join_collapse_limit / from_collapse_limit.',
        weight: planning / execution,
      },
    ]
  },
}
