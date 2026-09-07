# explain-lens

**Paste a PostgreSQL `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` plan and see, in seconds, which node is actually costing you the query.**

[![CI](https://github.com/osmncnylmz/explain-lens/actions/workflows/ci.yml/badge.svg)](https://github.com/osmncnylmz/explain-lens/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Once GitHub Pages is enabled for this repository, the live app is at
**https://osmncnylmz.github.io/explain-lens/** — it is a static build with no
backend, so the deployed artefact is exactly what `npm run build` produces here.

---

## Why this exists

A query plan tells you everything, badly. In the nested-loop sample bundled
here, the node that owns a third of the runtime prints `actual time=0.031` and
looks like the cheapest thing in the plan — because that figure is per *loop*,
and the node ran 1,096 times. The number you actually want, how long a node
spent doing its own work, is not printed anywhere: you have to reconstruct it by
scaling every node by its loop count and subtracting its children.

That reconstruction has two traps. The loop multiplier has to be applied to the
children as well, or every inner side of a nested loop looks free. And an
`InitPlan` sub-tree has to be subtracted from the node that *ran* it, not the
node it is *printed* under — get that one wrong and the root of a perfectly
ordinary CTE query comes out with negative self time.

explain-lens does that arithmetic properly, shows its working for every node,
and then puts a small rules engine on top that names the specific pathology it
can see, why it matters, and what to try. It runs entirely in the browser: no
upload, no account, no network calls at runtime, and a plan you paste never
leaves the tab.

## Quickstart

```bash
git clone https://github.com/osmncnylmz/explain-lens.git
cd explain-lens
npm install
npm run dev              # http://localhost:5173
```

Then click any of the five bundled sample plans — no database needed to try it.

```bash
npm test                 # 140 tests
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

Paste the result (`ANALYZE` really runs the statement — wrap writes in a
transaction you roll back). The parser accepts the array PostgreSQL emits, a
single unwrapped object, a bare plan node, a `{"QUERY PLAN": [...]}` payload
from a driver, psql's aligned output with the `QUERY PLAN` header and trailing
`+` continuation markers still attached, and a markdown code fence around any of
those. A plan captured without `ANALYZE` loads too — you get the tree and the
estimates, and the UI says plainly that there are no timings.

## What it shows

| View | What it is for |
| --- | --- |
| **Plan tree** | Every node as a card: type, relation, index, rows actual vs. estimated, loops, buffers, sort method, heap fetches. Colour-graded by **self** time, connectors weighted by row volume. Collapsible, keyboard navigable. |
| **Timing** | Self time per node, sorted. One glance tells you whether the query has one hotspot or a hundred small ones. |
| **Diagnostics** | Findings from nine rules, ranked by severity. Each says what was seen, why it matters, and what to try. |
| **Node detail** | Every field the plan reported for the selected node, including keys this code has never heard of — plus the arithmetic behind its self time. |
| **Summary** | Execution and planning time, node count, slowest node by self time, worst row estimate. |

## Architecture

No backend, no state library, no chart library. Plain React state, and the tree
and timing bars are hand-written SVG and CSS.

```
src/
  types/plan.ts            Raw EXPLAIN JSON shapes + the normalised PlanNode model
  analysis/
    parse.ts               Input sanitising, shape normalising, specific error messages
    model.ts               Tree construction, exclusive time, InitPlan attribution
    heat.ts                The heat ramps and the share -> heat mapping
    format.ts              Every number the UI prints goes through here
    rules/                 One file per diagnostic rule + shared thresholds
  components/              Header, input, tree, timing, diagnostics, node detail
  samples/plans/*.json     Five real plans, captured by scripts/generate-samples.ts
  test/fixtures/*.json     Three more, captured to pin down executor semantics
scripts/generate-samples.ts  Boots PostgreSQL 18.3 in WASM and captures the above
```

Data flows one way: text → `parsePlanText` → `ParsedPlan` (an immutable tree
plus a flat list and an id index) → `analyzePlan` → findings. Components read
that structure and never mutate it. The only two runtime dependencies are
`react` and `react-dom`; everything else is a build or test tool.

The production bundle is 288.9 kB of JavaScript (86.6 kB gzipped) and 27.8 kB of
CSS (6.3 kB gzipped), including the 30 kB of bundled sample plans.

## The interesting part: getting self time right

### 1. `Actual Total Time` is per loop

Here is the inner side of the bundled nested-loop sample, verbatim:

```
Nested Loop                       actual total time = 86.030   loops = 1
  -> Bitmap Heap Scan on orders   actual total time =  1.488   loops = 1
       -> Bitmap Index Scan       actual total time =  0.183   loops = 1
  -> Seq Scan on shipping_zones   actual total time =  0.031   loops = 1096
```

Read the numbers as printed and the `Seq Scan` is the cheapest thing in the
plan. Multiply by its loop count and it is `0.031 × 1096 = 33.98 ms` — 37% of a
91 ms query, and the single change worth making. Every inclusive time in
explain-lens is `Actual Total Time × Actual Loops` before anything is subtracted
from it.

### 2. An `InitPlan` is listed in one place and executed in another

A CTE, or a scalar sub-query, appears as an `InitPlan` child of the topmost node
of its query level. It is *executed* by whichever node first reads its output —
usually a descendant, sometimes several levels down. Subtract it where it is
listed and you count it twice, because the descendant's own total already
contains it. In the bundled CTE sample that is not a rounding error:

```
Sort                                    subtree = 76.550 ms
  -> HashAggregate  {CTE recent}        subtree = 51.658 ms   (InitPlan child)
  -> HashAggregate                      subtree = 76.535 ms
```

`76.550 − 51.658 − 76.535 = −51.6 ms`. The CTE's cost is already inside the
`CTE Scan` four levels below.

So explain-lens charges each `InitPlan` to the node that consumes it: a CTE to
the `CTE Scan` over the same name, a scalar sub-query to the deepest node whose
expressions mention its parameter (`(InitPlan 1).col1` in PostgreSQL 17+, `$0`
in earlier versions). The `Sort` above then gets 0.015 ms of self time, the
`CTE Scan` is charged the 51.658 ms it really paid for, and **the eight self
times add up to exactly the 76.550 ms the root spent**.

`SubPlan` children are attached to the node that evaluates them, so those are
subtracted normally — the distinction matters and both are tested.

That invariant is the test:

```ts
expect(totalExclusive(plan)).toBeCloseTo(plan.root.inclusiveMs, 6)
```

asserted against all eight real captured plans, not just synthetic ones. It is
what makes every percentage in the UI trustworthy.

### 3. Children can legitimately out-measure their parent

Under `Gather`, a child's `Actual Loops` counts participating processes, so the
children's summed CPU time can exceed the parent's wall time. Those nodes are
clamped to zero self time and flagged, and the node panel says why instead of
showing a negative number.

The node detail panel prints the whole subtraction — subtree time, each child
removed, each InitPlan charged here, the remainder — so any number the UI ranks
by can be checked by hand.

## Diagnostics

Nine rules in `src/analysis/rules/`, each in its own file with its own tests,
and every threshold collected in `thresholds.ts` so the judgement calls are
visible rather than buried.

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

Two things kept the noise down, and both are tested:

- **A misestimate is reported once.** Bad estimates propagate up the tree, so a
  node is only flagged when no child is already about as wrong. One bad scan
  lights up one card, not the whole ancestor chain.
- **A `LIMIT` is not a misestimate.** A node under a `LIMIT` (or a semi/anti
  join) is cut short on purpose, so it legitimately returns fewer rows than
  estimated. Over-estimates there are suppressed; under-estimates still count.

The healthy sample plan produces **zero** findings, and that is a test too — a
diagnostics tool that always finds something is not useful.

## Where the sample plans come from

None of the bundled plans are hand-written. `scripts/generate-samples.ts` boots
a real **PostgreSQL 18.3** — compiled to WebAssembly via
[PGlite](https://pglite.dev), so it needs no server and no Docker — builds a
small e-commerce schema, loads it with deterministic data, provokes each
pathology, and captures the actual `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`
output:

| Sample | How it is provoked |
| --- | --- |
| A plan with nothing wrong | Index scan feeding a nested loop over a primary key. |
| Estimate off by two orders of magnitude | `lower(status) = 'shipped'` hides the column from the statistics, so the planner falls back to a default selectivity: 62 estimated, 7,311 actual. |
| Sort spilling to disk | `work_mem = '64kB'` against half a million rows: external merge, 15.6 MB of temporary files. |
| Nested loop over an unindexed table | Hash and merge joins disabled, joining against a table with no index at all. |
| CTE plus a stale visibility map | `VACUUM ANALYZE`, then dirty a row on most heap pages without re-vacuuming. The planner still believes the table is all-visible and picks an index-only scan, which then makes 55,391 heap fetches for 49,849 rows — exactly how a healthy index-only scan degrades after a write burst. |

Re-run `npm run samples:generate` to capture them again. Absolute timings will
differ; the plan shapes are reproducible.

## Design

The visual system has two data channels and does not let them borrow from each
other: **connector thickness is row volume** (log-scaled), **colour is time**.

The heat ramps vary lightness monotonically as well as hue — pale to rust in the
light theme, near-background to bright gold in the dark one — so the ordering
survives protanopia, deuteranopia, tritanopia and greyscale printing alike, and
they deliberately avoid a red-to-green axis. That is verified rather than
asserted: a test walks each ramp and requires WCAG relative luminance to be
strictly monotonic across it. Colour is also never the only channel — every heat
swatch is printed next to the percentage it encodes, and every finding carries
an icon and a word as well as a colour.

Both themes are designed as palettes rather than inversions, follow
`prefers-color-scheme` by default, and the manual override persists in
`localStorage`. The theme is applied by a small inline script in `index.html`
before first paint, so there is no flash of the wrong theme.

Keyboard and accessibility: the tree is a real ARIA `tree` with roving
`tabindex`, arrow-key navigation (`←`/`→` collapse and expand, `Home`/`End`
jump), `Enter` to open a node and `Escape` to clear the selection. Focus rings
are visible everywhere, each tree node carries a spoken summary of its own
numbers rather than the whole subtree's text, and `prefers-reduced-motion` is
respected. Wide content scrolls inside its own container; the page never scrolls
sideways.

## Tests

140 tests over 6 files, run with `npm test`:

- **Parser** — every accepted input shape, plans without `ANALYZE`, missing
  optional fields, CTE and SubPlan relationships, a 500-level-deep plan, and
  each error message including the line and column of a JSON syntax error.
- **Model** — the loop multiplier, InitPlan and CTE attribution (both the
  PostgreSQL 17+ and the older parameter spelling), SubPlan subtraction,
  never-executed nodes, `Gather` clamping, node naming, and the self-time
  invariant against all eight captured plans.
- **Rules** — every rule with positive and negative cases, the suppression
  logic, and an end-to-end check that each sample plan still surfaces the
  pathology it was captured for.
- **Heat and formatting** — ramp monotonicity by relative luminance, and the
  formatting table.
- **Components** — the empty state, an error path, loading a plan from a file,
  opening a node from the tree and from a finding, arrow-key navigation, view
  switching, theme persistence, and a walk that loads every bundled sample and
  clicks through every one of its nodes.

## Deployment

`.github/workflows/ci.yml` runs lint, typecheck, tests and build on every push
and pull request. `.github/workflows/deploy.yml` builds and publishes to GitHub
Pages on push to `main` using `actions/upload-pages-artifact` and
`actions/deploy-pages`; enable Pages with "GitHub Actions" as the source and the
first push does the rest.

`vite.config.ts` sets `base` to `/explain-lens/` for production builds, which is
the path a GitHub Pages project site is served from. Override it with the
`BASE_PATH` environment variable to host it anywhere else:

```bash
BASE_PATH=/ npm run build      # for a root-level static host
```

## License

MIT — see [LICENSE](LICENSE).
