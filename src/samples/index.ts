import badEstimate from './plans/bad-estimate.json'
import cteHeapFetches from './plans/cte-heap-fetches.json'
import externalMergeSort from './plans/external-merge-sort.json'
import healthyIndexJoin from './plans/healthy-index-join.json'
import nestedLoopBlowup from './plans/nested-loop-blowup.json'

export interface SamplePlan {
  id: string
  /** Menu label. */
  title: string
  /** One line, shown under the label. */
  blurb: string
  /** What to look at once it is loaded. */
  story: string
  sql: string
  /** Session settings used to provoke the shape, if any. */
  setup: readonly string[]
  payload: unknown
}

/**
 * Bundled plans, captured from a real PostgreSQL 18.3 by
 * `scripts/generate-samples.ts` (which runs the server in WASM via PGlite, so
 * it needs no database of its own). Nothing here is hand-written: the numbers
 * are whatever that run produced.
 */
export const SAMPLE_PLANS: readonly SamplePlan[] = [
  {
    id: 'healthy-index-join',
    title: 'A plan with nothing wrong',
    blurb: 'Index scan feeding a nested loop, 50 rows out, sub-millisecond.',
    story:
      'The baseline. Estimates are close, every scan is an index scan, and the inner side of ' +
      'the nested loop runs 50 times against a primary key. Useful for seeing what "no ' +
      'findings" looks like.',
    setup: [],
    sql: `select o.id, o.placed_at, o.total_cents, c.country, c.segment
from orders o
join customers c on c.id = o.customer_id
where o.placed_at >= timestamptz '2024-06-01 00:00:00+00'
  and o.placed_at <  timestamptz '2024-06-02 00:00:00+00'
order by o.placed_at
limit 50;`,
    payload: healthyIndexJoin,
  },
  {
    id: 'bad-estimate',
    title: 'Estimate off by two orders of magnitude',
    blurb: 'lower(status) hides the column from the statistics, and the plan collapses.',
    story:
      'Wrapping a column in a function throws away the statistics for it, so the planner falls ' +
      'back to a default selectivity guess. It expected 62 rows and got 7,311 - and every ' +
      'decision above the scan was made for the wrong data size.',
    setup: [],
    sql: `select c.country, count(*) as orders, sum(o.total_cents) as revenue
from orders o
join customers c on c.id = o.customer_id
where lower(o.status) = 'shipped'
  and o.total_cents > 85000
group by c.country
order by revenue desc
limit 10;`,
    payload: badEstimate,
  },
  {
    id: 'external-merge-sort',
    title: 'Sort spilling to disk',
    blurb: 'Half a million rows sorted with 64kB of work_mem: external merge.',
    story:
      'The sort is the entire query. With work_mem set to 64kB it cannot hold the input, so it ' +
      'writes 15.6 MB of temporary files and merges them back - which is why the sort costs ' +
      'roughly five times the scan that feeds it.',
    setup: [`set work_mem = '64kB';`],
    sql: `select oi.sku, oi.order_id, oi.price_cents
from order_items oi
where oi.price_cents > 2000
order by oi.sku, oi.price_cents;`,
    payload: externalMergeSort,
  },
  {
    id: 'nested-loop-blowup',
    title: 'Nested loop over an unindexed table',
    blurb: 'A 240-row sequential scan, re-run 1,096 times.',
    story:
      'The inner Seq Scan reports 0.02ms, which looks free until you notice "loops=1096". This ' +
      'is the case exclusive time exists for: multiply by the loop count and that one node ' +
      'turns out to own most of the query.',
    setup: [
      'set enable_hashjoin = off;',
      'set enable_mergejoin = off;',
      'set enable_material = off;',
    ],
    sql: `select o.id, o.placed_at, z.carrier, z.base_cents
from orders o
join shipping_zones z on z.region = o.region
where o.placed_at >= timestamptz '2024-11-01 00:00:00+00'
  and o.placed_at <  timestamptz '2024-11-03 00:00:00+00';`,
    payload: nestedLoopBlowup,
  },
  {
    id: 'cte-heap-fetches',
    title: 'CTE plus a stale visibility map',
    blurb: 'A materialised CTE, and an index-only scan that fetches from the heap anyway.',
    story:
      'Two things at once. The CTE is an InitPlan whose cost is really paid inside the CTE ' +
      'Scan far below it - subtract it in the obvious place and the root node goes negative. ' +
      'And the index-only scan makes 55,391 heap fetches for 49,849 rows, because the table ' +
      'was written to after its last vacuum.',
    setup: ['set enable_seqscan = off;', 'set enable_bitmapscan = off;'],
    sql: `with recent as materialized (
  select customer_id, sum(total_cents) as spend, count(*) as n
  from orders
  where placed_at >= timestamptz '2024-10-01 00:00:00+00'
  group by customer_id
)
select c.segment, count(*) as customers, sum(r.spend) as spend
from recent r
join customers c on c.id = r.customer_id
where r.n >= 3
group by c.segment
order by spend desc;`,
    payload: cteHeapFetches,
  },
]

export function findSample(id: string): SamplePlan | undefined {
  return SAMPLE_PLANS.find((sample) => sample.id === id)
}
