/** Round axis steps that cover the values and zero, or only the values when `zero` is false. */
export function ticks(
  values: number[],
  zero: boolean,
  count = 5
): { min: number; max: number; ticks: number[] } {
  let min = Math.min(...values, ...(zero ? [0] : []))
  let max = Math.max(...values, ...(zero ? [0] : []))
  if (min === max) {
    const pad = Math.abs(min) / 2 || 1
    min -= zero && min >= 0 ? 0 : pad
    max += pad
  }
  const rough = (max - min) / (count - 1)
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5].find((n) => n * power >= rough) ?? 10) * power
  const first = Math.floor(min / step + 1e-9)
  const last = Math.ceil(max / step - 1e-9)
  const out = Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12))
  )
  return { min: out[0], max: out[out.length - 1], ticks: out }
}

export function amount(value: number, unit: string, compact = false): string {
  const size = Math.abs(value).toLocaleString("en-US", {
    maximumFractionDigits: compact ? 1 : 2,
    ...(compact && { notation: "compact" }),
  })
  const sign = value < 0 ? "-" : ""
  if (/^[$€£¥₹]$/.test(unit)) return `${sign}${unit}${size}`
  return `${sign}${size}${unit && unit !== "%" ? " " : ""}${unit}`
}

/** Shortens to about what fits. Measuring text exactly would need the page. */
export function cut(text: string, width: number): string {
  const most = Math.max(3, Math.floor(width / 6.4))
  return text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text
}

/** The largest parts first, and everything past the sixth color added up as one. */
export function shares(labels: string[], values: (number | null)[]) {
  const all = labels
    .map((label, i) => ({ label, value: values[i] ?? 0 }))
    .filter((p) => p.value > 0)
    .sort((a, b) => b.value - a.value)
  const shown = all.length > 6 ? all.slice(0, 5) : all
  const rest = all.slice(shown.length)
  if (rest.length)
    shown.push({
      label: `${rest.length} others`,
      value: rest.reduce((n, p) => n + p.value, 0),
    })
  const total = all.reduce((n, p) => n + p.value, 0)
  return shown.map((p) => ({ ...p, share: p.value / total }))
}
