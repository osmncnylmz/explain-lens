import { pluralize } from '../format'
import { nodeRule, type Rule } from './types'

export const parallelWorkersRule: Rule = nodeRule({
  id: 'workers-not-launched',
  name: 'Parallel workers were planned but not launched',
  description:
    'The plan was costed assuming parallel workers that the server could not actually start, ' +
    'so the query ran with less parallelism than it was priced for.',
  check: (node, plan) => {
    if (!plan.hasTimings || node.neverExecuted) return null
    const planned = node.workersPlanned
    const launched = node.workersLaunched
    if (planned === null || launched === null || launched >= planned) return null

    const missing = planned - launched
    return {
      title:
        'Only ' +
        launched +
        ' of ' +
        planned +
        ' parallel ' +
        pluralize(planned, 'worker') +
        ' started',
      severity: launched === 0 ? 'warning' : 'info',
      observation:
        node.nodeType +
        ' planned ' +
        planned +
        ' ' +
        pluralize(planned, 'worker') +
        ' and launched ' +
        launched +
        ', so ' +
        missing +
        ' ' +
        pluralize(missing, 'was', 'were') +
        ' unavailable.',
      impact:
        'The cost estimate assumed the work would be split across all planned workers. With ' +
        'fewer processes the same work is done by the leader, so the node takes proportionally ' +
        'longer than the plan predicted - and the shortfall depends on what else the server ' +
        'was doing, which makes the timing unreproducible.',
      suggestion:
        'Check max_parallel_workers and max_parallel_workers_per_gather against the concurrency ' +
        'this query runs at. A server-wide worker pool that is exhausted at peak is the usual ' +
        'cause; raising max_worker_processes may be needed too.',
      weight: missing / Math.max(planned, 1),
    }
  },
})
