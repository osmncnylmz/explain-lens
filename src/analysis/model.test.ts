import { describe, expect, it } from 'vitest'
import badEstimate from '../samples/plans/bad-estimate.json'
import cteHeapFetches from '../samples/plans/cte-heap-fetches.json'
import externalMergeSort from '../samples/plans/external-merge-sort.json'
import healthyIndexJoin from '../samples/plans/healthy-index-join.json'
import nestedLoopBlowup from '../samples/plans/nested-loop-blowup.json'
import cteReadTwice from '../test/fixtures/cte-read-twice.json'
import initplanScalar from '../test/fixtures/initplan-scalar.json'
import neverExecuted from '../test/fixtures/never-executed.json'
import subplanCorrelated from '../test/fixtures/subplan-correlated.json'
import { node, planOf, totalExclusive } from '../test/factory'
import type { ParsedPlan } from '../types/plan'
import { describeNode, describeNodeType } from './model'
import { parsePlanText } from './parse'

function load(payload: unknown): ParsedPlan {
  const result = parsePlanText(JSON.stringify(payload))
  if (!result.ok) throw new Error(result.error.message)
  return result.plan
}

const REAL_PLANS: [string, unknown][] = [
  ['healthy-index-join', healthyIndexJoin],
  ['bad-estimate', badEstimate],
  ['external-merge-sort', externalMergeSort],
  ['nested-loop-blowup', nestedLoopBlowup],
  ['cte-heap-fetches', cteHeapFetches],
  ['initplan-scalar', initplanScalar],
  ['subplan-correlated', subplanCorrelated],
  ['never-executed', neverExecuted],
  ['cte-read-twice', cteReadTwice],
]

describe('exclusive time', () => {
  it('multiplies a node by its loop count before subtracting it', () => {
    // The inner side reports 0.02ms per loop over 1000 loops: 20ms of real
    // work that a naive "total - sum(children)" would treat as 0.02ms.
    const plan = planOf(
      node('Nested Loop', { 'Actual Total Time': 30, 'Actual Loops': 1 }, [
        node('Seq Scan', {
          'Parent Relationship': 'Outer',
          'Actual Total Time': 2,
          'Actual Loops': 1,
        }),
        node('Seq Scan', {
          'Parent Relationship': 'Inner',
          'Actual Total Time': 0.02,
          'Actual Loops': 1000,
        }),
      ]),
    )
    const [loop, outer, inner] = plan.nodes
    expect(inner!.inclusiveMs).toBeCloseTo(20, 6)
    expect(outer!.inclusiveMs).toBeCloseTo(2, 6)
    expect(loop!.exclusiveMs).toBeCloseTo(8, 6)
    expect(totalExclusive(plan)).toBeCloseTo(30, 6)
  })

  it('treats a node that never executed as zero time and zero rows', () => {
    const plan = load(neverExecuted)
    const inner = plan.nodes.find((current) => current.loops === 0)
    expect(inner).toBeDefined()
    expect(inner!.neverExecuted).toBe(true)
    expect(inner!.inclusiveMs).toBe(0)
    expect(inner!.exclusiveMs).toBe(0)
    expect(inner!.estimateError).toBeNull()
  })

  it('clamps and flags a parent whose children out-measure it', () => {
    // Under Gather each worker's time is counted separately, so the children
    // can legitimately sum past the parent's wall time.
    const plan = planOf(
      node('Gather', { 'Actual Total Time': 10, 'Actual Loops': 1 }, [
        node('Parallel Seq Scan', {
          'Parent Relationship': 'Outer',
          'Actual Total Time': 9,
          'Actual Loops': 3,
        }),
      ]),
    )
    expect(plan.root.exclusiveMs).toBe(0)
    expect(plan.root.exclusiveClamped).toBe(true)
  })

  it('does not flag sub-millisecond rounding as an anomaly', () => {
    const plan = planOf(
      node('Limit', { 'Actual Total Time': 1 }, [
        node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Total Time': 1.0001 }),
      ]),
    )
    expect(plan.root.exclusiveMs).toBe(0)
    expect(plan.root.exclusiveClamped).toBe(false)
  })

  it('subtracts SubPlan children from the node that evaluates them', () => {
    const plan = load(subplanCorrelated)
    const [root, subplan] = plan.nodes
    expect(subplan!.parentRelationship).toBe('SubPlan')
    expect(subplan!.loops).toBeGreaterThan(1)
    expect(root!.exclusiveMs).toBeCloseTo(root!.inclusiveMs - subplan!.inclusiveMs, 6)
  })
})

