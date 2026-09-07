export type ThemeMode = 'light' | 'dark'

/**
 * The heat ramps.
 *
 * Both ramps vary **lightness monotonically** as well as hue, so the ordering
 * survives every kind of colour-vision deficiency and greyscale printing. They
 * deliberately avoid a red-to-green axis: the hue travels from neutral to
 * amber to rust (light theme) and from near-background to bright gold (dark
 * theme), which are the two directions that stay distinguishable for
 * deuteranopia and protanopia alike.
 *
 * Colour is never the only channel - every heat swatch in the UI is paired
 * with the percentage it encodes.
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
 * Maps a node's share of total execution time onto the 0..1 heat scale.
 *
 * The scale saturates at half the query: a node that owns 50% or more of the
 * runtime is as hot as the palette goes, because past that point the exact
 * number stops changing what you would do about it.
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
