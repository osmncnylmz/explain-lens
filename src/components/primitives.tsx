import type { ReactNode } from 'react'
import type { Severity } from '../analysis/rules'
import { severityStyle } from './severity'

export function SeverityChip({ severity }: { severity: Severity }) {
  const style = severityStyle(severity)
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-[2px] text-2xs font-semibold tracking-wide uppercase ${style.text} ${style.soft} ${style.line}`}
    >
      <style.Icon width={11} height={11} strokeWidth={1.8} />
      {style.label}
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* small building blocks                                                       */
/* -------------------------------------------------------------------------- */

export function Chip({
  children,
  tone = 'neutral',
  title,
}: {
  children: ReactNode
  tone?: 'neutral' | 'critical' | 'warning' | 'info' | 'good'
  title?: string
}) {
  const tones: Record<string, string> = {
    neutral: 'border-line bg-surface-sunken text-ink-muted',
    critical: 'border-critical-line bg-critical-soft text-critical',
    warning: 'border-warning-line bg-warning-soft text-warning',
    info: 'border-info-line bg-info-soft text-info',
    good: 'border-good-line bg-good-soft text-good',
  }
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-[1px] text-2xs whitespace-nowrap tnum ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-2xs font-medium tracking-wide text-ink-subtle uppercase">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-ink tnum">{children}</dd>
    </div>
  )
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-2xs font-semibold tracking-[0.08em] text-ink-subtle uppercase">
        {children}
      </h3>
      {aside}
    </div>
  )
}

export function CodeBlock({ children, label }: { children: string; label?: string }) {
  return (
    <div className="overflow-hidden rounded-md border border-line bg-surface-sunken">
      {label !== undefined && (
        <div className="border-b border-line px-2.5 py-1 text-2xs font-medium tracking-wide text-ink-subtle uppercase">
          {label}
        </div>
      )}
      <pre className="scroll-shell overflow-x-auto px-2.5 py-2 font-mono text-xs leading-relaxed text-ink">
        {children}
      </pre>
    </div>
  )
}
