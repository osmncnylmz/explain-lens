import { useState } from 'react'
import { RULES, type Finding } from '../analysis/rules'
import type { ParsedPlan } from '../types/plan'
import { CheckIcon, ChevronDown, ChevronRight } from './Icons'
import { SeverityChip } from './primitives'
import { SEVERITY_STYLE } from './severity'

function FindingCard({
  finding,
  plan,
  selected,
  onSelect,
}: {
  finding: Finding
  plan: ParsedPlan
  selected: boolean
  onSelect: (nodeId: string) => void
}) {
  const node = finding.nodeId === null ? null : plan.byId.get(finding.nodeId)
  const style = SEVERITY_STYLE[finding.severity]

  return (
    <article
      className={
        'rounded-lg border bg-surface transition-colors ' +
        (selected ? 'border-accent ring-1 ring-accent' : 'border-line')
      }
    >
      <div className={'flex items-start gap-2 rounded-t-lg border-b px-3 py-2 ' + style.soft + ' ' + style.line}>
        <SeverityChip severity={finding.severity} />
        <h4 className="min-w-0 flex-1 text-sm leading-snug font-semibold text-ink">
          {finding.title}
        </h4>
      </div>

      <div className="space-y-2.5 px-3 py-2.5">
        <p className="text-sm leading-relaxed text-ink">{finding.observation}</p>
        <div>
          <p className="text-2xs font-semibold tracking-[0.08em] text-ink-subtle uppercase">
            Why it matters
          </p>
          <p className="mt-0.5 text-sm leading-relaxed text-ink-muted">{finding.impact}</p>
        </div>
        <div>
          <p className="text-2xs font-semibold tracking-[0.08em] text-ink-subtle uppercase">
            What to try
          </p>
          <p className="mt-0.5 text-sm leading-relaxed text-ink-muted">{finding.suggestion}</p>
        </div>
        {node && (
          <button
            type="button"
            onClick={() => {
              onSelect(node.id)
            }}
            className="text-xs font-medium text-accent underline-offset-2 hover:underline"
          >
            Show {node.label} in the tree
          </button>
        )}
      </div>
    </article>
  )
}

function RulesReference() {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border border-line bg-surface">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value)
        }}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-medium text-ink-muted hover:text-ink"
      >
        {open ? <ChevronDown width={13} height={13} /> : <ChevronRight width={13} height={13} />}
        What is checked ({RULES.length} rules)
      </button>
      {open && (
        <dl className="space-y-2.5 border-t border-line px-3 py-2.5">
          {RULES.map((rule) => (
            <div key={rule.id}>
              <dt className="text-sm font-medium text-ink">{rule.name}</dt>
              <dd className="mt-0.5 text-xs leading-relaxed text-ink-muted">{rule.description}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

export function DiagnosticsPanel({
  plan,
  findings,
  selectedNodeId,
  onSelectNode,
}: {
  plan: ParsedPlan
  findings: readonly Finding[]
  selectedNodeId: string | null
  onSelectNode: (nodeId: string) => void
}) {
  return (
    <div className="scroll-shell min-h-0 flex-1 space-y-2.5 overflow-auto p-3">
      {findings.length === 0 ? (
        <div className="rounded-lg border border-good-line bg-good-soft p-4">
          <div className="flex items-center gap-2">
            <CheckIcon className="text-good" width={16} height={16} />
            <h4 className="text-sm font-semibold text-ink">Nothing stands out</h4>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
            {plan.hasTimings
              ? 'None of the checks below fired on this plan. That does not make the query fast, only free of the patterns this tool knows how to name. The timing view still shows where the milliseconds went.'
              : 'This plan has no ANALYZE data, so the checks cannot run. Re-run with EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) to get timings and findings.'}
          </p>
        </div>
      ) : (
        findings.map((finding) => (
          <FindingCard
            key={finding.id}
            finding={finding}
            plan={plan}
            selected={finding.nodeId !== null && finding.nodeId === selectedNodeId}
            onSelect={onSelectNode}
          />
        ))
      )}
      <RulesReference />
    </div>
  )
}
