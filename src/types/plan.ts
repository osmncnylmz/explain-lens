/**
 * Shapes of the JSON that `EXPLAIN (FORMAT JSON)` emits.
 *
 * PostgreSQL adds keys between major versions and only emits many of them
 * under specific options (ANALYZE, BUFFERS, VERBOSE, WAL, SETTINGS), so every
 * field beyond `Node Type` is optional and the index signature is deliberate:
 * the node detail panel renders whatever the server actually sent, including
 * keys this code has never heard of.
 */
export interface RawPlanNode {
  'Node Type': string
  Plans?: RawPlanNode[]
  [key: string]: unknown
}

export interface RawTrigger {
  'Trigger Name'?: string
  Relation?: string
  Time?: number
  Calls?: number
  [key: string]: unknown
}

export interface RawExplainResult {
  Plan: RawPlanNode
  'Planning Time'?: number
  'Execution Time'?: number
  Planning?: Record<string, unknown>
  Triggers?: RawTrigger[]
  [key: string]: unknown
}

/** Buffer counters, already summed across every loop of a node. */
export interface Buffers {
  sharedHit: number
  sharedRead: number
  sharedDirtied: number
  sharedWritten: number
  localHit: number
  localRead: number
  localDirtied: number
  localWritten: number
  tempRead: number
  tempWritten: number
}

/** A node of the normalised plan tree the whole app works against. */
export interface PlanNode {
  /** Stable positional id, e.g. `0.1.0`. Used for selection and keyboard nav. */
  id: string
  parentId: string | null
  depth: number
  children: PlanNode[]
  raw: RawPlanNode

  nodeType: string
  /** Human sentence: `Index Scan on orders using orders_placed_at_idx`. */
  label: string
  relationName: string | null
  indexName: string | null
  alias: string | null
  cteName: string | null
  subplanName: string | null
  parentRelationship: string | null

  /** `Actual Loops`; 0 means the node was never executed. */
  loops: number
  neverExecuted: boolean
  /** `Actual Total Time`, which PostgreSQL reports per loop, not per node. */
  actualTotalTimeMs: number | null
  actualStartupTimeMs: number | null
  /** `Actual Total Time` x `Actual Loops`: wall time of this whole subtree. */
  inclusiveMs: number
  /** Time spent in this node itself, children and CTE builds removed. */
  exclusiveMs: number
  /** `exclusiveMs` as a fraction of the plan's total execution time. */
  exclusiveShare: number
  /** True when raw subtraction went negative and the value was clamped to 0. */
  exclusiveClamped: boolean
  /**
   * InitPlan subtrees whose cost was charged to this node because this is
   * where their output parameter is consumed. Empty for almost every node;
   * shown in the detail panel so the arithmetic is auditable.
   */
  initPlanCharges: { nodeId: string; label: string; ms: number }[]

  /** `Plan Rows`: the estimate, also per loop. */
  planRows: number | null
  /** `Actual Rows`, per loop again. */
  actualRowsPerLoop: number | null
  /** `Actual Rows` x `Actual Loops`. */
  actualRowsTotal: number | null
  /** `Rows Removed by Filter`, per loop. */
  rowsRemovedByFilter: number | null
  rowsRemovedByIndexRecheck: number | null
  /** `max(ratio, 1/ratio)`: how wrong the estimate was, ignoring which way. */
  estimateError: number | null
  estimateDirection: 'under' | 'over' | 'exact' | null

  buffers: Buffers
  planWidth: number | null
  startupCost: number | null
  totalCost: number | null

  sortMethod: string | null
  sortSpaceType: string | null
  sortSpaceUsedKb: number | null
  hashBatches: number | null
  originalHashBatches: number | null
  diskUsageKb: number | null
  heapFetches: number | null
  workersPlanned: number | null
  workersLaunched: number | null
}

export interface Trigger {
  name: string
  relation: string | null
  timeMs: number
  calls: number
}

export interface PlanSummary {
  executionTimeMs: number | null
  planningTimeMs: number | null
  /** Denominator for every share/percentage in the UI. */
  totalTimeMs: number
  nodeCount: number
  maxDepth: number
  slowestNodeId: string | null
  worstEstimateNodeId: string | null
  triggerTimeMs: number
}

export interface ParsedPlan {
  root: PlanNode
  /** Depth-first, parents before children. */
  nodes: PlanNode[]
  byId: Map<string, PlanNode>
  summary: PlanSummary
  triggers: Trigger[]
  /** False for a plain `EXPLAIN` with no ANALYZE: no timings, no actual rows. */
  hasTimings: boolean
  hasBuffers: boolean
}
