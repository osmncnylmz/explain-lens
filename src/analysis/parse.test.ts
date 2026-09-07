import { describe, expect, it } from 'vitest'
import healthyPlan from '../samples/plans/healthy-index-join.json'
import { normalizeExplainPayload, parsePlanText, sanitizeInput, stripPsqlFrame } from './parse'

const MINIMAL = {
  Plan: {
    'Node Type': 'Seq Scan',
    'Relation Name': 'orders',
    'Plan Rows': 100,
    'Actual Rows': 120,
    'Actual Total Time': 5,
    'Actual Loops': 1,
  },
  'Planning Time': 0.3,
  'Execution Time': 5.4,
}

function ok(input: string) {
  const result = parsePlanText(input)
  if (!result.ok) throw new Error('expected a successful parse, got: ' + result.error.message)
  return result.plan
}

function err(input: string) {
  const result = parsePlanText(input)
  if (result.ok) throw new Error('expected a parse error')
  return result.error
}

describe('accepted input shapes', () => {
  it('parses the array PostgreSQL actually emits', () => {
    const plan = ok(JSON.stringify(healthyPlan))
    expect(plan.root.nodeType).toBe('Limit')
    expect(plan.summary.executionTimeMs).toBeGreaterThan(0)
  })

  it('parses a single unwrapped result object', () => {
    const plan = ok(JSON.stringify(MINIMAL))
    expect(plan.root.relationName).toBe('orders')
    expect(plan.summary.planningTimeMs).toBe(0.3)
  })

  it('parses a bare plan node with no wrapper at all', () => {
    const plan = ok(JSON.stringify(MINIMAL.Plan))
    expect(plan.root.nodeType).toBe('Seq Scan')
    expect(plan.summary.executionTimeMs).toBeNull()
    // With no Execution Time, the root's own wall time becomes the denominator.
    expect(plan.summary.totalTimeMs).toBe(5)
  })

  it('parses a driver payload that kept the QUERY PLAN column', () => {
    const plan = ok(JSON.stringify({ 'QUERY PLAN': [MINIMAL] }))
    expect(plan.root.nodeType).toBe('Seq Scan')
  })

  it('parses through a markdown code fence', () => {
    const plan = ok('```json\n' + JSON.stringify([MINIMAL]) + '\n```')
    expect(plan.root.nodeType).toBe('Seq Scan')
  })

  it('parses psql aligned output, header, continuation markers and all', () => {
    const body = JSON.stringify([MINIMAL], null, 2)
      .split('\n')
      .map((line) => ' ' + line.padEnd(40) + '+')
      .join('\n')
    const pasted = ['                 QUERY PLAN', '-----------------------------', body, '(1 row)'].join(
      '\n',
    )
    const plan = ok(pasted)
    expect(plan.root.nodeType).toBe('Seq Scan')
  })

  it('leaves a normal paste untouched when there is no psql frame', () => {
    const input = '{"a": "trailing plus +"}'
    expect(stripPsqlFrame(input)).toBe(input)
    expect(sanitizeInput('  ' + input + '\n')).toBe(input)
  })
})

describe('optional fields', () => {
  it('handles a plan captured without ANALYZE', () => {
    const plan = ok(
      JSON.stringify({
        Plan: { 'Node Type': 'Seq Scan', 'Plan Rows': 42, 'Total Cost': 12.5 },
        'Planning Time': 0.1,
      }),
    )
    expect(plan.hasTimings).toBe(false)
    expect(plan.hasBuffers).toBe(false)
    expect(plan.root.actualRowsPerLoop).toBeNull()
    expect(plan.root.estimateError).toBeNull()
    expect(plan.root.loops).toBe(1)
  })

  it('detects BUFFERS output', () => {
    const withBuffers = ok(JSON.stringify(healthyPlan))
    expect(withBuffers.hasBuffers).toBe(true)
    expect(withBuffers.root.buffers.sharedHit).toBeGreaterThan(0)
  })

  it('survives a node with nothing but a Node Type', () => {
    const plan = ok(JSON.stringify({ 'Node Type': 'Result' }))
    expect(plan.root.nodeType).toBe('Result')
    expect(plan.root.inclusiveMs).toBe(0)
    expect(plan.root.exclusiveMs).toBe(0)
  })
})

