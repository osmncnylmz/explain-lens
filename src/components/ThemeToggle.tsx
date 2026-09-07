import type { ThemePreference } from '../hooks/useTheme'
import { MonitorIcon, MoonIcon, SunIcon } from './Icons'

const OPTIONS: { value: ThemePreference; label: string; Icon: typeof SunIcon }[] = [
  { value: 'light', label: 'Light', Icon: SunIcon },
  { value: 'system', label: 'System', Icon: MonitorIcon },
  { value: 'dark', label: 'Dark', Icon: MoonIcon },
]

export function ThemeToggle({
  preference,
  onChange,
}: {
  preference: ThemePreference
  onChange: (preference: ThemePreference) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Colour theme"
      className="flex items-center gap-0.5 rounded-lg border border-line bg-surface-sunken p-0.5"
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = preference === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label + ' theme'}
            title={label + ' theme'}
            onClick={() => {
              onChange(value)
            }}
            className={
              'flex h-7 w-7 items-center justify-center rounded-md transition-colors ' +
              (active
                ? 'bg-surface text-ink shadow-card'
                : 'text-ink-subtle hover:text-ink-muted')
            }
          >
            <Icon width={14} height={14} />
          </button>
        )
      })}
    </div>
  )
}
