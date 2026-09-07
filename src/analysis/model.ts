import {
  EMPTY_BUFFERS,
  type Buffers,
  type ParsedPlan,
  type PlanNode,
  type PlanSummary,
  type RawExplainResult,
  type RawPlanNode,
  type Trigger,
} from '../types/plan'

/* -------------------------------------------------------------------------- */
/* raw field access                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Thrown when the JSON parses but is not shaped like a plan tree - a `Plans`
 * value that is not an array, or a child that is not a plan node. PostgreSQL
 * never emits either, so it means the paste was truncated or hand-edited, and
 * the user needs to be told that rather than shown a tree with holes in it.
 */
export class PlanStructureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlanStructureError'
  }
}

/**
 * Keeps a derived product usable. `Actual Total Time x Actual Loops` overflows
 * to Infinity for absurd inputs, and one non-finite figure would propagate
 * into every percentage in the UI.
 */
function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0
}

function num(raw: Record<string, unknown>, key: string): number | null {
  const value = raw[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function str(raw: Record<string, unknown>, key: string): string | null {
  const value = raw[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

function readBuffers(raw: Record<string, unknown>): Buffers {
  return {
    sharedHit: num(raw, 'Shared Hit Blocks') ?? 0,
    sharedRead: num(raw, 'Shared Read Blocks') ?? 0,
    sharedDirtied: num(raw, 'Shared Dirtied Blocks') ?? 0,
    sharedWritten: num(raw, 'Shared Written Blocks') ?? 0,
    localHit: num(raw, 'Local Hit Blocks') ?? 0,
    localRead: num(raw, 'Local Read Blocks') ?? 0,
    localDirtied: num(raw, 'Local Dirtied Blocks') ?? 0,
    localWritten: num(raw, 'Local Written Blocks') ?? 0,
    tempRead: num(raw, 'Temp Read Blocks') ?? 0,
    tempWritten: num(raw, 'Temp Written Blocks') ?? 0,
  }
}

const BUFFER_KEYS = [
  'Shared Hit Blocks',
  'Shared Read Blocks',
  'Local Hit Blocks',
  'Local Read Blocks',
  'Temp Read Blocks',
  'Temp Written Blocks',
] as const

/* -------------------------------------------------------------------------- */
/* labels                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Reproduces the node name PostgreSQL prints in text-format EXPLAIN, which
 * folds several JSON fields into the name: `Aggregate` with
 * `"Strategy": "Hashed"` is printed as `HashAggregate`, and parallel plans
 * get a `Partial` / `Finalize` prefix.
 */
export function describeNodeType(raw: RawPlanNode): string {
  const type = raw['Node Type']
  let name = type

  if (type === 'Aggregate') {
    const strategy = str(raw, 'Strategy')
    if (strategy === 'Hashed') name = 'HashAggregate'
    else if (strategy === 'Sorted') name = 'GroupAggregate'
    else if (strategy === 'Mixed') name = 'MixedAggregate'
  } else if (type === 'SetOp' && str(raw, 'Strategy') === 'Hashed') {
    name = 'HashSetOp'
  }

  const partialMode = str(raw, 'Partial Mode')
  if (partialMode && partialMode !== 'Simple') name = partialMode + ' ' + name

  const joinType = str(raw, 'Join Type')
  if (joinType && joinType !== 'Inner' && /Join|Nested Loop/.test(type)) {
    name = type === 'Nested Loop' ? name + ' ' + joinType + ' Join' : name + ' (' + joinType + ')'
  }

  if (raw['Parallel Aware'] === true) name = 'Parallel ' + name
  return name
}

/** `Index Scan using orders_pkey on orders o` - the one-line identity of a node. */
export function describeNode(raw: RawPlanNode): string {
  const parts = [describeNodeType(raw)]
  const index = str(raw, 'Index Name')
  const relation = str(raw, 'Relation Name')
  const alias = str(raw, 'Alias')
  const cte = str(raw, 'CTE Name')
  const fn = str(raw, 'Function Name')
  const schema = str(raw, 'Schema')

  if (index) parts.push('using ' + index)

  const target = relation ?? cte ?? fn
  if (target) {
    parts.push('on ' + (schema && relation ? schema + '.' + relation : target))
    if (alias && alias !== target) parts.push(alias)
  } else if (alias) {
    parts.push('on ' + alias)
  }

  return parts.join(' ')
}

/* -------------------------------------------------------------------------- */
/* InitPlan attribution                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Every textual field of a node that could reference an InitPlan's output
 * parameter. `Plans` is skipped so the search stays node-local, and
 * `Subplan Name` is skipped so a sub-plan never matches its own name.
 */
function expressionText(raw: RawPlanNode): string {
  const chunks: string[] = []
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'Plans' || key === 'Subplan Name') continue
    if (typeof value === 'string') chunks.push(value)
    else if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string') chunks.push(item)
    }
  }
  return chunks.join(' ')
}

/**
 * Tokens that appear in a plan expression when it reads this InitPlan's
 * result. PostgreSQL 17+ renders `(InitPlan 1).col1`; earlier versions render
 * the output parameter and name it in the sub-plan itself, as
 * `InitPlan 1 (returns $0)`.
 */
function initPlanTokens(subplanName: string): string[] {
  const tokens: string[] = []
  const bare = /^([A-Za-z]+ \d+)/.exec(subplanName)?.[1]
  if (bare) tokens.push('(' + bare + ')')
  for (const match of subplanName.matchAll(/\$\d+/g)) tokens.push(match[0])
  return tokens
}

/* -------------------------------------------------------------------------- */
/* tree construction                                                           */
/* -------------------------------------------------------------------------- */

function createNode(
  raw: RawPlanNode,
  id: string,
  parentId: string | null,
  depth: number,
): PlanNode {
  const loopsRaw = num(raw, 'Actual Loops')
  // A loop count is a non-negative integer. A corrupt one would otherwise flip
  // every derived figure below it negative.
  const loops = loopsRaw === null ? 1 : Math.max(loopsRaw, 0)
  const neverExecuted = raw['Never Executed'] === true || (loopsRaw !== null && loopsRaw <= 0)
  const actualTotalTimeMs = num(raw, 'Actual Total Time')
  const actualRowsPerLoop = num(raw, 'Actual Rows')
  const planRows = num(raw, 'Plan Rows')

  const inclusiveMs =
    actualTotalTimeMs === null ? 0 : finiteOrZero(Math.max(actualTotalTimeMs, 0) * loops)
  const actualRowsTotal =
    actualRowsPerLoop === null ? null : finiteOrZero(Math.max(actualRowsPerLoop, 0) * loops)

  let estimateRatio: number | null = null
  let estimateError: number | null = null
  let estimateDirection: PlanNode['estimateDirection'] = null
  if (planRows !== null && actualRowsPerLoop !== null && !neverExecuted) {
    // PostgreSQL never estimates fewer than one row, and a zero actual would
    // make the ratio infinite, so both sides are floored at one row.
    const estimated = Math.max(planRows, 1)
    const actual = Math.max(actualRowsPerLoop, 1)
    estimateRatio = actual / estimated
    estimateError = Math.max(estimateRatio, 1 / estimateRatio)
    estimateDirection =
      estimateRatio > 1.000001 ? 'under' : estimateRatio < 0.999999 ? 'over' : 'exact'
  }

  const subplanName = str(raw, 'Subplan Name')
  const parentRelationship = str(raw, 'Parent Relationship')

  return {
    id,
    parentId,
    depth,
    children: [],
    raw,
    nodeType: describeNodeType(raw),
    label: describeNode(raw),
    relationName: str(raw, 'Relation Name'),
    indexName: str(raw, 'Index Name'),
    alias: str(raw, 'Alias'),
    cteName: str(raw, 'CTE Name'),
    subplanName,
    parentRelationship,
    isCteInitPlan: parentRelationship === 'InitPlan' && /^CTE /.test(subplanName ?? ''),

    loops,
    neverExecuted,
    actualTotalTimeMs,
    actualStartupTimeMs: num(raw, 'Actual Startup Time'),
    inclusiveMs,
    exclusiveMs: inclusiveMs,
    exclusiveShare: 0,
    exclusiveClamped: false,
    initPlanCharges: [],

    planRows,
    actualRowsPerLoop,
    actualRowsTotal,
    rowsRemovedByFilter: num(raw, 'Rows Removed by Filter'),
    rowsRemovedByIndexRecheck: num(raw, 'Rows Removed by Index Recheck'),
    rowsRemovedByJoinFilter: num(raw, 'Rows Removed by Join Filter'),
    estimateRatio,
    estimateError,
    estimateDirection,

    buffers: readBuffers(raw),
    planWidth: num(raw, 'Plan Width'),
    startupCost: num(raw, 'Startup Cost'),
    totalCost: num(raw, 'Total Cost'),

    sortMethod: str(raw, 'Sort Method'),
    sortSpaceType: str(raw, 'Sort Space Type'),
    sortSpaceUsedKb: num(raw, 'Sort Space Used'),
    hashBatches: num(raw, 'Hash Batches'),
    originalHashBatches: num(raw, 'Original Hash Batches'),
    peakMemoryKb: num(raw, 'Peak Memory Usage'),
    diskUsageKb: num(raw, 'Disk Usage'),
    heapFetches: num(raw, 'Heap Fetches'),
    workersPlanned: num(raw, 'Workers Planned'),
    workersLaunched: num(raw, 'Workers Launched'),
  }
}

/**
 * Builds the node tree iteratively. A recursive walk is more readable, but
 * plans generated by ORMs can nest hundreds of levels deep and blowing the
 * JavaScript stack on someone's real plan is not an acceptable failure mode.
 */
function buildTree(rootRaw: RawPlanNode): PlanNode {
  const root = createNode(rootRaw, '0', null, 0)
  const stack: PlanNode[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    const rawChildren = node.raw.Plans
    if (rawChildren !== undefined && !Array.isArray(rawChildren)) {
      throw new PlanStructureError(
        '"Plans" on the ' +
          node.label +
          ' node is ' +
          describeJsonType(rawChildren) +
          ', not an array of child nodes.',
      )
    }
    const children = rawChildren ?? []
    node.children = children.map((childRaw, index) => {
      if (!isRawPlanNode(childRaw)) {
        throw new PlanStructureError(
          'Child ' +
            (index + 1) +
            ' of the ' +
            node.label +
            ' node is ' +
            describeJsonType(childRaw) +
            ', not a plan node with a "Node Type".',
        )
      }
      return createNode(childRaw, node.id + '.' + index, node.id, node.depth + 1)
    })
    for (const child of node.children) stack.push(child)
  }
  return root
}

function isRawPlanNode(value: unknown): value is RawPlanNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>)['Node Type'] === 'string'
  )
}