describe('nesting', () => {
  it('parses CTE and SubPlan nodes with their relationships intact', () => {
    const plan = ok(
      JSON.stringify({
        Plan: {
          'Node Type': 'Aggregate',
          'Actual Total Time': 10,
          'Actual Loops': 1,
          'Actual Rows': 1,
          'Plan Rows': 1,
          Plans: [
            {
              'Node Type': 'Aggregate',
              'Parent Relationship': 'InitPlan',
              'Subplan Name': 'CTE totals',
              'Actual Total Time': 4,
              'Actual Loops': 1,
              'Actual Rows': 3,
              'Plan Rows': 3,
            },
            {
              'Node Type': 'CTE Scan',
              'Parent Relationship': 'Outer',
              'CTE Name': 'totals',
              'Actual Total Time': 8,
              'Actual Loops': 1,
              'Actual Rows': 3,
              'Plan Rows': 3,
            },
          ],
        },
      }),
    )
    expect(plan.nodes.map((current) => current.nodeType)).toEqual([
      'Aggregate',
      'Aggregate',
      'CTE Scan',
    ])
    expect(plan.nodes[1]!.parentRelationship).toBe('InitPlan')
    expect(plan.nodes[1]!.subplanName).toBe('CTE totals')
    expect(plan.nodes[2]!.cteName).toBe('totals')
  })

  it('parses a plan nested 500 levels deep without blowing the stack', () => {
    let current: Record<string, unknown> = { 'Node Type': 'Seq Scan', 'Actual Total Time': 0.1 }
    for (let depth = 0; depth < 500; depth += 1) {
      current = { 'Node Type': 'Nested Loop', 'Actual Total Time': 0.1, Plans: [current] }
    }
    const plan = ok(JSON.stringify({ Plan: current }))
    expect(plan.nodes).toHaveLength(501)
    expect(plan.summary.maxDepth).toBe(500)
    expect(plan.nodes[500]!.nodeType).toBe('Seq Scan')
  })
})

describe('error messages', () => {
  it('rejects empty input', () => {
    expect(err('   \n  ').message).toMatch(/input is empty/)
  })

  it('recognises text-format EXPLAIN', () => {
    const error = err(
      'Seq Scan on orders  (cost=0.00..1234.00 rows=1000 width=44) (actual time=0.01..3.2 rows=999 loops=1)',
    )
    expect(error.message).toMatch(/text-format EXPLAIN/)
    expect(error.hint).toMatch(/FORMAT JSON/)
  })

  it('recognises YAML format', () => {
    expect(err('- Plan: \n    Node Type: "Seq Scan"').message).toMatch(/FORMAT YAML/)
  })

  it('recognises XML format', () => {
    expect(err('<explain xmlns="http://www.postgresql.org/2009/explain">').message).toMatch(
      /FORMAT XML/,
    )
  })

  it('points at the line and column of a JSON syntax error', () => {
    const error = err('[\n  {\n    "Plan": {,\n  }\n]')
    expect(error.message).toMatch(/not valid JSON/)
    expect(error.detail).toMatch(/^line 3, column \d+/)
  })

  it('explains an empty array', () => {
    expect(err('[]').message).toMatch(/array is empty/)
  })

  it('lists the keys it did find when there is no Plan', () => {
    const error = err(JSON.stringify({ rows: 3, columns: ['a'] }))
    expect(error.message).toMatch(/no "Plan" key/)
    expect(error.detail).toBe('top-level keys found: "rows", "columns"')
  })

  it('rejects a Plan value that is not a node', () => {
    expect(err(JSON.stringify({ Plan: { cost: 3 } })).message).toMatch(/no "Node Type"/)
  })

  it('rejects a "Plans" value that is not an array of children', () => {
    const error = err(JSON.stringify({ Plan: { 'Node Type': 'Seq Scan', Plans: 'nope' } }))
    expect(error.message).toMatch(/plan tree is malformed/)
    expect(error.detail).toMatch(/"Plans" on the Seq Scan node is the string "nope"/)
  })

  it.each([
    ['a string', 'a'],
    ['null', null],
    ['a number', 7],
    ['an object with no Node Type', { 'Actual Total Time': 1 }],
  ])('rejects a child that is %s', (_name, child) => {
    const error = err(JSON.stringify({ Plan: { 'Node Type': 'Seq Scan', Plans: [child] } }))
    expect(error.message).toMatch(/plan tree is malformed/)
    expect(error.detail).toMatch(/^Child 1 of the Seq Scan node is /)
    // It is bad input, not a bug in this code, so it must not say otherwise.
    expect(error.hint).not.toMatch(/open an issue/)
  })

  it('names what it found when the payload is not an object at all', () => {
    expect(err(JSON.stringify({ 'QUERY PLAN': null })).message).toMatch(/but found null/)
    expect(err(JSON.stringify([[{ Plan: { 'Node Type': 'Seq Scan' } }]])).message).toMatch(
      /but found a nested array/,
    )
  })

  it('rejects input that is not JSON at all', () => {
    const error = err('select * from orders;')
    expect(error.message).toMatch(/does not start with/)
    expect(error.detail).toMatch(/select \* from orders/)
  })
})

describe('normalizeExplainPayload', () => {
  it('unwraps nested arrays only one level, as PostgreSQL emits them', () => {
    const result = normalizeExplainPayload([[MINIMAL]])
    expect(result.ok).toBe(false)
  })

  it('accepts the plain result object', () => {
    const result = normalizeExplainPayload(MINIMAL)
    expect(result.ok).toBe(true)
  })
})
