/**
 * Generates the bundled sample plans in `src/samples/plans/`.
 *
 * The plans are NOT hand-written: this script boots a real PostgreSQL 18.3
 * (compiled to WASM via @electric-sql/pglite), builds a small e-commerce
 * schema, loads it with deterministic data, and captures the output of
 * `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for each scenario.
 *
 * Run with: npm run samples:generate
 *
 * Absolute timings differ between runs and machines (the committed plans come
 * from one run on WASM), but the plan *shapes* — the pathologies each scenario
 * is meant to demonstrate — are reproducible.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, '..', 'src', 'samples', 'plans')
const fixtureDir = join(here, '..', 'src', 'test', 'fixtures')

const SCHEMA = `
create table customers (
  id          int primary key,
  country     text not null,
  segment     text not null,
  signup_date date not null
);

create table orders (
  id          int primary key,
  customer_id int  not null,
  status      text not null,
  region      text not null,
  total_cents int  not null,
  placed_at   timestamptz not null
);

create table order_items (
  id          int primary key,
  order_id    int  not null,
  sku         text not null,
  qty         int  not null,
  price_cents int  not null
);

create table promo_codes (
  code     text not null,
  region   text not null,
  discount int  not null
);

-- Deliberately left without any index: the inner side of the nested-loop
-- blow-up scenario.
create table shipping_zones (
  region     text not null,
  carrier    text not null,
  base_cents int  not null
);

insert into customers
select g,
       (array['DE','FR','GB','US','TR','ES','IT','NL','PL','SE'])[1 + (g % 10)],
       (array['free','pro','team','enterprise'])[1 + (g % 4)],
       date '2022-01-01' + (g % 900)
from generate_series(1, 20000) g;

insert into orders
select g,
       1 + ((g::bigint * 7919) % 20000)::int,
       case when g % 10 < 6 then 'shipped'
            when g % 10 < 8 then 'pending'
            when g % 10 = 8 then 'cancelled'
            else 'refunded' end,
       (array['EU-WEST','EU-CENTRAL','NA-EAST','NA-WEST','APAC'])[1 + (g % 5)],
       500 + ((g::bigint * 37) % 90000)::int,
       timestamptz '2024-01-01 00:00:00+00'
         + make_interval(days => (g % 365)::int, secs => ((g::bigint * 131) % 86400)::int)
from generate_series(1, 200000) g;

insert into order_items
select g,
       1 + (g % 200000),
       'SKU-' || lpad(((g::bigint * 7919) % 5000)::text, 5, '0'),
       1 + (g % 5),
       100 + ((g::bigint * 13) % 20000)::int
from generate_series(1, 600000) g;

insert into promo_codes
select 'PROMO-' || g,
       (array['EU-WEST','EU-CENTRAL','NA-EAST','NA-WEST','APAC'])[1 + (g % 5)],
       5 + (g % 20)
from generate_series(1, 3000) g;

insert into shipping_zones
select (array['EU-WEST','EU-CENTRAL','NA-EAST','NA-WEST','APAC'])[1 + (g % 5)],
       'carrier-' || (1 + (g % 12)),
       300 + (g % 40) * 25
from generate_series(1, 240) g;

create index orders_placed_at_idx      on orders (placed_at);
create index orders_customer_id_idx    on orders (customer_id);
create index order_items_order_id_idx  on order_items (order_id);
create index orders_recent_cover_idx   on orders (placed_at, customer_id, total_cents);

analyze;
`

interface Scenario {
  id: string
  /** GUCs applied before the EXPLAIN and reset afterwards. */
  setup?: string[]
  /** DDL/DML run once before the scenario. Scenarios run in declaration order. */
  prepare?: string[]
  sql: string
}

