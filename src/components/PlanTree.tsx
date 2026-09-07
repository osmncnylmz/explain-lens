import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { formatDuration, formatPercent, formatRatio, formatRows } from '../analysis/format'
import { heatColor, heatFromShare, type ThemeMode } from '../analysis/heat'
import type { Finding } from '../analysis/rules'
import type { ParsedPlan, PlanNode } from '../types/plan'
import { PlanNodeCard } from './PlanNodeCard'

/** Horizontal step per level, in pixels. Also the connector's width. */
const INDENT = 28
/** Where a connector meets its card, measured from the top of the row. */
const ELBOW_Y = 24
const RAIL_X = 13

function flowWidth(node: PlanNode, maxRows: number): number {
  const rows = node.actualRowsTotal ?? node.planRows ?? 0
  if (maxRows <= 0) return 1.25
  const scale = Math.log10(1 + Math.max(rows, 0)) / Math.log10(1 + maxRows)
  return 1.25 + 4.25 * Math.min(Math.max(scale, 0), 1)
}

/**
 * The elbow that joins a child to its parent. Its thickness encodes how many
 * rows flow up through that edge (log-scaled), so the wide edges show where
 * the volume is even before you read a single number. Heat is deliberately
 * kept off the connectors: thickness means rows, colour means time, and
 * neither borrows the other's channel.
 */
