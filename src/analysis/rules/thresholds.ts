/**
 * Every number a rule fires on, in one place.
 *
 * These are judgement calls, not laws of nature. They are collected here so
 * the reasoning is visible, the tests can address them by name, and nobody has
 * to hunt for a magic constant buried in a rule.
 */
export const THRESHOLDS = {
  estimate: {
    /** Below this many rows on both sides, a wrong estimate cannot hurt. */
    minRows: 100,
    /** actual/estimated (or the inverse) above this is worth a warning. */
    warning: 10,
    /** ... and above this the planner was working with fiction. */
    critical: 100,
    /**
     * A misestimate propagates upward, so a node is only reported when its own
     * error is meaningfully worse than its children's - otherwise one bad scan
     * lights up the entire ancestor chain.
     */
    inheritedFactor: 0.8,
  },
  seqScanFilter: {
    /** Fraction of scanned rows thrown away by the filter. */
    fraction: 0.9,
    /** Ignore small tables: scanning 500 rows and keeping 5 is free. */
    minRowsRemoved: 10_000,
    severeFraction: 0.98,
  },
  spill: {
    /** A node this expensive that also spilled is the headline problem. */
    criticalShare: 0.3,
  },
  nestedLoop: {
    /** Re-executions of the inner side before it is worth mentioning. */
    minLoops: 1_000,
    /** Total rows read by the inner side across all loops. */
    minInnerRows: 100_000,
    criticalShare: 0.25,
  },
  heapFetches: {
    minFetches: 1_000,
    /** Heap fetches per row returned. */
    ratio: 0.1,
    severeRatio: 0.5,
  },
  dominantNode: {
    /**
     * A query this fast has no hotspot worth naming - the whole thing costs
     * less than the round trip that fetched it.
     */
    minTotalMs: 1,
    /** Share of execution time spent in a single node's own work. */
    info: 0.3,
    warning: 0.5,
    critical: 0.7,
  },
  planningTime: {
    /** Planning is only interesting once it costs real milliseconds ... */
    minMs: 5,
    /** ... and outweighs the execution it was preparing for. */
    ratio: 1,
  },
} as const
