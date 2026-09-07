import type { ThemePreference } from '../hooks/useTheme'
import type { SamplePlan } from '../samples'
import { LensMark } from './Icons'
import { SampleMenu } from './SampleMenu'
import { ThemeToggle } from './ThemeToggle'

export function AppHeader({
  hasPlan,
  activeSampleId,
  onSelectSample,
  onReset,
  preference,
  onThemeChange,
  busy,
}: {
  hasPlan: boolean
  activeSampleId: string | null
  onSelectSample: (sample: SamplePlan) => void
  onReset: () => void
  preference: ThemePreference
  onThemeChange: (preference: ThemePreference) => void
  busy: boolean
}) {
  return (
    <header className="sticky top-0 z-20 shrink-0 border-b border-line bg-surface/90 backdrop-blur">
      <div className="mx-auto flex w-full max-w-[112rem] items-center gap-3 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <LensMark />
          <div className="min-w-0">
            <p className="text-md leading-tight font-semibold tracking-tight text-ink">
              explain<span className="text-ink-subtle">-</span>lens
            </p>
            <p className="hidden text-2xs leading-tight text-ink-subtle sm:block">
              PostgreSQL query plans, read at a glance
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {hasPlan && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:border-line-strong"
            >
              New plan
            </button>
          )}
          <SampleMenu
            onSelect={onSelectSample}
            activeId={activeSampleId}
            variant={hasPlan ? 'button' : 'accent'}
          />
          <ThemeToggle preference={preference} onChange={onThemeChange} />
        </div>
      </div>
      {busy && (
        <div
          role="progressbar"
          aria-label="Analysing plan"
          className="h-0.5 w-full overflow-hidden bg-accent-soft"
        >
          <div className="progress-indeterminate h-full w-1/4 bg-accent" />
        </div>
      )}
    </header>
  )
}
