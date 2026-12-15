# explain-lens

[![CI](https://github.com/osmncnylmz/explain-lens/actions/workflows/ci.yml/badge.svg)](https://github.com/osmncnylmz/explain-lens/actions/workflows/ci.yml)
[![Deploy](https://github.com/osmncnylmz/explain-lens/actions/workflows/deploy.yml/badge.svg)](https://github.com/osmncnylmz/explain-lens/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Paste a PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plan and see which node is
actually costing you the query.

**Live app: [osmncnylmz.github.io/explain-lens](https://osmncnylmz.github.io/explain-lens/)**
(five sample plans built in, no database needed)

![The nested-loop sample: the plan tree coloured by self time, with its findings](docs/screenshot.png)

Built with React 19, TypeScript (strict), Vite and Tailwind CSS, and tested with Vitest and
Testing Library. It is a static build with no backend, so a plan you paste never leaves the
browser. The self-time arithmetic lives in [`src/analysis/model.ts`](src/analysis/model.ts).

## What a plan does not tell you

In the nested-loop sample bundled here, the node that owns a third of the runtime prints
`actual time=0.031` and looks like the cheapest thing in the plan, because that figure is
per *loop* and the node ran 1,096 times. The
number you actually want, how long a node spent doing its own work, is not printed
anywhere. You reconstruct it by scaling every node by its loop count and subtracting its
children.

That reconstruction has two traps. The loop multiplier has to be applied to the children
as well, or every inner side of a nested loop looks free. And an `InitPlan` sub-tree has
to be subtracted from the node that *ran* it, not the node it is *printed* under; get that
wrong and the root of an ordinary CTE query comes out with negative self time.

explain-lens does that arithmetic and shows its working for every node. A rules engine with
nine rules then flags known problems, such as sorts that spill to disk, nested loops over
unindexed tables and index-only scans that still read the heap, and links each finding to
its node. It runs entirely in the browser: no upload, no account and no network calls at
runtime.

## Quickstart

```bash
git clone https://github.com/osmncnylmz/explain-lens.git
cd explain-lens
npm install
npm run dev              # http://localhost:5173
```

Then click any of the five bundled sample plans. No database needed to try it.

```bash
npm test                 # 154 tests
npm run lint             # eslint, zero warnings tolerated
npm run typecheck        # tsc --build, strict
npm run build            # static bundle in dist/
npm run samples:generate # re-capture the sample plans from a real PostgreSQL
```

To use it on your own query:

```sql
EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
SELECT ...;
```

Paste the result. (`ANALYZE` really runs the statement, so wrap writes in a transaction you
roll back.) The parser accepts the array PostgreSQL emits, a single unwrapped object, a
bare plan node, a `{"QUERY PLAN": [...]}` payload from a driver, psql's aligned output with
the `QUERY PLAN` header and trailing `+` continuation markers still attached, and a
markdown code fence around any of those. A plan captured without `ANALYZE` loads too: you
get the tree and the estimates, and the UI says plainly that there are no timings.

## Reading the output

The tree is the default view. Every node is a card carrying its type, relation, index,
actual rows against estimated, loop count, buffers, sort method and heap fetches. The card
is colour-graded by self time and the connector into its parent is weighted by the rows
flowing through it. Collapsible, keyboard navigable.

The timing view lists every node sorted by self time, which shows whether the cost sits in
one node or is spread across many.

Diagnostics lists findings worst-first, and each finding that belongs to a node links to it
in the tree.

Selecting a node opens the detail panel. It prints every field the plan reported for that
node, including keys this code has never heard of, plus the arithmetic behind its self
time.

Along the top: execution and planning time, node count, slowest node by self time, worst
row estimate. The last two are buttons.

## Layout

No backend and no state library: plain React state. The tree and the timing bars are
hand-written SVG and CSS, with no chart library.

```
src/
  types/plan.ts            Raw EXPLAIN JSON shapes + the normalised PlanNode model
  analysis/
    parse.ts               Input sanitising, shape normalising, specific error messages
    model.ts               Tree construction, exclusive time, InitPlan attribution
    heat.ts                The heat ramps and the share -> heat mapping
    format.ts              Formatting for durations, row counts, ratios and sizes
    rules/                 One file per diagnostic rule + shared thresholds
  components/              Header, input, tree, timing, diagnostics, node detail
  samples/plans/*.json     Five real plans, captured by scripts/generate-samples.ts
  test/fixtures/*.json     Four more, captured to pin down executor semantics
scripts/generate-samples.ts  Boots PostgreSQL 18.3 in WASM and captures the above
```

Data flows one way: text goes to `parsePlanText`, which returns a `ParsedPlan` (the node
tree, a flat list of nodes and an id index), which `analyzePlan` turns into findings.
Components read that structure and never mutate it. The only two runtime dependencies are
`react` and `react-dom`; everything else is a build or test tool.

## Getting self time right

### `Actual Total Time` is per loop

Here are the timing fields of the bundled nested-loop sample:

```
Nested Loop                       actual total time = 86.030   loops = 1
  -> Bitmap Heap Scan on orders   actual total time =  1.488   loops = 1
       -> Bitmap Index Scan       actual total time =  0.183   loops = 1
  -> Seq Scan on shipping_zones   actual total time =  0.031   loops = 1096
```

Read as printed, the `Seq Scan` is the cheapest node in the plan. Multiplied by its loop
count it is `0.031 × 1096 = 33.98 ms`, 37% of the 91 ms query. Every inclusive time in
explain-lens is `Actual Total Time × Actual Loops` before anything is subtracted from it.

### An `InitPlan` is listed in one place and executed in another

A CTE, or a scalar sub-query, appears as an `InitPlan` child of the topmost node of its
query level. It is *executed* by whichever node first reads its output, usually a
descendant, sometimes several levels down. Subtract it where it is listed and you count it
twice, because the descendant's own total already contains it. In the bundled CTE sample:

```
Sort                                    subtree = 76.550 ms
  -> HashAggregate  {CTE recent}        subtree = 51.658 ms   (InitPlan child)
  -> HashAggregate                      subtree = 76.535 ms
```

`76.550 − 51.658 − 76.535 = −51.6 ms`. The CTE's cost is already inside the `CTE Scan` four
levels below.

So explain-lens charges each `InitPlan` to the node that consumes it: a CTE to the
`CTE Scan` over the same name, a scalar sub-query to the deepest node whose expressions
mention its parameter (`(InitPlan 1).col1` in PostgreSQL 17+, `$0` in earlier versions).
The `Sort` above then gets 0.015 ms of self time, the `CTE Scan` is charged the 51.658 ms
it really paid for, and the eight self times add up to exactly the 76.550 ms the root
spent.

`SubPlan` children are attached to the node that evaluates them, so those are subtracted
normally. Both cases are tested.

That invariant is the test:

```ts
expect(totalExclusive(plan)).toBeCloseTo(plan.root.inclusiveMs, 6)
```

asserted against all nine captured plans.

### Parallel plans are only partly handled

Under `Gather`, a child's `Actual Loops` counts participating processes, so the children's
summed CPU time can exceed the parent's wall time. The `Gather` is clamped to zero self time
and flagged, and the node panel says why instead of showing a negative number. The workers'
time is not yet divided back to wall-clock time, so on a parallel plan the shares of the
nodes below a `Gather` can add up to more than 100%.

The node detail panel prints the whole subtraction: subtree time, each child removed, each
InitPlan charged here, the remainder. Any number the UI ranks by can be checked by hand.

## Diagnostics

Nine rules in `src/analysis/rules/`, one per file, tested in `rules.test.ts`. All thresholds
are in `thresholds.ts`.

| Rule | Fires when |
| --- | --- |
| `dominant-node` | One node owns ≥30% of execution time on its own. |
| `bad-row-estimate` | Actual rows differ from the estimate by ≥10x, in either direction. |
| `nested-loop-blowup` | A nested loop re-runs an unindexed inner side ≥1,000 times. |
| `disk-spill` | A sort spilled to an external merge, a hash join split into batches, or a hash aggregate wrote to disk. |
| `seq-scan-filter` | A sequential scan discarded ≥90% of what it read (and ≥10,000 rows). |
| `index-only-heap-fetches` | An index-only scan still fetched from the heap for ≥10% of its rows. |
| `lossy-bitmap-scan` | A bitmap outgrew `work_mem` and fell back to page granularity. |
| `workers-not-launched` | Fewer parallel workers started than the plan was costed for. |
| `planning-dominates` | Planning took longer than the execution it was preparing for. |

Two things kept the noise down, and both are tested. A misestimate is reported once:
because bad estimates propagate up the tree, a node is only flagged when no child is
already about as wrong, so a bad scan is flagged on the scan itself and not again on each
of its ancestors. And a `LIMIT` is not a misestimate: a node under a `LIMIT`, or under a semi or anti
join, is cut short on purpose and legitimately returns fewer rows than estimated.
Over-estimates there are suppressed; under-estimates still count.

The healthy sample produces no findings, and a test checks that.

## Where the sample plans come from

None of the bundled plans are hand-written. `scripts/generate-samples.ts` boots a real
PostgreSQL 18.3, compiled to WebAssembly via [PGlite](https://pglite.dev) so it needs no
server and no Docker, builds a small e-commerce schema, loads it with deterministic data,
provokes each pathology, and captures the actual `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`
output.

The healthy plan is an index scan feeding a nested loop over a primary key. The bad
estimate comes from `lower(status) = 'shipped'`, which hides the column from the statistics
so the planner falls back to a default selectivity: 62 rows estimated, 7,311 actual. The
disk spill is `work_mem = '64kB'` against half a million rows, giving an external merge and
15.6 MB of temporary files. The nested-loop blow-up has hash and merge joins disabled and
joins against a table with no index on it at all.

The last sample needs some setup. `VACUUM ANALYZE`, then dirty a row on most heap
pages without re-vacuuming. The planner still believes the table is all-visible and picks
an index-only scan, which then makes 55,391 heap fetches for 49,849 rows: exactly how a
healthy index-only scan degrades after a write burst.

Re-run `npm run samples:generate` to capture them again. Absolute timings will differ; the
plan shapes are reproducible.

## Design

Connector thickness shows the number of rows (log scale) and colour shows time.

Colour is never load-bearing on its own: a heat swatch is always printed next to the
percentage it stands for, and a finding carries an icon and a severity word as well as a
tint. `heat.test.ts` walks each ramp and requires WCAG relative luminance to move strictly in one direction across it, which is
the property greyscale printing and colour blindness both depend on. Why those particular
hues is written down in `heat.ts`.

The light and dark themes each have their own palette, follow `prefers-color-scheme` by
default, and the manual override persists in `localStorage`. The theme is applied by a
small inline script in `index.html` before first paint, so there is no flash of the wrong
theme.

The tree is a real ARIA `tree` with roving `tabindex` and arrow-key navigation: `←`/`→`
collapse and expand, `Home`/`End` jump, `Enter` opens a node, `Escape` clears the
selection. Focus rings are visible everywhere, each tree node's accessible name holds only
its own numbers, not its whole subtree's text, and `prefers-reduced-motion` is
respected. Wide content scrolls inside its own container; the page never scrolls sideways.

## Tests

154 tests across six files, run with `npm test`.

The parser tests cover every accepted input shape, plans without `ANALYZE`, missing
optional fields, CTE and SubPlan relationships, a 500-level-deep plan, and each error
message including the line and column of a JSON syntax error. The model tests cover the
loop multiplier, InitPlan and CTE attribution in both the PostgreSQL 17+ and the older
parameter spelling, SubPlan subtraction, never-executed nodes, `Gather` clamping, node
naming, and the self-time invariant against all nine captured plans. Every rule has
positive and negative cases, plus the suppression logic and an end-to-end check that each
sample plan still surfaces the pathology it was captured for.

The rest: ramp monotonicity by relative luminance, the formatting table, and a component
suite that covers the empty state, an error path, loading a plan from a file, opening a
node from the tree and from a finding, arrow-key navigation, view switching, theme
persistence, and a walk that loads every bundled sample and clicks through every one of its
nodes.

## Deployment

`.github/workflows/ci.yml` runs lint, typecheck, tests and build on pushes to `main` and on
pull requests. `.github/workflows/deploy.yml` builds and publishes to GitHub Pages on push to
`main` using `actions/upload-pages-artifact` and `actions/deploy-pages`. Enable Pages with
"GitHub Actions" as the source and the first push does the rest.

`vite.config.ts` sets `base` to `/explain-lens/` for production builds, which is the path a
GitHub Pages project site is served from. Override it with the `BASE_PATH` environment
variable to host it anywhere else:

```bash
BASE_PATH=/ npm run build      # for a root-level static host
```

## License

MIT, see [LICENSE](LICENSE).
