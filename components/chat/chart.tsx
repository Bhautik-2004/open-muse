"use client"

import { ChartColumnIcon, TableIcon } from "lucide-react"
import { useCallback, useState } from "react"

import { Button } from "@/components/ui/button"
import { amount, cut, shares, ticks } from "@/lib/chart"
import type { ChartPart } from "@/lib/types"
import { cn } from "@/lib/utils"

const color = (i: number) => `var(--chart-${(i % 6) + 1})`
const INK = "fill-muted-foreground text-[11px] tabular-nums"

/** Where the pointer or the arrow keys are, and where to put the values. */
type Spot = { index: number; x: number; y: number }

type View = {
  chart: ChartPart
  width: number
  active: number | null
  onSpot: (spot: Spot | null) => void
}

/** Numbers a bot gave, drawn here. Every value is also in the table. */
export function Chart({ chart }: { chart: ChartPart }) {
  const [table, setTable] = useState(false)
  const [width, setWidth] = useState(0)
  const [spot, setSpot] = useState<Spot | null>(null)
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width))
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const { kind, labels, series, unit } = chart
  const count =
    kind === "pie" ? shares(labels, series[0].values).length : labels.length
  const view = { chart, width, active: spot?.index ?? null, onSpot: setSpot }

  function onKeyDown(event: React.KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
      event.key
    ]
    if (event.key === "Escape") setSpot(null)
    if (!step) return
    event.preventDefault()
    const from = spot ? spot.index : step > 0 ? -1 : count
    setSpot({
      index: Math.min(count - 1, Math.max(0, from + step)),
      x: width / 2,
      y: 24,
    })
  }

  return (
    <figure className="w-full rounded-3xl bg-card p-4 text-sm sm:max-w-130">
      <figcaption className="mb-3 flex items-start gap-2">
        <span className="min-w-0 flex-1 font-medium wrap-anywhere">
          {chart.title}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0 text-muted-foreground"
          aria-label={table ? "Show as chart" : "Show as table"}
          title={table ? "Show as chart" : "Show as table"}
          onClick={() => setTable(!table)}
        >
          {table ? <ChartColumnIcon /> : <TableIcon />}
        </Button>
      </figcaption>
      {table ? (
        <Table chart={chart} />
      ) : (
        <>
          <div
            ref={measure}
            tabIndex={0}
            role="group"
            aria-label={`${chart.title}. Chart with ${count} ${count === 1 ? "value" : "values"}. Use the arrow keys to read them.`}
            className="relative min-h-px rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
            onKeyDown={onKeyDown}
            onPointerLeave={() => setSpot(null)}
            onBlur={() => setSpot(null)}
          >
            {width > 0 &&
              (kind === "pie" ? (
                <Pie {...view} />
              ) : kind === "line" ? (
                <Lines {...view} />
              ) : (
                <Bars {...view} />
              ))}
            <div aria-live="polite">
              {spot && kind !== "pie" && (
                <Tooltip chart={chart} spot={spot} width={width} />
              )}
            </div>
          </div>
          {series.length > 1 && (
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {series.map((s, i) => (
                <li key={i} className="flex min-w-0 items-center gap-1.5">
                  <Key index={i} line={kind === "line"} />
                  <span className="truncate">{s.name}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {!table && kind !== "pie" && unit && !/^[$€£¥₹%]$/.test(unit) && (
        <p className="mt-2 text-xs text-muted-foreground">In {unit}</p>
      )}
    </figure>
  )
}

function Key({ index, line }: { index: number; line?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("shrink-0", line ? "h-0.5 w-3" : "size-2.5 rounded-[3px]")}
      style={{ background: color(index) }}
    />
  )
}

function Tooltip(props: { chart: ChartPart; spot: Spot; width: number }) {
  const { chart, spot, width } = props
  const right = spot.x > width / 2
  return (
    <div
      className="pointer-events-none absolute z-10 max-w-[70%] rounded-xl border bg-popover px-2.5 py-1.5 text-xs shadow-md"
      style={{
        top: Math.max(0, spot.y - 20),
        ...(right ? { right: width - spot.x + 12 } : { left: spot.x + 12 }),
      }}
    >
      <p className="wrap-anywhere text-muted-foreground">
        {chart.labels[spot.index]}
      </p>
      {chart.series.map((s, i) => {
        const value = s.values[spot.index]
        return (
          <p key={i} className="mt-0.5 flex items-center gap-1.5">
            <Key index={i} line />
            <span className="font-medium tabular-nums">
              {value === null ? "No value" : amount(value, chart.unit)}
            </span>
            {chart.series.length > 1 && (
              <span className="truncate text-muted-foreground">{s.name}</span>
            )}
          </p>
        )
      })}
    </div>
  )
}

const numbers = (chart: ChartPart) =>
  chart.series.flatMap((s) => s.values).filter((v) => v !== null)

function axis(chart: ChartPart, zero: boolean, count?: number) {
  const scale = ticks(numbers(chart), zero, count)
  const big = Math.max(Math.abs(scale.min), Math.abs(scale.max)) >= 10_000
  // A unit as a word would repeat on every line, so it stands below the chart.
  const unit = /^[$€£¥₹%]$/.test(chart.unit) ? chart.unit : ""
  const label = (v: number) => amount(v, unit, big)
  const gutter = Math.max(...scale.ticks.map((t) => label(t).length)) * 6.6 + 8
  return { ...scale, label, gutter }
}

/** Which labels under the chart have room, always with the first. */
function every(labels: string[], band: number) {
  const longest = Math.min(12, Math.max(...labels.map((l) => l.length)))
  return Math.max(1, Math.ceil((longest * 6.4 + 10) / band))
}

const HEIGHT = 220

/** A bar with its far end rounded, and square where it starts. */
function bar(x: number, y: number, w: number, h: number, end: string) {
  const r = Math.min(4, w / 2, h / 2)
  const [tl, tr, br, bl] = {
    top: [r, r, 0, 0],
    bottom: [0, 0, r, r],
    right: [0, r, r, 0],
    left: [r, 0, 0, r],
  }[end]!
  return `M${x + tl},${y}H${x + w - tr}q${tr},0 ${tr},${tr}V${y + h - br}q0,${br} ${-br},${br}H${x + bl}q${-bl},0 ${-bl},${-bl}V${y + tl}q0,${-tl} ${tl},${-tl}Z`
}

function Bars(view: View) {
  const { chart, width } = view
  const band = (width - 40) / chart.labels.length
  const longest = Math.max(...chart.labels.map((l) => l.length))
  // Names that do not fit side by side read better down the side.
  const sideways = longest * 6.4 + 8 > band && chart.labels.length <= 30
  return sideways && longest > 4 ? <Rows {...view} /> : <Columns {...view} />
}

function Columns({ chart, width, active, onSpot }: View) {
  const { labels, series, unit } = chart
  const { min, max, ticks: marks, label, gutter } = axis(chart, true)
  const top = 18
  const bottom = HEIGHT - 22
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top)
  const band = (width - gutter) / labels.length
  const gap = band > 8 ? 2 : band > 3 ? 1 : 0
  const each = Math.min(24, (band * 0.76) / series.length)
  const skip = every(labels, band)
  const named = series.length === 1 && labels.length <= 10
  return (
    <svg width={width} height={HEIGHT} aria-hidden>
      {marks.map((t) => (
        <g key={t}>
          <line
            x1={gutter}
            x2={width}
            y1={y(t)}
            y2={y(t)}
            className={t ? "stroke-border" : "stroke-muted-foreground/50"}
          />
          <text x={gutter - 8} y={y(t) + 4} textAnchor="end" className={INK}>
            {label(t)}
          </text>
        </g>
      ))}
      {labels.map((name, i) => {
        const middle = gutter + band * (i + 0.5)
        return (
          <g key={i} opacity={active === null || active === i ? 1 : 0.45}>
            {series.map((s, k) => {
              const value = s.values[i]
              if (value === null) return null
              const x = middle + (k - series.length / 2) * each + gap / 2
              const from = y(Math.max(value, 0))
              const tall = Math.max(value ? 1 : 0, Math.abs(y(value) - y(0)))
              return (
                <path
                  key={k}
                  fill={color(k)}
                  d={bar(
                    x,
                    from,
                    Math.max(1, each - gap),
                    tall,
                    value < 0 ? "bottom" : "top"
                  )}
                />
              )
            })}
            {named && series[0].values[i] !== null && band > 34 && (
              <text
                x={middle}
                y={
                  series[0].values[i] < 0
                    ? y(series[0].values[i]) + 13
                    : y(series[0].values[i]) - 5
                }
                textAnchor="middle"
                className="fill-foreground text-[11px]"
              >
                {amount(
                  series[0].values[i],
                  /^[$€£¥₹%]$/.test(unit) ? unit : "",
                  Math.abs(series[0].values[i]) >=
                    (band > 52 ? 1_000_000 : 10_000)
                )}
              </text>
            )}
            {i % skip === 0 && (
              <text
                x={middle}
                y={HEIGHT - 5}
                textAnchor="middle"
                className={INK}
              >
                {cut(name, band * skip - 4)}
              </text>
            )}
            <rect
              x={gutter + band * i}
              y={0}
              width={band}
              height={HEIGHT}
              fill="transparent"
              onPointerMove={() => onSpot({ index: i, x: middle, y: 40 })}
            />
          </g>
        )
      })}
    </svg>
  )
}

function Rows({ chart, width, active, onSpot }: View) {
  const { labels, series, unit } = chart
  const longest = Math.max(...labels.map((l) => l.length))
  const names = Math.min(longest * 6.4 + 10, width * 0.36)
  const thick = Math.min(18, 30 / series.length + 4)
  const row = thick * series.length + 12
  const height = row * labels.length
  const values = numbers(chart)
  const min = Math.min(0, ...values)
  const max = Math.max(0, ...values)
  const shown = (v: number) =>
    amount(v, /^[$€£¥₹%]$/.test(unit) ? unit : "", Math.abs(v) >= 1_000_000)
  const room = Math.max(...values.map((v) => shown(v).length)) * 6.6 + 8
  const left = names + (min < 0 ? room : 0)
  const x = (v: number) =>
    left + ((v - min) / (max - min || 1)) * (width - room - left)
  return (
    <svg width={width} height={height} aria-hidden>
      {labels.map((name, i) => (
        <g key={i} opacity={active === null || active === i ? 1 : 0.45}>
          <text
            x={names - 8}
            y={row * (i + 0.5) + 4}
            textAnchor="end"
            className={INK}
          >
            {cut(name, names - 10)}
          </text>
          {series.map((s, k) => {
            const value = s.values[i]
            const y = row * i + 6 + thick * k
            if (value === null) return null
            const wide = Math.max(value ? 1 : 0, Math.abs(x(value) - x(0)))
            return (
              <g key={k}>
                <path
                  fill={color(k)}
                  d={bar(
                    Math.min(x(value), x(0)),
                    y + 1,
                    wide,
                    thick - 2,
                    value < 0 ? "left" : "right"
                  )}
                />
                <text
                  x={x(value) + (value < 0 ? -5 : 5)}
                  y={y + thick / 2 + 4}
                  textAnchor={value < 0 ? "end" : "start"}
                  className="fill-foreground text-[11px]"
                >
                  {shown(value)}
                </text>
              </g>
            )
          })}
          <rect
            y={row * i}
            width={width}
            height={row}
            fill="transparent"
            onPointerMove={(e) =>
              onSpot({
                index: i,
                x: e.clientX - e.currentTarget.getBoundingClientRect().left,
                y: row * i,
              })
            }
          />
        </g>
      ))}
      <line
        x1={x(0)}
        x2={x(0)}
        y1={0}
        y2={height}
        className="stroke-muted-foreground/50"
      />
    </svg>
  )
}

function Lines({ chart, width, active, onSpot }: View) {
  const { labels, series } = chart
  const values = numbers(chart)
  const low = Math.min(...values)
  const high = Math.max(...values)
  // Start at zero unless that would flatten the line.
  const zero = low <= 0 || low < (high - low) * 2
  const { min, max, ticks: marks, label, gutter } = axis(chart, zero)
  const top = 10
  const bottom = HEIGHT - 24
  const end = width - 16
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top)
  const gaps = Math.max(1, labels.length - 1)
  const first = gutter + 12
  const x = (i: number) =>
    labels.length === 1 ? (first + end) / 2 : first + ((end - first) / gaps) * i
  const band = (end - first) / gaps
  const skip = every(labels, band)
  return (
    <svg
      width={width}
      height={HEIGHT}
      aria-hidden
      onPointerMove={(e) => {
        const at = e.clientX - e.currentTarget.getBoundingClientRect().left
        const index = Math.round((at - first) / band)
        const i = Math.min(labels.length - 1, Math.max(0, index))
        onSpot({ index: i, x: x(i), y: 40 })
      }}
    >
      <rect width={width} height={HEIGHT} fill="transparent" />
      {marks.map((t) => (
        <g key={t}>
          <line
            x1={gutter}
            x2={width}
            y1={y(t)}
            y2={y(t)}
            className={t ? "stroke-border" : "stroke-muted-foreground/50"}
          />
          <text x={gutter - 8} y={y(t) + 4} textAnchor="end" className={INK}>
            {label(t)}
          </text>
        </g>
      ))}
      {labels.map((name, i) =>
        i % skip ? null : (
          <text
            key={i}
            x={x(i)}
            y={HEIGHT - 5}
            textAnchor={
              // Only a name too wide for the edge leans inwards.
              i === labels.length - 1 && name.length > 5 ? "end" : "middle"
            }
            className={INK}
          >
            {cut(name, Math.max(band * skip - 4, 40))}
          </text>
        )
      )}
      {active !== null && (
        <line
          x1={x(active)}
          x2={x(active)}
          y1={top}
          y2={bottom}
          className="stroke-muted-foreground"
        />
      )}
      {series.map((s, k) => {
        const path = s.values
          .map((v, i) =>
            v === null
              ? ""
              : `${i && s.values[i - 1] !== null ? "L" : "M"}${x(i)},${y(v)}`
          )
          .join("")
        return (
          <g key={k}>
            <path
              d={path}
              fill="none"
              stroke={color(k)}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {s.values.map((v, i) => {
              const alone =
                v !== null &&
                (s.values[i - 1] ?? null) === null &&
                (s.values[i + 1] ?? null) === null
              return v !== null && (alone || i === active) ? (
                <circle
                  key={i}
                  cx={x(i)}
                  cy={y(v)}
                  r={5}
                  fill={color(k)}
                  className="stroke-card"
                  strokeWidth={2}
                />
              ) : null
            })}
          </g>
        )
      })}
    </svg>
  )
}

function Pie({ chart, width, active, onSpot }: View) {
  const parts = shares(chart.labels, chart.series[0].values)
  const size = 168
  const r = size / 2
  const ends = parts.map((_, i) =>
    parts.slice(0, i + 1).reduce((n, p) => n + p.share, 0)
  )
  const at = (share: number) => {
    const angle = share * 2 * Math.PI - Math.PI / 2
    return `${r + r * Math.cos(angle)},${r + r * Math.sin(angle)}`
  }
  return (
    <div
      className={cn("flex items-center gap-5", width < 360 && "flex-col gap-4")}
    >
      <svg width={size} height={size} className="shrink-0" aria-hidden>
        {parts.map((p, i) => (
          <path
            key={i}
            d={
              parts.length === 1
                ? `M0,${r}a${r},${r} 0 1,0 ${size},0a${r},${r} 0 1,0 ${-size},0`
                : `M${r},${r}L${at(i ? ends[i - 1] : 0)}A${r},${r} 0 ${p.share > 0.5 ? 1 : 0},1 ${at(ends[i])}Z`
            }
            fill={color(i)}
            className="stroke-card"
            strokeWidth={2}
            opacity={active === null || active === i ? 1 : 0.45}
            onPointerMove={() => onSpot({ index: i, x: 0, y: 0 })}
          />
        ))}
      </svg>
      <ul className="w-full min-w-0 flex-1 space-y-1 text-xs">
        {parts.map((p, i) => (
          <li
            key={i}
            className={cn(
              "flex items-center gap-2 rounded-lg px-1.5 py-1",
              active === i && "bg-muted"
            )}
            onPointerMove={() => onSpot({ index: i, x: 0, y: 0 })}
          >
            <Key index={i} />
            <span className="min-w-0 flex-1 truncate" title={p.label}>
              {p.label}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {amount(p.value, chart.unit)}
            </span>
            <span className="w-9 text-right font-medium tabular-nums">
              {p.share < 0.01 ? "<1" : Math.round(p.share * 100)}%
            </span>
          </li>
        ))}
      </ul>
      <p className="sr-only" aria-live="polite">
        {active !== null &&
          parts[active] &&
          `${parts[active].label}: ${amount(parts[active].value, chart.unit)}, ${Math.round(parts[active].share * 100)}%`}
      </p>
    </div>
  )
}

function Table({ chart }: { chart: ChartPart }) {
  return (
    <div className="max-h-72 overflow-auto" tabIndex={0}>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="py-1.5 pr-3 font-medium">
              <span className="sr-only">Name</span>
            </th>
            {chart.series.map((s, i) => (
              <th key={i} className="py-1.5 pl-3 text-right font-medium">
                {s.name || "Value"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {chart.labels.map((label, i) => (
            <tr key={i} className="border-b last:border-0">
              <th className="py-1.5 pr-3 text-left font-normal wrap-anywhere">
                {label}
              </th>
              {chart.series.map((s, k) => (
                <td key={k} className="py-1.5 pl-3 text-right tabular-nums">
                  {s.values[i] === null ? "–" : amount(s.values[i], chart.unit)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
