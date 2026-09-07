import type { ParsedPlan, PlanNode } from '../../types/plan'

/** Predicate-ish fields, in the order they are most likely to explain a node. */
const PREDICATE_KEYS = [
  'Filter',
  'Index Cond',
  'Recheck Cond',
  'Join Filter',
  'Hash Cond',
  'Merge Cond',
  'TID Cond',
  'One-Time Filter',
] as const

export interface Predicate {
  key: string
  text: string
}

export function predicatesOf(node: PlanNode): Predicate[] {
  const out: Predicate[] = []
  for (const key of PREDICATE_KEYS) {
    const value = node.raw[key]
    if (typeof value === 'string' && value.length > 0) out.push({ key, text: value })
  }
  return out
}

export function filterText(node: PlanNode): string | null {
  const value = node.raw['Filter']
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The inner (right-hand) input of a join node. */
export function innerChild(node: PlanNode): PlanNode | null {
  const tagged = node.children.find((child) => child.parentRelationship === 'Inner')
  if (tagged) return tagged
  const positional = node.children.filter(
    (child) => child.parentRelationship !== 'InitPlan' && child.parentRelationship !== 'SubPlan',
  )
  return positional[1] ?? null
}

/**
 * Nodes that only wrap their input. Following them finds the scan that a
 * nested loop is really re-executing.
 */
const PASS_THROUGH = /^(Materialize|Memoize|Result|Sort|Incremental Sort|Subquery Scan|Limit)$/

export function effectiveScan(node: PlanNode): PlanNode {
  let current = node
  const seen = new Set<string>()
  while (PASS_THROUGH.test(current.raw['Node Type']) && !seen.has(current.id)) {
    seen.add(current.id)
    const next = current.children.find(
      (child) => child.parentRelationship !== 'InitPlan' && child.parentRelationship !== 'SubPlan',
    )
    if (!next) break
    current = next
  }
  return current
}

const INDEX_BACKED =
  /^(Index Scan|Index Only Scan|Bitmap Heap Scan|Bitmap Index Scan|Tid Scan|Function Scan|Values Scan|Result|CTE Scan|WorkTable Scan)$/

export function isIndexBacked(node: PlanNode): boolean {
  return INDEX_BACKED.test(node.raw['Node Type'])
}

export function subtreeSome(node: PlanNode, predicate: (candidate: PlanNode) => boolean): boolean {
  const stack = [node]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (predicate(current)) return true
    for (const child of current.children) stack.push(child)
  }
  return false
}

/** Names the relation a node touches, for use inside a sentence. */
export function targetName(node: PlanNode): string {
  return node.relationName ?? node.cteName ?? node.alias ?? node.nodeType
}

/**
 * Words that are followed by a parenthesis in a plan expression without being
 * a function call over a column: SQL keywords and the type names that take a
 * length modifier.
 */
const NOT_A_FUNCTION = new Set([
  'any',
  'all',
  'in',
  'not',
  'and',
  'or',
  'case',
  'when',
  'then',
  'else',
  'exists',
  'array',
  'row',
  'values',
  'numeric',
  'decimal',
  'char',
  'character',
  'varying',
  'varchar',
  'bit',
  'time',
  'timestamp',
  'timestamptz',
  'interval',
])

/** `lower(status)` and friends: an expression the planner has no statistics for. */
export function hasExpressionPredicate(text: string): boolean {
  for (const match of text.matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/gi)) {
    if (!NOT_A_FUNCTION.has(match[1]!.toLowerCase())) return true
  }
  return false
}

/** Counts distinct columns compared for equality - correlation candidates. */
export function equalityColumns(text: string): string[] {
  const columns = new Set<string>()
  for (const match of text.matchAll(/\(?\b([a-z_][a-z0-9_]*)\s*=\s*'/gi)) columns.add(match[1]!)
  return [...columns]
}

/** Walks from a node's parent up to the root. */
export function ancestors(node: PlanNode, plan: ParsedPlan): PlanNode[] {
  const out: PlanNode[] = []
  let current = node.parentId === null ? null : (plan.byId.get(node.parentId) ?? null)
  while (current !== null) {
    out.push(current)
    current = current.parentId === null ? null : (plan.byId.get(current.parentId) ?? null)
  }
  return out
}

/**
 * True when an ancestor stops pulling rows before the input is exhausted.
 *
 * Under a LIMIT - or a semi/anti join, which stops at the first match - a node
 * legitimately produces fewer rows than the planner estimated for the whole
 * scan. Reporting that as a bad estimate is the classic false positive, since
 * the estimate was for the complete result and the node was simply cut short.
 */
export function stopsEarly(node: PlanNode, plan: ParsedPlan): boolean {
  return ancestors(node, plan).some((ancestor) => {
    if (ancestor.raw['Node Type'] === 'Limit') return true
    const joinType = ancestor.raw['Join Type']
    return joinType === 'Semi' || joinType === 'Anti'
  })
}