/** Names a JSON value the way an error message should refer to it. */
function describeJsonType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  if (typeof value === 'object') return 'an object with no "Node Type"'
  if (typeof value === 'string') return 'the string ' + JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') {
    return 'the ' + typeof value + ' ' + value
  }
  return 'a value of type ' + typeof value
}

/** Depth-first, parents before children, siblings left to right. */
export function flattenPlan(root: PlanNode): PlanNode[] {
  const out: PlanNode[] = []
  const stack: PlanNode[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    out.push(node)
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i]!)
  }
  return out
}

/* -------------------------------------------------------------------------- */
/* exclusive time                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Computes self time for every node.
 *
 * Three things make this harder than `total - sum(children)`:
 *
 * 1. `Actual Total Time` is reported **per loop**. A node with
 *    `"Actual Total Time": 0.022, "Actual Loops": 1096` burned 24ms, not
 *    0.022ms. Both the node and its children must be scaled before
 *    subtracting, or every inner side of a nested loop looks free.
 *
 * 2. An `InitPlan` child is *listed* under the node that owns the sub-query,
 *    but it is *executed* by whichever node first reads its output parameter,
 *    usually a descendant. Subtracting it where it is listed double-counts,
 *    because that descendant's own total already contains it - which shows up
 *    as a wildly negative parent. So InitPlans are charged to the node that
 *    references them. The same holds for a `CTE` InitPlan, whose cost lands
 *    inside the first `CTE Scan`. (`SubPlan` children *are* attached to the
 *    node that evaluates them, so they are subtracted normally.)
 *
 * 3. Under `Gather`, a child's `Actual Loops` counts participating processes,
 *    so the children's summed CPU time can legitimately exceed the parent's
 *    wall time. Those nodes are clamped to zero and flagged rather than shown
 *    as negative.
 */
