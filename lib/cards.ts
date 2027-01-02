import type { Cell, DayEvent, Place, Span } from "@/lib/types"

/** The number a cell stands for: 1200, "₹1,200", "45%", "(300)". Null when it is words. */
export function numeric(value: Cell): number | null {
  if (typeof value === "number") return value
  const text = value.trim().replace(/^\((.*)\)$/, "-$1")
  const bare = text.replace(/[$€£¥₹%,\s]/g, "")
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(bare) ? Number(bare) : null
}

/** Numbers by size, then words by alphabet, and what is empty at the end either way round. */
export function compareCells(a: Cell, b: Cell, down: boolean): number {
  if (a === "" || b === "") return a === b ? 0 : a === "" ? 1 : -1
  const [x, y] = [numeric(a), numeric(b)]
  const order =
    x !== null && y !== null
      ? x - y
      : x !== null
        ? -1
        : y !== null
          ? 1
          : String(a).localeCompare(String(b), undefined, { numeric: true })
  return down ? -order : order
}

export function toCsv(columns: string[], rows: Cell[][]): string {
  const cell = (value: Cell) => {
    let text = String(value)
    // Spreadsheets run cells that start like this as formulas, and some of this comes from web pages.
    if (/^[=@\t\r]|^[+-](?![\d.])/.test(text)) text = `'${text}`
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  // The mark at the start tells Excel that this is UTF-8.
  return `\ufeff${[columns, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`
}

export type Change = { kind: "same" | "gone" | "new"; text: string }

/** What changed between two texts, word by word. */
export function diff(before: string, after: string): Change[] {
  const split = (text: string) => text.match(/\s+|[\p{L}\p{N}_]+|[^]/gu) ?? []
  const a = split(before)
  const b = split(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++
  const from = a.slice(start, a.length - end)
  const to = b.slice(start, b.length - end)
  const out: Change[] = []
  const add = (kind: Change["kind"], text: string) => {
    const last = out.at(-1)
    if (!text) return
    if (last?.kind === kind) last.text += text
    else out.push({ kind, text })
  }
  add("same", a.slice(0, start).join(""))
  if (from.length * to.length > 2_000_000) {
    add("gone", from.join(""))
    add("new", to.join(""))
  } else {
    const wide = to.length + 1
    const common = new Uint32Array((from.length + 1) * wide)
    for (let i = from.length - 1; i >= 0; i--)
      for (let j = to.length - 1; j >= 0; j--)
        common[i * wide + j] =
          from[i] === to[j]
            ? common[(i + 1) * wide + j + 1] + 1
            : Math.max(common[(i + 1) * wide + j], common[i * wide + j + 1])
    let i = 0
    let j = 0
    while (i < from.length || j < to.length) {
      if (i < from.length && j < to.length && from[i] === to[j]) {
        add("same", from[i++])
        j++
      } else if (
        i < from.length &&
        (j === to.length ||
          common[(i + 1) * wide + j] >= common[i * wide + j + 1])
      )
        add("gone", from[i++])
      else add("new", to[j++])
    }
  }
  add("same", end ? a.slice(a.length - end).join("") : "")
  return tidy(out)
}

/** A single space that stayed between two replaced words only makes the change harder to read. */
function tidy(changes: Change[]): Change[] {
  const out: Change[] = []
  let gone = ""
  let fresh = ""
  const flush = () => {
    if (gone) out.push({ kind: "gone", text: gone })
    if (fresh) out.push({ kind: "new", text: fresh })
    gone = fresh = ""
  }
  changes.forEach((c, i) => {
    if (c.kind === "gone") gone += c.text
    else if (c.kind === "new") fresh += c.text
    else if (
      gone &&
      fresh &&
      /^ +$/.test(c.text) &&
      changes[i + 1] &&
      changes[i + 1].kind !== "same"
    ) {
      gone += c.text
      fresh += c.text
    } else {
      flush()
      out.push(c)
    }
  })
  flush()
  return out
}

// --- calendar. Times are what the clock says, so they are never converted.

/** As UTC, where no day is 23 or 25 hours long. */
export const clockDate = (stamp: string) => new Date(`${stamp.slice(0, 16)}Z`)

const DAY = 86_400_000
const dayOf = (stamp: string) => Date.parse(`${stamp.slice(0, 10)}T00:00Z`)

export function timeText(stamp: string): string {
  return clockDate(stamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  })
}

export function dayText(
  day: number | string,
  style: "long" | "short" = "long"
): string {
  return new Date(
    typeof day === "string" ? dayOf(day) : day
  ).toLocaleDateString(undefined, {
    weekday: style,
    day: "numeric",
    month: style,
    timeZone: "UTC",
  })
}

export function spanText(span: Span): string {
  if (span.all_day) return dayText(span.start, "short")
  const same = span.start.slice(0, 10) === span.end.slice(0, 10)
  return `${dayText(span.start, "short")}, ${timeText(span.start)} – ${same ? "" : `${dayText(span.end, "short")}, `}${timeText(span.end)}`
}

/** Every day from the first to the last, as far as something starts or goes on. */
export function daysOf(spans: Span[]): number[] {
  const first = Math.min(...spans.map((s) => dayOf(s.start)))
  const last = Math.max(
    ...spans.map((s) => dayOf(new Date(+clockDate(s.end) - 1).toISOString()))
  )
  const count = Math.min(62, Math.round((last - first) / DAY) + 1)
  return Array.from({ length: count }, (_, i) => first + i * DAY)
}

export type Placed<T> = {
  item: T
  /** In minutes of the day. */
  from: number
  to: number
  /** Which of `lanes` columns it takes, where several overlap. */
  lane: number
  lanes: number
}

/** The timed part of one day, with what overlaps side by side. */
export function layoutDay<T extends Span>(
  items: T[],
  day: number
): Placed<T>[] {
  const placed = items
    .filter((i) => !i.all_day)
    .map((item) => ({
      item,
      from: Math.max(0, (+clockDate(item.start) - day) / 60_000),
      to: Math.min(1440, (+clockDate(item.end) - day) / 60_000),
      lane: 0,
      lanes: 1,
    }))
    .filter((p) => p.to > p.from && p.from < 1440)
    .sort((a, b) => a.from - b.from || b.to - a.to)
  let group: Placed<T>[] = []
  let until = -1
  const close = () => {
    const lanes = Math.max(0, ...group.map((p) => p.lane)) + 1
    for (const p of group) p.lanes = lanes
    group = []
  }
  for (const p of placed) {
    if (p.from >= until) close()
    const taken = new Set(group.filter((g) => g.to > p.from).map((g) => g.lane))
    while (taken.has(p.lane)) p.lane++
    group.push(p)
    until = Math.max(until, p.to)
  }
  close()
  return placed
}

export const onDay = (span: Span, day: number) =>
  +clockDate(span.start) < day + DAY && +clockDate(span.end) > day

/** For each event that takes place at the same time as another one you go to, the name of that one. */
export function clashes(events: DayEvent[]): Map<string, string> {
  const out = new Map<string, string>()
  const going = events.filter((e) => e.busy && e.reply !== "declined")
  for (const a of going)
    for (const b of going)
      if (a !== b && a.start < b.end && b.start < a.end && !out.has(a.id))
        out.set(a.id, b.title)
  return out
}

/** For each event that has free time before it, how many minutes. The events are in order. */
export function gaps(events: DayEvent[]): Map<string, number> {
  const out = new Map<string, number>()
  let until = ""
  for (const e of events) {
    if (!e.busy || e.reply === "declined") continue
    if (until && e.start > until)
      out.set(e.id, (+clockDate(e.start) - +clockDate(until)) / 60_000)
    if (e.end > until) until = e.end
  }
  return out
}

/** 45 min, 2 h, 1 h 30 min */
export function gapText(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours && `${hours} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ")
}

// --- map

export const TILE = 256

/** Where a place is on the whole world drawn at this zoom, in pixels. */
export function project(lat: number, lon: number, zoom: number) {
  const size = TILE * 2 ** zoom
  const sin = Math.sin((lat * Math.PI) / 180)
  return {
    x: ((lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  }
}

/** The middle, as a part of the world from 0 to 1, and the closest zoom that shows every place. */
export function frame(places: Place[], width: number, height: number) {
  const points = places.map((p) => project(p.lat, p.lon, 0))
  const xs = points.map((p) => p.x / TILE)
  const ys = points.map((p) => p.y / TILE)
  const [left, right] = [Math.min(...xs), Math.max(...xs)]
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)]
  let zoom = 15
  while (
    zoom > 1 &&
    ((right - left) * TILE * 2 ** zoom > width - 72 ||
      (bottom - top) * TILE * 2 ** zoom > height - 96)
  )
    zoom--
  return { x: (left + right) / 2, y: (top + bottom) / 2, zoom }
}