describe('InitPlan attribution', () => {
  it('charges a scalar InitPlan to the node that reads its parameter', () => {
    const plan = load(initplanScalar)
    const initPlan = plan.nodes.find((current) => current.subplanName === 'InitPlan 1')
    expect(initPlan).toBeDefined()

    // The InitPlan is listed under the top-level Aggregate but referenced by
    // the Seq Scan below it, whose Filter mentions "(InitPlan 1)".
    const consumer = plan.nodes.find((current) => current.initPlanCharges.length > 0)
    expect(consumer).toBeDefined()
    expect(consumer!.nodeType).toBe('Seq Scan')
    expect(consumer!.id).not.toBe(plan.root.id)
    expect(consumer!.initPlanCharges[0]!.ms).toBeCloseTo(initPlan!.inclusiveMs, 6)
    expect(consumer!.exclusiveMs).toBeCloseTo(consumer!.inclusiveMs - initPlan!.inclusiveMs, 6)
    expect(consumer!.exclusiveMs).toBeGreaterThan(0)
  })

  it('charges a CTE InitPlan to the CTE Scan that materialises it', () => {
    const plan = load(cteHeapFetches)
    const cte = plan.nodes.find((current) => current.subplanName === 'CTE recent')
    const cteScan = plan.nodes.find((current) => current.nodeType === 'CTE Scan')
    expect(cte).toBeDefined()
    expect(cteScan).toBeDefined()
    expect(cteScan!.initPlanCharges.map((charge) => charge.label)).toEqual(['CTE recent'])
    expect(cteScan!.exclusiveMs).toBeCloseTo(cteScan!.inclusiveMs - cte!.inclusiveMs, 6)

    // Charging it where it is *listed* instead would drive the root negative.
    expect(plan.root.exclusiveMs).toBeGreaterThanOrEqual(0)
    expect(plan.root.exclusiveClamped).toBe(false)
  })

  it('charges a CTE read twice to the scan that actually built it', () => {
    // Both CTE Scans reference the same CTE, but it is materialised once: the
    // scan the executor pulled first paid for the build and reports its cost,
    // the second one replays the tuplestore in microseconds. Charging the
    // build to the cheap scan would drive it negative and lose the time.
    const plan = load(cteReadTwice)
    const cte = plan.nodes.find((current) => current.subplanName === 'CTE region_totals')
    const scans = plan.nodes.filter((current) => current.nodeType === 'CTE Scan')
    expect(cte).toBeDefined()
    expect(scans).toHaveLength(2)

    const [builder, replay] = [...scans].sort((a, b) => b.inclusiveMs - a.inclusiveMs)
    expect(builder!.initPlanCharges.map((charge) => charge.label)).toEqual(['CTE region_totals'])
    expect(replay!.initPlanCharges).toEqual([])
    expect(replay!.exclusiveMs).toBeCloseTo(replay!.inclusiveMs, 6)
    expect(plan.nodes.some((current) => current.exclusiveClamped)).toBe(false)
    expect(totalExclusive(plan)).toBeCloseTo(plan.root.inclusiveMs, 6)
  })

  it('prefers a consumer that could have paid for the sub-query over a deeper one', () => {
    const plan = planOf(
      node('Result', { 'Actual Total Time': 30 }, [
        node(
          'Aggregate',
          {
            'Parent Relationship': 'InitPlan',
            'Subplan Name': 'CTE totals',
            'Actual Total Time': 20,
          },
          [node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Total Time': 8 })],
        ),
        node(
          'Aggregate',
          { 'Parent Relationship': 'InitPlan', 'Subplan Name': 'InitPlan 2', 'Actual Total Time': 25 },
          [
            node('CTE Scan', {
              'Parent Relationship': 'Outer',
              'CTE Name': 'totals',
              'Actual Total Time': 24,
            }),
          ],
        ),
        node(
          'Aggregate',
          { 'Parent Relationship': 'InitPlan', 'Subplan Name': 'InitPlan 3', 'Actual Total Time': 2 },
          [
            node('CTE Scan', {
              'Parent Relationship': 'Outer',
              'CTE Name': 'totals',
              'Actual Total Time': 1,
            }),
          ],
        ),
      ]),
      { 'Execution Time': 30 },
    )
    const scans = plan.nodes.filter((current) => current.nodeType === 'CTE Scan')
    const expensive = scans.find((current) => current.inclusiveMs === 24)
    const cheap = scans.find((current) => current.inclusiveMs === 1)
    expect(expensive!.initPlanCharges).toHaveLength(1)
    expect(cheap!.initPlanCharges).toHaveLength(0)
    expect(expensive!.exclusiveMs).toBeCloseTo(4, 6)
  })

  it('falls back to the owning node when no consumer references the parameter', () => {
    const plan = planOf(
      node('Aggregate', { 'Actual Total Time': 10 }, [
        node('Aggregate', {
          'Parent Relationship': 'InitPlan',
          'Subplan Name': 'InitPlan 1',
          'Actual Total Time': 4,
        }),
        node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Total Time': 3 }),
      ]),
    )
    expect(plan.root.initPlanCharges).toHaveLength(1)
    expect(plan.root.exclusiveMs).toBeCloseTo(10 - 3 - 4, 6)
  })

  it('recognises the pre-17 parameter spelling', () => {
    const plan = planOf(
      node('Aggregate', { 'Actual Total Time': 10 }, [
        node('Aggregate', {
          'Parent Relationship': 'InitPlan',
          'Subplan Name': 'InitPlan 1 (returns $0)',
          'Actual Total Time': 4,
        }),
        node('Seq Scan', {
          'Parent Relationship': 'Outer',
          Filter: '(total_cents > $0)',
          'Actual Total Time': 9,
        }),
      ]),
    )
    const consumer = plan.nodes.find((current) => current.nodeType === 'Seq Scan')
    expect(consumer!.initPlanCharges).toHaveLength(1)
    expect(consumer!.exclusiveMs).toBeCloseTo(5, 6)
  })
})

describe('self time adds up on every real plan', () => {
  it.each(REAL_PLANS)('%s', (_name, payload) => {
    const plan = load(payload)
    // Every millisecond is attributed to exactly one node, so the self times
    // must reconstruct the root's subtree time.
    expect(totalExclusive(plan)).toBeCloseTo(plan.root.inclusiveMs, 6)
    for (const current of plan.nodes) expect(current.exclusiveMs).toBeGreaterThanOrEqual(0)
  })
})

describe('corrupt measurements', () => {
  it('never lets an overflowing loop multiplication reach the UI', () => {
    // Nothing real produces these, but one Infinity would poison every
    // percentage derived from it.
    const plan = planOf(
      node('Seq Scan', {
        'Actual Total Time': 1e308,
        'Actual Loops': 1e308,
        'Actual Rows': 1e308,
      }),
    )
    expect(Number.isFinite(plan.root.inclusiveMs)).toBe(true)
    expect(Number.isFinite(plan.root.exclusiveMs)).toBe(true)
    expect(Number.isFinite(plan.root.exclusiveShare)).toBe(true)
    expect(Number.isFinite(plan.root.actualRowsTotal!)).toBe(true)
  })

  it('treats a negative loop count as never executed rather than negative time', () => {
    const plan = planOf(node('Seq Scan', { 'Actual Total Time': 1, 'Actual Loops': -5 }))
    expect(plan.root.neverExecuted).toBe(true)
    expect(plan.root.inclusiveMs).toBe(0)
    expect(plan.root.exclusiveMs).toBe(0)
    expect(plan.root.exclusiveClamped).toBe(false)
    expect(plan.root.actualRowsTotal).toBe(0)
  })
})

describe('row accounting', () => {
  it('reports actual rows per loop and in total', () => {
    const plan = planOf(node('Index Scan', { 'Actual Rows': 3, 'Actual Loops': 1096 }))
    expect(plan.root.actualRowsPerLoop).toBe(3)
    expect(plan.root.actualRowsTotal).toBe(3288)
  })

  it('handles the fractional actual rows PostgreSQL 18 emits', () => {
    const plan = planOf(node('Index Scan', { 'Actual Rows': 2.5, 'Actual Loops': 4 }))
    expect(plan.root.actualRowsTotal).toBe(10)
  })

  it('measures estimate error in both directions and floors both sides at one row', () => {
    const under = planOf(node('Seq Scan', { 'Plan Rows': 10, 'Actual Rows': 1000 }))
    expect(under.root.estimateError).toBeCloseTo(100, 6)
    expect(under.root.estimateDirection).toBe('under')

    const over = planOf(node('Seq Scan', { 'Plan Rows': 500, 'Actual Rows': 0 }))
    expect(over.root.estimateError).toBeCloseTo(500, 6)
    expect(over.root.estimateDirection).toBe('over')

    const exact = planOf(node('Seq Scan', { 'Plan Rows': 100, 'Actual Rows': 100 }))
    expect(exact.root.estimateDirection).toBe('exact')
  })
})

describe('node naming', () => {
  it.each([
    [{ 'Node Type': 'Aggregate', Strategy: 'Hashed' }, 'HashAggregate'],
    [{ 'Node Type': 'Aggregate', Strategy: 'Sorted' }, 'GroupAggregate'],
    [{ 'Node Type': 'Aggregate', Strategy: 'Mixed' }, 'MixedAggregate'],
    [
      { 'Node Type': 'Aggregate', Strategy: 'Hashed', 'Partial Mode': 'Partial' },
      'Partial HashAggregate',
    ],
    [{ 'Node Type': 'Seq Scan', 'Parallel Aware': true }, 'Parallel Seq Scan'],
    [{ 'Node Type': 'Nested Loop', 'Join Type': 'Left' }, 'Nested Loop Left Join'],
    [{ 'Node Type': 'Hash Join', 'Join Type': 'Semi' }, 'Hash Join (Semi)'],
    [{ 'Node Type': 'Nested Loop', 'Join Type': 'Inner' }, 'Nested Loop'],
  ])('names %o', (raw, expected) => {
    expect(describeNodeType(raw as never)).toBe(expected)
  })

  it('builds a readable one-line identity', () => {
    expect(
      describeNode({
        'Node Type': 'Index Scan',
        'Index Name': 'orders_pkey',
        'Relation Name': 'orders',
        Alias: 'o',
      }),
    ).toBe('Index Scan using orders_pkey on orders o')

    expect(describeNode({ 'Node Type': 'CTE Scan', 'CTE Name': 'recent', Alias: 'r' })).toBe(
      'CTE Scan on recent r',
    )
  })
})

describe('summary', () => {
  it('picks the slowest node by self time, not subtree time', () => {
    const plan = planOf(
      node('Nested Loop', { 'Actual Total Time': 100 }, [
        node('Seq Scan', { 'Parent Relationship': 'Outer', 'Actual Total Time': 95 }),
      ]),
      { 'Execution Time': 100 },
    )
    // The root's subtree is the whole query, but its own work is only 5ms.
    expect(plan.summary.slowestNodeId).toBe(plan.nodes[1]!.id)
  })

  it('counts nodes and depth', () => {
    const plan = load(cteHeapFetches)
    expect(plan.summary.nodeCount).toBe(plan.nodes.length)
    expect(plan.summary.maxDepth).toBeGreaterThan(1)
  })

  it('reads triggers', () => {
    const plan = planOf(node('Insert'), {
      Triggers: [{ 'Trigger Name': 'audit', Relation: 'orders', Time: 12.5, Calls: 3 }],
    })
    expect(plan.triggers).toEqual([{ name: 'audit', relation: 'orders', timeMs: 12.5, calls: 3 }])
    expect(plan.summary.triggerTimeMs).toBe(12.5)
  })
})