function Connector({ width, isLast }: { width: number; isLast: boolean }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="absolute w-px bg-connector"
        style={{ left: RAIL_X, top: 0, height: isLast ? ELBOW_Y : '100%' }}
      />
      <svg
        aria-hidden="true"
        className="absolute top-0 left-0 text-line-strong"
        width={INDENT}
        height={ELBOW_Y + 2}
      >
        <path
          d={`M ${RAIL_X} 0 V ${ELBOW_Y - 7} Q ${RAIL_X} ${ELBOW_Y} ${RAIL_X + 7} ${ELBOW_Y} H ${INDENT}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
        />
      </svg>
    </>
  )
}

/* -------------------------------------------------------------------------- */

function ariaLabelFor(node: PlanNode, findings: readonly Finding[], hasTimings: boolean): string {
  const parts = [node.label]
  if (hasTimings) {
    parts.push(
      formatDuration(node.exclusiveMs) + ' self time, ' + formatPercent(node.exclusiveShare) + ' of total',
    )
  }
  if (node.actualRowsPerLoop !== null) {
    parts.push(formatRows(node.actualRowsPerLoop) + ' rows')
  }
  if (node.loops > 1) parts.push(formatRows(node.loops) + ' loops')
  if (node.estimateError !== null && node.estimateError >= 2) {
    parts.push(
      'estimate ' +
        formatRatio(node.estimateError) +
        ' ' +
        (node.estimateDirection === 'under' ? 'too low' : 'too high'),
    )
  }
  if (findings.length > 0) {
    parts.push(findings.length + (findings.length === 1 ? ' finding' : ' findings'))
  }
  return parts.join(', ')
}

interface TreeItemProps {
  node: PlanNode
  index: number
  siblingCount: number
  isLast: boolean
  maxRows: number
  expanded: ReadonlySet<string>
  selectedId: string | null
  focusedId: string
  findingsByNode: ReadonlyMap<string, Finding[]>
  mode: ThemeMode
  plan: ParsedPlan
  registerRef: (id: string, element: HTMLLIElement | null) => void
  onSelect: (id: string) => void
  onToggle: (id: string) => void
}

function TreeItem(props: TreeItemProps) {
  const {
    node,
    index,
    siblingCount,
    isLast,
    maxRows,
    expanded,
    selectedId,
    focusedId,
    findingsByNode,
    mode,
    plan,
    registerRef,
    onSelect,
    onToggle,
  } = props

  const hasChildren = node.children.length > 0
  const isExpanded = expanded.has(node.id)
  const findings = findingsByNode.get(node.id) ?? []

  return (
    <li
      role="treeitem"
      ref={(element) => {
        registerRef(node.id, element)
      }}
      aria-level={node.depth + 1}
      aria-posinset={index + 1}
      aria-setsize={siblingCount}
      aria-selected={selectedId === node.id}
      {...(hasChildren ? { 'aria-expanded': isExpanded } : {})}
      aria-label={ariaLabelFor(node, findings, plan.hasTimings)}
      tabIndex={focusedId === node.id ? 0 : -1}
      onClick={(event) => {
        event.stopPropagation()
        onSelect(node.id)
      }}
      className="relative cursor-pointer"
      style={node.depth === 0 ? undefined : { paddingLeft: INDENT, paddingTop: 6 }}
    >
      {node.depth > 0 && <Connector width={flowWidth(node, maxRows)} isLast={isLast} />}

      <PlanNodeCard
        node={node}
        heat={heatColor(heatFromShare(node.exclusiveShare), mode)}
        selected={selectedId === node.id}
        expanded={isExpanded}
        hasChildren={hasChildren}
        findings={findings}
        showTimings={plan.hasTimings}
        showBuffers={plan.hasBuffers}
        onToggle={() => {
          onToggle(node.id)
        }}
      />

      {hasChildren && isExpanded && (
        <ul role="group" className="relative">
          {node.children.map((child, childIndex) => (
            <TreeItem
              key={child.id}
              {...props}
              node={child}
              index={childIndex}
              siblingCount={node.children.length}
              isLast={childIndex === node.children.length - 1}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

/* -------------------------------------------------------------------------- */

function ancestorIdsOf(plan: ParsedPlan, nodeId: string): string[] {
  const ids: string[] = []
  let parentId = plan.byId.get(nodeId)?.parentId ?? null
  while (parentId !== null) {
    ids.push(parentId)
    parentId = plan.byId.get(parentId)?.parentId ?? null
  }
  return ids
}

function collectIds(root: PlanNode): string[] {
  const ids: string[] = []
  const stack = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    ids.push(node.id)
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i]!)
  }
  return ids
}

export function PlanTree({
  plan,
  findingsByNode,
  selectedId,
  onSelect,
  mode,
}: {
  plan: ParsedPlan
  findingsByNode: ReadonlyMap<string, Finding[]>
  selectedId: string | null
  onSelect: (id: string) => void
  mode: ThemeMode
}) {
  const allIds = useMemo(() => collectIds(plan.root), [plan])
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(allIds))
  const [focusedId, setFocusedId] = useState<string>(plan.root.id)
  const [lastPlan, setLastPlan] = useState(plan)
  const [lastSelected, setLastSelected] = useState(selectedId)
  const refs = useRef(new Map<string, HTMLLIElement>())

  // Adjusting state during render is React's documented way to react to a
  // changed prop; an effect would commit an extra render first and make the
  // tree flash the previous plan's expansion state.
  if (plan !== lastPlan) {
    setLastPlan(plan)
    setLastSelected(selectedId)
    setExpanded(new Set(allIds))
    setFocusedId(plan.root.id)
  } else if (selectedId !== lastSelected) {
    // Selecting from the summary, the timing view or a finding has to reveal
    // the node, so open every ancestor on the way to it.
    setLastSelected(selectedId)
    if (selectedId !== null) {
      const ancestors = ancestorIdsOf(plan, selectedId)
      if (!ancestors.every((id) => expanded.has(id))) {
        const next = new Set(expanded)
        for (const id of ancestors) next.add(id)
        setExpanded(next)
      }
      setFocusedId(selectedId)
    }
  }

  const maxRows = useMemo(
    () => plan.nodes.reduce((max, node) => Math.max(max, node.actualRowsTotal ?? node.planRows ?? 0), 0),
    [plan],
  )

  /** Nodes reachable without opening anything, in the order they appear. */
  const visible = useMemo(() => {
    const out: PlanNode[] = []
    const walk = (node: PlanNode): void => {
      out.push(node)
      if (!expanded.has(node.id)) return
      for (const child of node.children) walk(child)
    }
    walk(plan.root)
    return out
  }, [plan.root, expanded])

  const registerRef = useCallback((id: string, element: HTMLLIElement | null) => {
    if (element) refs.current.set(id, element)
    else refs.current.delete(id)
  }, [])

  const focusNode = useCallback((id: string) => {
    setFocusedId(id)
    const element = refs.current.get(id)
    element?.focus()
    element?.scrollIntoView({ block: 'nearest' })
  }, [])

  const toggle = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // Bringing the selected node into view is a DOM side effect, so it stays in
  // an effect - it must run after the ancestors above have been expanded.
  useEffect(() => {
    if (selectedId === null) return
    const frame = requestAnimationFrame(() => {
      refs.current.get(selectedId)?.scrollIntoView({ block: 'nearest' })
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [selectedId])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLUListElement>): void => {
    const current = plan.byId.get(focusedId)
    if (!current) return
    const position = visible.findIndex((node) => node.id === focusedId)

    switch (event.key) {
      case 'ArrowDown': {
        event.preventDefault()
        const next = visible[position + 1]
        if (next) focusNode(next.id)
        break
      }
      case 'ArrowUp': {
        event.preventDefault()
        const previous = visible[position - 1]
        if (previous) focusNode(previous.id)
        break
      }
      case 'ArrowRight': {
        event.preventDefault()
        if (current.children.length === 0) break
        if (!expanded.has(current.id)) toggle(current.id)
        else focusNode(current.children[0]!.id)
        break
      }
      case 'ArrowLeft': {
        event.preventDefault()
        if (current.children.length > 0 && expanded.has(current.id)) toggle(current.id)
        else if (current.parentId !== null) focusNode(current.parentId)
        break
      }
      case 'Home': {
        event.preventDefault()
        focusNode(plan.root.id)
        break
      }
      case 'End': {
        event.preventDefault()
        const last = visible[visible.length - 1]
        if (last) focusNode(last.id)
        break
      }
      case 'Enter':
      case ' ': {
        event.preventDefault()
        onSelect(current.id)
        break
      }
      default:
        break
    }
  }

  const allExpanded = expanded.size >= allIds.length

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-2">
        <p className="text-xs text-ink-muted">
          Thicker connectors carry more rows. Arrow keys navigate; Enter opens a node.
        </p>
        <button
          type="button"
          onClick={() => {
            setExpanded(allExpanded ? new Set([plan.root.id]) : new Set(allIds))
          }}
          className="shrink-0 rounded-md border border-line px-2 py-1 text-2xs font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
        >
          {allExpanded ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      <div className="scroll-shell min-h-0 flex-1 overflow-auto p-3">
        <ul
          role="tree"
          aria-label="Query plan tree"
          className="inline-block min-w-full align-top"
          onKeyDown={onKeyDown}
        >
          <TreeItem
            node={plan.root}
            index={0}
            siblingCount={1}
            isLast
            maxRows={maxRows}
            expanded={expanded}
            selectedId={selectedId}
            focusedId={focusedId}
            findingsByNode={findingsByNode}
            mode={mode}
            plan={plan}
            registerRef={registerRef}
            onSelect={onSelect}
            onToggle={toggle}
          />
        </ul>
      </div>
    </div>
  )
}
