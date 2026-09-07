/*
 * Nulls and non-finite values become '-' in here rather than at the call site,
 * which is why nothing upstream guards before formatting. Precision narrows as
 * magnitude grows: two decimals matter at 0.04 ms and are noise at 40 s.
 */

const PAGE_BYTES = 8192

export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '-'
  if (ms === 0) return '0 ms'
  if (ms < 0.01) return '<0.01 ms'
  if (ms < 100) return ms.toFixed(2) + ' ms'
  if (ms < 1000) return ms.toFixed(1) + ' ms'
  if (ms < 60_000) return (ms / 1000).toFixed(2) + ' s'
  const minutes = Math.floor(ms / 60_000)
  return minutes + ' min ' + ((ms % 60_000) / 1000).toFixed(1) + ' s'
}

/** Exact count with thousands separators: `542,970`. */
export function formatRows(rows: number | null): string {
  if (rows === null || !Number.isFinite(rows)) return '-'
  const rounded = Math.abs(rows) < 10 && !Number.isInteger(rows) ? rows.toFixed(2) : Math.round(rows)
  return Number(rounded).toLocaleString('en-US')
}

/** Compact count for tight spaces: `543k`. */
export function formatRowsCompact(rows: number | null): string {
  if (rows === null || !Number.isFinite(rows)) return '-'
  const abs = Math.abs(rows)
  if (abs < 1000) return formatRows(rows)
  if (abs < 1_000_000) return (rows / 1000).toFixed(abs < 10_000 ? 1 : 0) + 'k'
  if (abs < 1_000_000_000) return (rows / 1_000_000).toFixed(abs < 10_000_000 ? 1 : 0) + 'M'
  return (rows / 1_000_000_000).toFixed(1) + 'B'
}

/** `122x` / `1.4x` / `>10,000x` */
export function formatRatio(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '-'
  // Past four digits the exact figure stops meaning anything, so it is shown
  // as a bound. Rounding down keeps the bound honest: `>11,000x` must never
  // stand for 10,500x.
  if (ratio >= 10_000) return '>' + Math.floor(ratio / 1000) + ',000x'
  if (ratio >= 100) return Math.round(ratio).toLocaleString('en-US') + 'x'
  if (ratio >= 10) return ratio.toFixed(0) + 'x'
  return ratio.toFixed(1) + 'x'
}

export function formatPercent(fraction: number | null, digits = 0): string {
  if (fraction === null || !Number.isFinite(fraction)) return '-'
  const percent = fraction * 100
  // Something that took real time should never be rendered as a flat "0%".
  if (percent > 0 && Number(percent.toFixed(digits)) === 0) {
    return '<' + (10 ** -digits).toFixed(digits) + '%'
  }
  return percent.toFixed(digits) + '%'
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '-'
  if (bytes < 1024) return bytes + ' B'
  const units = ['kB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  // One decimal up to three digits: "15.6 MB" is a useful number, "16 MB" is
  // not when the point is how far over work_mem the sort went.
  return (value < 100 ? value.toFixed(1) : Math.round(value).toString()) + ' ' + units[unit]
}

/** PostgreSQL reports sort and hash space in kilobytes. */
export function formatKb(kb: number | null): string {
  return kb === null ? '-' : formatBytes(kb * 1024)
}

/** `187 blocks (1.5 MB)`. A block count means nothing until you know the page size. */
export function formatBlocks(blocks: number | null): string {
  if (blocks === null || !Number.isFinite(blocks)) return '-'
  if (blocks === 0) return '0'
  return formatRows(blocks) + ' (' + formatBytes(blocks * PAGE_BYTES) + ')'
}

export function pluralize(count: number, singular: string, plural = singular + 's'): string {
  return count === 1 ? singular : plural
}