const SCENARIOS: Scenario[] = [
  {
    id: 'healthy-index-join',
    sql: `select o.id, o.placed_at, o.total_cents, c.country, c.segment
from orders o
join customers c on c.id = o.customer_id
where o.placed_at >= timestamptz '2024-06-01 00:00:00+00'
  and o.placed_at <  timestamptz '2024-06-02 00:00:00+00'
order by o.placed_at
limit 50`,
  },
  {
    id: 'bad-estimate',
    sql: `select c.country, count(*) as orders, sum(o.total_cents) as revenue
from orders o
join customers c on c.id = o.customer_id
where lower(o.status) = 'shipped'
  and o.total_cents > 85000
group by c.country
order by revenue desc
limit 10`,
  },
  {
    id: 'external-merge-sort',
    setup: [`set work_mem = '64kB'`],
    sql: `select oi.sku, oi.order_id, oi.price_cents
from order_items oi
where oi.price_cents > 2000
order by oi.sku, oi.price_cents`,
  },
  {
    id: 'nested-loop-blowup',
    setup: [
      `set enable_hashjoin = off`,
      `set enable_mergejoin = off`,
      `set enable_material = off`,
    ],
    sql: `select o.id, o.placed_at, z.carrier, z.base_cents
from orders o
join shipping_zones z on z.region = o.region
where o.placed_at >= timestamptz '2024-11-01 00:00:00+00'
  and o.placed_at <  timestamptz '2024-11-03 00:00:00+00'`,
  },
  {
    id: 'cte-heap-fetches',
    setup: [`set enable_seqscan = off`, `set enable_bitmapscan = off`],
    // Vacuum + analyze first so the planner believes the table is all-visible
    // and chooses an index-only scan, then dirty a row on most heap pages
    // *without* re-vacuuming. That is exactly how a healthy index-only scan
    // degrades in production: the visibility map goes stale after a write
    // burst and every tuple needs a heap fetch after all.
    prepare: [
      `vacuum analyze orders`,
      `update orders set total_cents = total_cents + 0 where id % 7 = 0`,
    ],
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
order by spend desc`,
  },
]

/**
 * Small plans captured purely to pin down executor semantics in the unit
 * tests (InitPlan attribution, SubPlan loops, never-executed branches).
 */
const FIXTURES: Scenario[] = [
  {
    id: 'initplan-scalar',
    sql: `select count(*) from orders
where total_cents > (select avg(total_cents) from orders)`,
  },
  {
    id: 'subplan-correlated',
    sql: `select o.id, (select count(*) from order_items oi where oi.order_id = o.id)
from orders o
where o.id < 40`,
  },
  {
    id: 'cte-read-twice',
    // The CTE is materialised once but scanned twice. Only the CTE Scan the
    // executor pulls first pays for building it; the second replays the
    // tuplestore in microseconds. Attributing the build to the wrong scan
    // drives that node negative and loses the time from the total, so this
    // shape pins down which scan is charged.
    sql: `with region_totals as materialized (
  select region, sum(total_cents) as spend
  from orders
  group by region
)
select (select count(*) from region_totals) + (select sum(spend) from region_totals)`,
  },
  {
    id: 'never-executed',
    // The outer side returns no rows, so the inner index scan is never
    // executed at all: PostgreSQL reports "Actual Loops": 0 for it.
    setup: [`set enable_hashjoin = off`, `set enable_mergejoin = off`],
    sql: `select o.id, c.country
from orders o
join customers c on c.id = o.customer_id
where o.placed_at >= timestamptz '2099-01-01 00:00:00+00'`,
  },
]

type ExplainRow = { 'QUERY PLAN': unknown }

/** Renders a scalar plan field; anything non-scalar is not worth printing. */
function field(plan: Record<string, unknown>, key: string): string {
  const value = plan[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function describe(plan: Record<string, unknown>, depth = 0): string[] {
  const lines: string[] = []
  const label = [
    field(plan, 'Node Type'),
    plan['Relation Name'] ? `on ${field(plan, 'Relation Name')}` : '',
    plan['Index Name'] ? `using ${field(plan, 'Index Name')}` : '',
    `(est ${field(plan, 'Plan Rows')} / act ${field(plan, 'Actual Rows')} x${field(plan, 'Actual Loops')}, ${field(plan, 'Actual Total Time')}ms)`,
    plan['Sort Method'] ? `[${field(plan, 'Sort Method')}]` : '',
    plan['Heap Fetches'] !== undefined ? `[heap fetches ${field(plan, 'Heap Fetches')}]` : '',
    plan['Hash Batches'] !== undefined ? `[batches ${field(plan, 'Hash Batches')}]` : '',
  ]
    .filter(Boolean)
    .join(' ')
  lines.push(`${'  '.repeat(depth)}-> ${label}`)
  for (const child of (plan['Plans'] as Record<string, unknown>[] | undefined) ?? []) {
    lines.push(...describe(child, depth + 1))
  }
  return lines
}

async function main(): Promise<void> {
  const db = await PGlite.create()
  console.log('booting postgres…')
  const version = (await db.query<{ version: string }>('select version()')).rows[0].version
  console.log(version)

  console.log('building schema and loading data (this takes a minute)…')
  await db.exec(SCHEMA)

  await mkdir(outDir, { recursive: true })

  for (const scenario of SCENARIOS) {
    for (const stmt of scenario.prepare ?? []) await db.exec(stmt)
    for (const stmt of scenario.setup ?? []) await db.exec(stmt)

    // Warm the cache so the captured plan reflects steady state rather than
    // first-touch I/O, which is meaningless under WASM anyway.
    await db.exec(`explain (analyze, buffers, format json) ${scenario.sql}`)
    const res = await db.query<ExplainRow>(
      `explain (analyze, buffers, format json) ${scenario.sql}`,
    )

    for (const stmt of scenario.setup ?? []) {
      const name = /set\s+([a-z_]+)/i.exec(stmt)?.[1]
      if (name) await db.exec(`reset ${name}`)
    }

    const payload = res.rows[0]['QUERY PLAN'] as Record<string, unknown>[]
    const file = join(outDir, `${scenario.id}.json`)
    await writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')

    console.log(`\n=== ${scenario.id} ===`)
    console.log(
      describe(payload[0]['Plan'] as Record<string, unknown>).join('\n'),
    )
    console.log(
      `    execution ${field(payload[0], 'Execution Time')}ms, planning ${field(payload[0], 'Planning Time')}ms`,
    )
  }

  console.log('\ngenerating test fixtures…')
  await mkdir(fixtureDir, { recursive: true })
  for (const fixture of FIXTURES) {
    for (const stmt of fixture.setup ?? []) await db.exec(stmt)
    await db.exec(`explain (analyze, buffers, format json) ${fixture.sql}`)
    const res = await db.query<ExplainRow>(
      `explain (analyze, buffers, format json) ${fixture.sql}`,
    )
    for (const stmt of fixture.setup ?? []) {
      const name = /set\s+([a-z_]+)/i.exec(stmt)?.[1]
      if (name) await db.exec(`reset ${name}`)
    }
    const payload = res.rows[0]['QUERY PLAN'] as Record<string, unknown>[]
    await writeFile(
      join(fixtureDir, `${fixture.id}.json`),
      `${JSON.stringify(payload, null, 2)}\n`,
      'utf8',
    )
    console.log(`\n=== fixture ${fixture.id} ===`)
    console.log(describe(payload[0]['Plan'] as Record<string, unknown>).join('\n'))
  }

  await db.close()
  console.log(`\nwrote ${SCENARIOS.length} plans to ${outDir}`)
}

await main()
