import { describe, expect, it } from 'vitest'
import badEstimateSample from '../../samples/plans/bad-estimate.json'
import cteHeapFetchesSample from '../../samples/plans/cte-heap-fetches.json'
import externalMergeSortSample from '../../samples/plans/external-merge-sort.json'
import healthySample from '../../samples/plans/healthy-index-join.json'
import nestedLoopSample from '../../samples/plans/nested-loop-blowup.json'
import { node, planOf } from '../../test/factory'
import type { ParsedPlan } from '../../types/plan'
import { parsePlanText } from '../parse'
import {
  analyzePlan,
  badEstimateRule,
  diskSpillRule,
  dominantNodeRule,
  findingsByNode,
  heapFetchesRule,
  lossyBitmapRule,
  nestedLoopRule,
  parallelWorkersRule,
  planningTimeRule,
  RULES,
  seqScanFilterRule,
} from './index'
import type { Rule } from './types'

function load(payload: unknown): ParsedPlan {
  const result = parsePlanText(JSON.stringify(payload))
  if (!result.ok) throw new Error(result.error.message)
  return result.plan
}

function fires(rule: Rule, plan: ParsedPlan): boolean {
  return rule.evaluate(plan).length > 0
}

/* -------------------------------------------------------------------------- */

describe('bad-row-estimate', () => {
  it('fires when the actual row count dwarfs the estimate', () => {
    const plan = planOf(node('Seq Scan', { 'Plan Rows': 62, 'Actual Rows': 7311 }))
    const [finding] = badEstimateRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.severity).toBe('critical')
    expect(finding!.title).toMatch(/too low/)
    expect(finding!.observation).toMatch(/62 rows/)
    expect(finding!.observation).toMatch(/7,311/)
  })

  it('fires in the other direction too', () => {
    const plan = planOf(node('Seq Scan', { 'Plan Rows': 50_000, 'Actual Rows': 400 }))
    const [finding] = badEstimateRule.evaluate(plan)
    expect(finding!.title).toMatch(/too high/)
    expect(finding!.severity).toBe('critical')
  })

  it('drops to a warning below 100x', () => {
    const plan = planOf(node('Seq Scan', { 'Plan Rows': 100, 'Actual Rows': 2000 }))
    expect(badEstimateRule.evaluate(plan)[0]!.severity).toBe('warning')
  })

  it('stays quiet for an estimate that is merely imperfect', () => {
    expect(fires(badEstimateRule, planOf(node('Seq Scan', { 'Plan Rows': 1000, 'Actual Rows': 1500 })))).toBe(
      false,
    )
  })

  it('stays quiet when both sides are tiny', () => {
    // 50x wrong, but 50 rows either way costs nothing.
    expect(fires(badEstimateRule, planOf(node('Seq Scan', { 'Plan Rows': 1, 'Actual Rows': 50 })))).toBe(
      false,
    )
  })

  it('reports only the node where the misestimate originates', () => {
    const plan = planOf(
      node('Sort', { 'Plan Rows': 62, 'Actual Rows': 7311, 'Actual Total Time': 20 }, [
        node('Seq Scan', {
          'Parent Relationship': 'Outer',
          'Plan Rows': 62,
          'Actual Rows': 7311,
          'Actual Total Time': 10,
        }),
      ]),
    )
    const findings = badEstimateRule.evaluate(plan)
    expect(findings).toHaveLength(1)
    expect(findings[0]!.nodeId).toBe(plan.nodes[1]!.id)
  })

  it('ignores an over-estimate under a LIMIT, which stopped the scan early', () => {
    const plan = planOf(
      node('Limit', { 'Plan Rows': 50, 'Actual Rows': 50, 'Actual Total Time': 1 }, [
        node('Index Scan', {
          'Parent Relationship': 'Outer',
          'Plan Rows': 5000,
          'Actual Rows': 50,
          'Actual Total Time': 0.5,
        }),
      ]),
    )
    expect(fires(badEstimateRule, plan)).toBe(false)
  })

  it('still reports an under-estimate under a LIMIT', () => {
    const plan = planOf(
      node('Limit', { 'Plan Rows': 50, 'Actual Rows': 50, 'Actual Total Time': 1 }, [
        node('Index Scan', {
          'Parent Relationship': 'Outer',
          'Plan Rows': 100,
          'Actual Rows': 90_000,
          'Actual Total Time': 0.5,
        }),
      ]),
    )
    expect(fires(badEstimateRule, plan)).toBe(true)
  })

  it('names the cause when the predicate hides a column inside a function', () => {
    const plan = planOf(
      node('Seq Scan', {
        'Plan Rows': 62,
        'Actual Rows': 7311,
        Filter: "(lower((status)::text) = 'shipped'::text)",
      }),
    )
    expect(badEstimateRule.evaluate(plan)[0]!.suggestion).toMatch(/expression/i)
  })

  it('suggests extended statistics when several columns are filtered at once', () => {
    const plan = planOf(
      node('Seq Scan', {
        'Plan Rows': 62,
        'Actual Rows': 7311,
        Filter: "((country = 'DE'::text) AND (region = 'EU'::text))",
      }),
    )
    expect(badEstimateRule.evaluate(plan)[0]!.suggestion).toMatch(/CREATE STATISTICS/)
  })
})

