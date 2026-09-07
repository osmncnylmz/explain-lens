import { describe, expect, it } from 'vitest'
import {
  formatBlocks,
  formatBytes,
  formatDuration,
  formatKb,
  formatPercent,
  formatRatio,
  formatRows,
  formatRowsCompact,
  pluralize,
} from './format'

describe('formatDuration', () => {
  it.each([
    [null, '-'],
    [0, '0 ms'],
    [0.004, '<0.01 ms'],
    [0.265, '0.27 ms'],
    [86.03, '86.03 ms'],
    [716.907, '716.9 ms'],
    [1234, '1.23 s'],
    [125_000, '2 min 5.0 s'],
  ])('formats %s', (input, expected) => {
    expect(formatDuration(input)).toBe(expected)
  })
})

describe('row counts', () => {
  it('uses thousands separators', () => {
    expect(formatRows(542_970)).toBe('542,970')
    expect(formatRows(null)).toBe('-')
  })

  it('compacts large counts', () => {
    expect(formatRowsCompact(240)).toBe('240')
    expect(formatRowsCompact(7311)).toBe('7.3k')
    expect(formatRowsCompact(192_689)).toBe('193k')
    expect(formatRowsCompact(1_400_000)).toBe('1.4M')
    expect(formatRowsCompact(2_600_000_000)).toBe('2.6B')
  })
})

describe('ratios and percentages', () => {
  it.each([
    [1.4, '1.4x'],
    [11.8, '12x'],
    [118.2, '118x'],
    [45_000, '>45,000x'],
    // The bound has to stay a bound: 10,500x is over 10,000x, not over 11,000x.
    [10_500, '>10,000x'],
    [null, '-'],
    [Number.POSITIVE_INFINITY, '-'],
  ])('formats %s as %s', (input, expected) => {
    expect(formatRatio(input)).toBe(expected)
  })

  it('never rounds a non-zero share down to 0%', () => {
    expect(formatPercent(0.0004)).toBe('<1%')
    expect(formatPercent(0.0004, 1)).toBe('<0.1%')
    expect(formatPercent(0.0026)).toBe('<1%')
    expect(formatPercent(0)).toBe('0%')
    expect(formatPercent(0.553)).toBe('55%')
    expect(formatPercent(0.553, 1)).toBe('55.3%')
  })
})

describe('sizes', () => {
  it('keeps one decimal where it carries meaning', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatKb(15_992)).toBe('15.6 MB')
    expect(formatKb(64)).toBe('64.0 kB')
  })

  it('spells out what a block count is worth', () => {
    expect(formatBlocks(187)).toBe('187 (1.5 MB)')
    expect(formatBlocks(0)).toBe('0')
  })
})

describe('pluralize', () => {
  it('picks the right form', () => {
    expect(pluralize(1, 'worker')).toBe('worker')
    expect(pluralize(3, 'worker')).toBe('workers')
    expect(pluralize(1, 'was', 'were')).toBe('was')
  })
})
