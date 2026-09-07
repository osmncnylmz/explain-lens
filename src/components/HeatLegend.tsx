import { HEAT_SATURATION_SHARE, heatLegendStops, type ThemeMode } from '../analysis/heat'
import { formatPercent } from '../analysis/format'

/**
 * The legend samples the same ramp the cards use, so the two can never drift
 * apart. The end label says what saturates the scale rather than "hot".
 */
export function HeatLegend({ mode }: { mode: ThemeMode }) {
  const stops = heatLegendStops(mode)
  return (
    <div className="flex items-center gap-2">
      <span className="text-2xs whitespace-nowrap text-ink-subtle">self time</span>
      <span
        aria-hidden="true"
        className="h-2 w-20 rounded-full"
        style={{ backgroundImage: `linear-gradient(to right, ${stops.join(', ')})` }}
      />
      <span className="text-2xs whitespace-nowrap text-ink-subtle tnum">
        0 to {formatPercent(HEAT_SATURATION_SHARE)}+
      </span>
    </div>
  )
}
