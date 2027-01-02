import type { Autonomy, Checkins, Engine } from "@/lib/types"

export const ENGINE_NAMES: Record<Exclude<Engine, "api">, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
}

export const AUTONOMY: Record<Autonomy, { label: string; hint: string }> = {
  ask: {
    label: "Ask me",
    hint: "Anything consequential waits for your approval.",
  },
  auto: {
    label: "Auto review",
    hint: "A separate model reviews risky actions and asks you when unsure.",
  },
  full: {
    label: "Full autonomy",
    hint: "Nothing waits. Only for bots you would leave unattended.",
  },
}

export const CHECKINS: Record<Checkins, { label: string; hint: string }> = {
  off: { label: "Never", hint: "It only answers." },
  quiet: {
    label: "When it matters",
    hint: "Looks up once a day, and writes only if something is worth it.",
  },
  active: {
    label: "Take initiative",
    hint: "Looks up three times a day, and is quicker to write.",
  },
}

export function ago(seconds: number): string {
  const s = Date.now() / 1000 - seconds
  if (s < 60) return "now"
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 604800) return `${Math.floor(s / 86400)}d`
  return new Date(seconds * 1000).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  })
}

export function dateTime(seconds: number, timeZone?: string): string {
  return new Date(seconds * 1000).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  })
}

export function clock(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** When a stretch of chat began: "Today 14:02", "Yesterday 09:15", "Mon 3 Mar 09:15". */
export function moment(seconds: number): string {
  const day = new Date(seconds * 1000)
  const today = new Date()
  const days = Math.round(
    (new Date(today).setHours(0, 0, 0, 0) -
      new Date(day).setHours(0, 0, 0, 0)) /
      86_400_000
  )
  if (days > 1)
    return `${day.toLocaleDateString(undefined, {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: day.getFullYear() === today.getFullYear() ? undefined : "numeric",
    })} ${clock(seconds)}`
  return `${days === 1 ? "Yesterday" : "Today"} ${clock(seconds)}`
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 ** 2).toFixed(1)} MB`
}

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]

/** Plain words for the common shapes; the raw expression for everything else. */
export function describeCron(cron: string): string {
  const [min, hour, dom, month, dow] = cron.trim().split(/\s+/)
  const at =
    /^\d+$/.test(min) && /^\d+$/.test(hour)
      ? `${hour.padStart(2, "0")}:${min.padStart(2, "0")}`
      : null
  if (month === "*" && dom === "*") {
    if (at && dow === "*") return `Every day at ${at}`
    if (at && dow === "1-5") return `Weekdays at ${at}`
    if (at && /^[0-6]$/.test(dow)) return `${DAYS[+dow]}s at ${at}`
    if (hour === "*" && dow === "*") {
      if (/^\d+$/.test(min)) return `Hourly at :${min.padStart(2, "0")}`
      const every = min.match(/^\*\/(\d+)$/)
      if (every) return `Every ${every[1]} minutes`
    }
  }
  return cron
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

/** 950, 12.3k, 4.56M */
export function compact(n: number): string {
  if (n < 1000) return String(n)
  const [size, unit] = n < 999_950 ? [1000, "k"] : [1_000_000, "M"]
  const digits = unit === "M" ? 2 : n < 99_950 ? 1 : 0
  return `${Number((n / size).toFixed(digits))}${unit}`
}
