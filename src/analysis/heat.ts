export type ThemeMode = 'light' | 'dark'

/**
 * The heat ramps.
 *
 * Hue on its own is worthless to a red-green dichromat, so lightness carries
 * the same ordering the hue does: neutral through amber to rust in the light
 * theme, near-background up to bright gold in the dark one. Nothing crosses a
 * red-to-green axis. Nudging a stop because it looks better will trip the
 * monotonic-luminance check in heat.test.ts, which is what that check is for.
 */
const RAMPS: Record<ThemeMode, readonly string[]> = {
  light: ['#e2e8f0', '#efd9a8', '#e8b464', '#d98432', '#b3521c', '#7c2d12'],
  dark: ['#2b333f', '#48432f', '#7a5b2a', '#b8802f', '#e0a83f', '#f5cd6a'],
}

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

function toHex(channel: number): string {
  return Math.round(Math.min(255, Math.max(0, channel)))
    .toString(16)
    .padStart(2, '0')
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value < 0 ? 0 : value > 1 ? 1 : value
}

/**
 * Where the scale tops out. A node owning half the runtime is already as hot
 * as the palette goes; past that the exact number stops changing what you
 * would do about it.
 */
export const HEAT_SATURATION_SHARE = 0.5

export function heatFromShare(share: number): number {
  return clamp01(share / HEAT_SATURATION_SHARE)
}

/** Samples the ramp for `mode` at `t` in 0..1, interpolating in sRGB. */
export function heatColor(t: number, mode: ThemeMode): string {
  const ramp = RAMPS[mode]
  const position = clamp01(t) * (ramp.length - 1)
  const index = Math.min(Math.floor(position), ramp.length - 2)
  const fraction = position - index
  const from = hexToRgb(ramp[index]!)
  const to = hexToRgb(ramp[index + 1]!)
  return (
    '#' +
    toHex(from[0] + (to[0] - from[0]) * fraction) +
    toHex(from[1] + (to[1] - from[1]) * fraction) +
    toHex(from[2] + (to[2] - from[2]) * fraction)
  )
}

/** Ramp stops for the legend, so it always matches the ramp itself. */
export function heatLegendStops(mode: ThemeMode): readonly string[] {
  return RAMPS[mode]
}