/* -------------------------------------------------------------------------- */

describe('seq-scan-filter', () => {
  const scanning = (fields: Record<string, unknown>) =>
    planOf(node('Seq Scan', { 'Relation Name': 'orders', ...fields }))

  it('fires when a scan throws away almost everything it reads', () => {
    const plan = scanning({
      'Actual Rows': 7311,
      'Rows Removed by Filter': 192_689,
      Filter: '(total_cents > 85000)',
    })
    const [finding] = seqScanFilterRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.title).toMatch(/discards 96%/)
    expect(finding!.observation).toMatch(/200,000 rows/)
    expect(finding!.suggestion).toMatch(/CREATE INDEX/)
  })

  it('stays quiet when the filter keeps a useful fraction', () => {
    expect(
      fires(seqScanFilterRule, scanning({ 'Actual Rows': 100_000, 'Rows Removed by Filter': 20_000 })),
    ).toBe(false)
  })

  it('stays quiet on a small table even at 99% discarded', () => {
    expect(
      fires(seqScanFilterRule, scanning({ 'Actual Rows': 10, 'Rows Removed by Filter': 990 })),
    ).toBe(false)
  })

  it('does not apply to index scans', () => {
    const plan = planOf(
      node('Index Scan', { 'Actual Rows': 100, 'Rows Removed by Filter': 500_000 }),
    )
    expect(fires(seqScanFilterRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('disk-spill', () => {
  it('fires on an external merge sort and reports the space used', () => {
    const plan = planOf(
      node('Sort', {
        'Sort Method': 'external merge',
        'Sort Space Used': 15_992,
        'Sort Space Type': 'Disk',
        'Actual Rows': 542_970,
        'Temp Written Blocks': 1998,
      }),
    )
    const [finding] = diskSpillRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.observation).toMatch(/15.6 MB/)
    expect(finding!.suggestion).toMatch(/work_mem/)
  })

  it('fires when a hash join is split into batches', () => {
    const plan = planOf(
      node('Hash', { 'Hash Batches': 8, 'Original Hash Batches': 1, 'Peak Memory Usage': 4096 }),
    )
    const [finding] = diskSpillRule.evaluate(plan)
    expect(finding!.observation).toMatch(/8 batches/)
    expect(finding!.observation).toMatch(/1 planned/)
  })

  it('fires when a hash aggregate spills', () => {
    const plan = planOf(node('Aggregate', { Strategy: 'Hashed', 'Disk Usage': 20_480 }))
    expect(diskSpillRule.evaluate(plan)[0]!.observation).toMatch(/20.0 MB/)
  })

  it('stays quiet for an in-memory sort', () => {
    const plan = planOf(
      node('Sort', { 'Sort Method': 'quicksort', 'Sort Space Used': 512, 'Sort Space Type': 'Memory' }),
    )
    expect(fires(diskSpillRule, plan)).toBe(false)
  })

  it('stays quiet for a single-batch hash', () => {
    expect(fires(diskSpillRule, planOf(node('Hash', { 'Hash Batches': 1 })))).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('nested-loop-blowup', () => {
  const withInner = (inner: ReturnType<typeof node>) =>
    planOf(
      node('Nested Loop', { 'Actual Total Time': 60 }, [
        node('Bitmap Heap Scan', {
          'Parent Relationship': 'Outer',
          'Actual Rows': 1096,
          'Actual Total Time': 1,
        }),
        inner,
      ]),
    )

  it('fires when the inner side is an unindexed scan repeated many times', () => {
    const plan = withInner(
      node('Seq Scan', {
        'Parent Relationship': 'Inner',
        'Relation Name': 'shipping_zones',
        'Actual Rows': 240,
        'Actual Loops': 1096,
        'Actual Total Time': 0.03,
      }),
    )
    const [finding] = nestedLoopRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.title).toMatch(/1,096 times/)
    expect(finding!.observation).toMatch(/263,040 rows in total/)
    expect(finding!.suggestion).toMatch(/shipping_zones/)
  })

  it('looks through a Materialize to the scan underneath', () => {
    const plan = withInner(
      node('Materialize', { 'Parent Relationship': 'Inner', 'Actual Loops': 1096, 'Actual Rows': 240 }, [
        node('Seq Scan', {
          'Parent Relationship': 'Outer',
          'Relation Name': 'shipping_zones',
          'Actual Rows': 240,
          'Actual Loops': 1,
        }),
      ]),
    )
    expect(fires(nestedLoopRule, plan)).toBe(true)
  })

  it('stays quiet when the inner side is an index scan', () => {
    const plan = withInner(
      node('Index Scan', {
        'Parent Relationship': 'Inner',
        'Index Name': 'customers_pkey',
        'Actual Rows': 1,
        'Actual Loops': 7311,
      }),
    )
    expect(fires(nestedLoopRule, plan)).toBe(false)
  })

  it('stays quiet when a Memoize caches the inner side', () => {
    const plan = withInner(
      node('Memoize', { 'Parent Relationship': 'Inner', 'Actual Loops': 5000, 'Actual Rows': 240 }, [
        node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Rows': 240 }),
      ]),
    )
    expect(fires(nestedLoopRule, plan)).toBe(false)
  })

  it('stays quiet below the loop threshold', () => {
    const plan = withInner(
      node('Seq Scan', { 'Parent Relationship': 'Inner', 'Actual Rows': 240, 'Actual Loops': 100 }),
    )
    expect(fires(nestedLoopRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('index-only-heap-fetches', () => {
  it('fires when almost every row still needs a heap visit', () => {
    const plan = planOf(
      node('Index Only Scan', {
        'Relation Name': 'orders',
        'Index Name': 'orders_recent_cover_idx',
        'Actual Rows': 49_849,
        'Heap Fetches': 55_391,
      }),
    )
    const [finding] = heapFetchesRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.observation).toMatch(/55,391 heap fetches/)
    expect(finding!.impact).toMatch(/visibility map/)
    expect(finding!.suggestion).toMatch(/VACUUM/)
  })

  it('stays quiet for a genuinely index-only scan', () => {
    const plan = planOf(
      node('Index Only Scan', { 'Actual Rows': 49_849, 'Heap Fetches': 0 }),
    )
    expect(fires(heapFetchesRule, plan)).toBe(false)
  })

  it('stays quiet for a handful of fetches', () => {
    const plan = planOf(node('Index Only Scan', { 'Actual Rows': 50_000, 'Heap Fetches': 40 }))
    expect(fires(heapFetchesRule, plan)).toBe(false)
  })

  it('stays quiet when only a small share needs the heap', () => {
    const plan = planOf(node('Index Only Scan', { 'Actual Rows': 500_000, 'Heap Fetches': 2000 }))
    expect(fires(heapFetchesRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('dominant-node', () => {
  it('names the node that owns the query', () => {
    const plan = planOf(
      node('Sort', { 'Actual Total Time': 700 }, [
        node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Total Time': 120 }),
      ]),
      { 'Execution Time': 720 },
    )
    const [finding] = dominantNodeRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.severity).toBe('critical')
    expect(finding!.title).toMatch(/Sort is 81%/)
    expect(finding!.suggestion).toMatch(/sort/i)
  })

  it('stays quiet when the work is spread out', () => {
    const plan = planOf(
      node('Append', { 'Actual Total Time': 100 }, [
        node('Seq Scan', { 'Parent Relationship': 'Member', 'Actual Total Time': 27 }),
        node('Seq Scan', { 'Parent Relationship': 'Member', 'Actual Total Time': 27 }),
        node('Seq Scan', { 'Parent Relationship': 'Member', 'Actual Total Time': 27 }),
      ]),
      { 'Execution Time': 100 },
    )
    // No node owns more than 27% of the runtime.
    expect(fires(dominantNodeRule, plan)).toBe(false)
  })

  it('stays quiet on a query that finishes in well under a millisecond', () => {
    const plan = planOf(
      node('Limit', { 'Actual Total Time': 0.17 }, [
        node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Total Time': 0.02 }),
      ]),
      { 'Execution Time': 0.2 },
    )
    expect(fires(dominantNodeRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('lossy-bitmap-scan', () => {
  it('fires when the bitmap lost per-row precision', () => {
    const plan = planOf(
      node('Bitmap Heap Scan', {
        'Relation Name': 'orders',
        'Lossy Heap Blocks': 812,
        'Exact Heap Blocks': 40,
        'Rows Removed by Index Recheck': 91_000,
      }),
    )
    const [finding] = lossyBitmapRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.observation).toMatch(/812 lossy heap blocks/)
    expect(finding!.suggestion).toMatch(/work_mem/)
  })

  it('stays quiet for an exact bitmap', () => {
    const plan = planOf(
      node('Bitmap Heap Scan', {
        'Lossy Heap Blocks': 0,
        'Exact Heap Blocks': 187,
        'Rows Removed by Index Recheck': 0,
      }),
    )
    expect(fires(lossyBitmapRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('workers-not-launched', () => {
  it('fires when the server could not start the planned workers', () => {
    const plan = planOf(node('Gather', { 'Workers Planned': 4, 'Workers Launched': 1 }))
    const [finding] = parallelWorkersRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.title).toBe('Only 1 of 4 parallel workers started')
    expect(finding!.suggestion).toMatch(/max_parallel_workers/)
  })

  it('escalates when none started', () => {
    const plan = planOf(node('Gather', { 'Workers Planned': 2, 'Workers Launched': 0 }))
    expect(parallelWorkersRule.evaluate(plan)[0]!.severity).toBe('warning')
  })

  it('stays quiet when every worker started', () => {
    const plan = planOf(node('Gather', { 'Workers Planned': 2, 'Workers Launched': 2 }))
    expect(fires(parallelWorkersRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('planning-dominates', () => {
  it('fires when planning outweighs execution', () => {
    const plan = planOf(node('Index Scan', { 'Actual Total Time': 0.4 }), {
      'Planning Time': 12.4,
      'Execution Time': 0.45,
    })
    const [finding] = planningTimeRule.evaluate(plan)
    expect(finding).toBeDefined()
    expect(finding!.severity).toBe('warning')
    expect(finding!.suggestion).toMatch(/prepared statement/)
  })

  it('stays quiet when execution dominates', () => {
    const plan = planOf(node('Seq Scan', { 'Actual Total Time': 400 }), {
      'Planning Time': 1.2,
      'Execution Time': 402,
    })
    expect(fires(planningTimeRule, plan)).toBe(false)
  })

  it('stays quiet when planning is fast in absolute terms', () => {
    const plan = planOf(node('Result', { 'Actual Total Time': 0.01 }), {
      'Planning Time': 0.9,
      'Execution Time': 0.02,
    })
    expect(fires(planningTimeRule, plan)).toBe(false)
  })
})

/* -------------------------------------------------------------------------- */

describe('the engine as a whole', () => {
  it('ranks findings by severity and then by weight', () => {
    const plan = load(externalMergeSortSample)
    const findings = analyzePlan(plan)
    expect(findings.length).toBeGreaterThan(0)
    const ranks = findings.map((finding) =>
      finding.severity === 'critical' ? 0 : finding.severity === 'warning' ? 1 : 2,
    )
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
  })

  it('gives every finding a unique id', () => {
    const findings = analyzePlan(load(cteHeapFetchesSample))
    expect(new Set(findings.map((finding) => finding.id)).size).toBe(findings.length)
  })

  it('groups findings by node for the tree badges', () => {
    const plan = load(badEstimateSample)
    const grouped = findingsByNode(analyzePlan(plan))
    for (const [nodeId, findings] of grouped) {
      expect(plan.byId.has(nodeId)).toBe(true)
      expect(findings.length).toBeGreaterThan(0)
    }
  })

  it('every registered rule has a distinct id, a name and a description', () => {
    expect(new Set(RULES.map((rule) => rule.id)).size).toBe(RULES.length)
    for (const rule of RULES) {
      expect(rule.name.length).toBeGreaterThan(0)
      expect(rule.description.length).toBeGreaterThan(20)
    }
  })

  it('finds nothing wrong with the healthy sample plan', () => {
    expect(analyzePlan(load(healthySample))).toEqual([])
  })

  it('recognises the pathology in each sample plan it was captured for', () => {
    const idsFor = (payload: unknown) =>
      analyzePlan(load(payload)).map((finding) => finding.ruleId)

    expect(idsFor(badEstimateSample)).toContain('bad-row-estimate')
    expect(idsFor(badEstimateSample)).toContain('seq-scan-filter')
    expect(idsFor(externalMergeSortSample)).toContain('disk-spill')
    expect(idsFor(nestedLoopSample)).toContain('nested-loop-blowup')
    expect(idsFor(cteHeapFetchesSample)).toContain('index-only-heap-fetches')
  })
})