export function computeExclusiveTimes(root: PlanNode): void {
  const nodes = flattenPlan(root)

  // Pass 1: subtract every child except InitPlans.
  for (const node of nodes) {
    let childTime = 0
    for (const child of node.children) {
      if (child.parentRelationship === 'InitPlan') continue
      childTime += child.inclusiveMs
    }
    node.exclusiveMs = node.inclusiveMs - childTime
  }

  // Pass 2: charge each InitPlan to the node that actually ran it.
  for (const node of nodes) {
    for (const child of node.children) {
      if (child.parentRelationship !== 'InitPlan' || child.inclusiveMs === 0) continue
      const consumer = findInitPlanConsumer(node, child) ?? node
      consumer.exclusiveMs -= child.inclusiveMs
      consumer.initPlanCharges.push({
        nodeId: child.id,
        label: child.subplanName ?? child.label,
        ms: child.inclusiveMs,
      })
    }
  }

  // Pass 3: clamp, keeping a flag for anything beyond floating-point noise.
  for (const node of nodes) {
    if (node.exclusiveMs < 0) {
      node.exclusiveClamped = node.exclusiveMs < -0.0005
      node.exclusiveMs = 0
    }
  }
}

/**
 * Finds the node that consumes `initPlan`'s output, searching `owner`'s
 * subtree but never the InitPlan's own subtree.
 *
 * A CTE is matched structurally (a `CTE Scan` over the same name); a scalar
 * InitPlan is matched by the parameter token that appears in the consumer's
 * expressions.
 *
 * Several nodes can reference the same output - a CTE read twice has two
 * `CTE Scan`s - but the sub-query is evaluated exactly *once*, by whichever
 * of them the executor pulled first. That node's own `Actual Total Time`
 * therefore contains the whole build, and the others only replay the
 * materialised result. So a candidate is only a plausible consumer when its
 * subtree time is at least as large as the InitPlan it would be charged for:
 * a `CTE Scan` that ran for 0.1ms cannot have built a 35ms CTE. Candidates
 * that can afford the charge are preferred, and the deepest of those wins,
 * because in a demand-driven executor the deepest consumer is pulled first.
 *
 * When nothing can afford it - a plan without ANALYZE has no timings at all -
 * the deepest match is still returned, and the caller's clamp keeps the
 * arithmetic from going negative.
 */
