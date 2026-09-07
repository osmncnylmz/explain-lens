import { describe, expect, it } from 'vitest'
import { clamp01, heatColor, heatFromShare, heatLegendStops, HEAT_SATURATION_SHARE } from './heat'

/** WCAG relative luminance, used here to check the ramps are readable. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

describe('heat scale', () => {
  it('saturates at half the query', () => {
    expect(heatFromShare(0)).toBe(0)
    expect(heatFromShare(HEAT_SATURATION_SHARE / 2)).toBeCloseTo(0.5, 6)
    expect(heatFromShare(HEAT_SATURATION_SHARE)).toBe(1)
    expect(heatFromShare(0.9)).toBe(1)
  })

  it('clamps nonsense input instead of producing nonsense colours', () => {
    expect(clamp01(Number.NaN)).toBe(0)
    expect(clamp01(-5)).toBe(0)
    expect(clamp01(5)).toBe(1)
    expect(heatColor(-1, 'light')).toMatch(/^#[0-9a-f]{6}$/)
    expect(heatColor(2, 'dark')).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('produces a valid colour anywhere on the ramp', () => {
    for (let step = 0; step <= 40; step += 1) {
      expect(heatColor(step / 40, 'light')).toMatch(/^#[0-9a-f]{6}$/)
      expect(heatColor(step / 40, 'dark')).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('varies lightness monotonically, so the ordering survives colour blindness', () => {
    // Light theme: quiet nodes are pale, hot nodes are dark.
    const light = Array.from({ length: 21 }, (_, step) => luminance(heatColor(step / 20, 'light')))
    for (let index = 1; index < light.length; index += 1) {
      expect(light[index]!).toBeLessThan(light[index - 1]!)
    }

    // Dark theme: the ramp climbs away from the background instead.
    const dark = Array.from({ length: 21 }, (_, step) => luminance(heatColor(step / 20, 'dark')))
    for (let index = 1; index < dark.length; index += 1) {
      expect(dark[index]!).toBeGreaterThan(dark[index - 1]!)
    }
  })

  it('keeps a wide luminance range so the ends are clearly different', () => {
    for (const mode of ['light', 'dark'] as const) {
      const ends = [luminance(heatColor(0, mode)), luminance(heatColor(1, mode))]
      expect(Math.abs(ends[0]! - ends[1]!)).toBeGreaterThan(0.3)
    }
  })

  it('exposes the same stops to the legend that the scale uses', () => {
    for (const mode of ['light', 'dark'] as const) {
      const stops = heatLegendStops(mode)
      expect(stops[0]).toBe(heatColor(0, mode))
      expect(stops[stops.length - 1]).toBe(heatColor(1, mode))
    }
  })
})