function findInitPlanConsumer(owner: PlanNode, initPlan: PlanNode): PlanNode | null {
  const cteMatch = /^CTE (.+)$/.exec(initPlan.subplanName ?? '')
  const cteName = cteMatch?.[1] ?? null
  const tokens = cteName === null ? initPlanTokens(initPlan.subplanName ?? '') : []
  if (cteName === null && tokens.length === 0) return null

  // Floating-point slack: the two figures come from the same clock and a
  // consumer that paid for the build can still print a hair less than it.
  const affordable = initPlan.inclusiveMs - 1e-9

  let best: PlanNode | null = null
  let bestAffords = false
  const stack: PlanNode[] = [owner]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node === initPlan) continue
    const matches =
      cteName !== null
        ? /CTE Scan|WorkTable Scan/.test(node.nodeType) && node.cteName === cteName
        : tokens.some((token) => expressionText(node.raw).includes(token))
    if (matches) {
      const affords = node.inclusiveMs >= affordable
      if (best === null || (affords && !bestAffords) || (affords === bestAffords && node.depth > best.depth)) {
        best = node
        bestAffords = affords
      }
    }
    for (const child of node.children) stack.push(child)
  }
  return best
}

/* -------------------------------------------------------------------------- */
/* public entry point                                                          */
/* -------------------------------------------------------------------------- */

function readTriggers(result: RawExplainResult): Trigger[] {
  if (!Array.isArray(result.Triggers)) return []
  return result.Triggers.flatMap((trigger) => {
    const name = str(trigger, 'Trigger Name')
    if (!name) return []
    return [
      {
        name,
        relation: str(trigger, 'Relation'),
        timeMs: num(trigger, 'Time') ?? 0,
        calls: num(trigger, 'Calls') ?? 0,
      },
    ]
  })
}

function readSettings(result: RawExplainResult): Record<string, string> | null {
  const settings = result.Settings
  if (!settings || typeof settings !== 'object') return null
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(settings)) out[key] = String(value)
  return Object.keys(out).length > 0 ? out : null
}

export function buildPlan(result: RawExplainResult): ParsedPlan {
  const root = buildTree(result.Plan)
  const nodes = flattenPlan(root)
  const byId = new Map(nodes.map((node) => [node.id, node]))

  const executionTimeMs = num(result, 'Execution Time')
  const planningTimeMs = num(result, 'Planning Time')
  const hasTimings = root.actualTotalTimeMs !== null

  computeExclusiveTimes(root)

  // `Execution Time` also covers executor startup and shutdown, so it is the
  // honest denominator when present; otherwise the root node's own wall time
  // is the best available total.
  const totalTimeMs =
    executionTimeMs !== null && executionTimeMs > 0 ? executionTimeMs : root.inclusiveMs
  const denominator = totalTimeMs > 0 ? totalTimeMs : 1
  for (const node of nodes) node.exclusiveShare = node.exclusiveMs / denominator

  let slowest: PlanNode | null = null
  let worstEstimate: PlanNode | null = null
  let maxDepth = 0
  for (const node of nodes) {
    if (node.depth > maxDepth) maxDepth = node.depth
    if (hasTimings && (slowest === null || node.exclusiveMs > slowest.exclusiveMs)) slowest = node
    if (
      node.estimateError !== null &&
      (worstEstimate === null || node.estimateError > worstEstimate.estimateError!)
    ) {
      worstEstimate = node
    }
  }

  const triggers = readTriggers(result)

  const summary: PlanSummary = {
    executionTimeMs,
    planningTimeMs,
    totalTimeMs,
    nodeCount: nodes.length,
    maxDepth,
    slowestNodeId: slowest?.id ?? null,
    worstEstimateNodeId: worstEstimate?.id ?? null,
    triggerTimeMs: triggers.reduce((sum, trigger) => sum + trigger.timeMs, 0),
  }

  return {
    root,
    nodes,
    byId,
    summary,
    triggers,
    queryText: str(result, 'Query Text'),
    settings: readSettings(result),
    jit: result.JIT ?? null,
    hasTimings,
    hasBuffers: nodes.some((node) => BUFFER_KEYS.some((key) => node.raw[key] !== undefined)),
  }
}

export { EMPTY_BUFFERS }
