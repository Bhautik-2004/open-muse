"use client"

import { cn } from "cn"
import { useEffect, useRef } from "react"

import type { Mood } from "@/lib/store"

export const COLORS = ["teal", "coral", "amber", "moss", "sky", "rose"] as const

/** Bodies a user can pick, by the keys below. Without a choice the id decides. */
export const SHAPES = ["a", "b", "c", "d", "e", "f"] as const

// Silhouette and eyes come from the id, so a bot always looks the same and rarely like its neighbours.
const BODIES = [
  <rect key="a" width="40" height="40" rx="13" />,
  <circle key="b" cx="20" cy="20" r="20" />,
  <path key="c" d="M0 20a20 20 0 0 1 40 0v13a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7z" />,
  <path
    key="d"
    d="M20 0c5 0 6 4 10 5s8 3 9 8-2 6-2 10 3 6 0 11-8 3-11 5-9 1-12 0-8 0-11-5 0-7 0-11-3-5-2-10 5-7 9-8 5-5 10-5z"
  />,
  <path key="e" d="M19 0c12-1 21 7 21 19S32 40 20 40 0 33 0 22 7 1 19 0z" />,
  <path
    key="f"
    d="M13 2.5a14 14 0 0 1 14 0l7 4a12 12 0 0 1 6 10.500v7a12 12 0 0 1-6 10l-7 4a14 14 0 0 1-14 0l-7-4a12 12 0 0 1-6-10v-7A12 12 0 0 1 6 6.500z"
  />,
]
/** How far the darker side reaches, in steps small enough to read as one solid edge. */
const DEPTH = [0.6, 1.2, 1.8, 2.4, 3]
const EYES = [
  { rx: 3, ry: 4.6 },
  { rx: 3.6, ry: 3.6 },
  { rx: 2.6, ry: 5.4 },
]

function hash(text: string) {
  let h = 57 // gives the four starter roles four different bodies
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return (h ^ (h >>> 13)) >>> 0
}

/** Open Muse itself is one of them, in the color of the app. Use with color="mono". */
export const MUSE = {
  "--bot": "var(--primary)",
  "--bot-side": "oklch(0.42 0.2 262)",
  "--bot-ink": "var(--primary-foreground)",
} as React.CSSProperties

/** A bot's face doubles as its status: it blinks when idle, reads when working, looks up when it needs you. */
export function BotFace({
  seed,
  color,
  shape,
  mood = "idle",
  gaze = false,
  className,
  style,
}: {
  seed: string
  color: string
  shape?: string
  mood?: Mood | "asleep"
  /** Follow the pointer with its eyes. For large faces only. */
  gaze?: boolean
  className?: string
  style?: React.CSSProperties
}) {
  const h = hash(seed)
  const body = SHAPES.findIndex((s) => s === shape)
  const silhouette = BODIES[body < 0 ? (h >>> 4) % BODIES.length : body]
  const eye = EYES[h % EYES.length]
  const gap = 7 + (h % 2)
  const root = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!gaze) return
    let frame = 0
    function look(event: PointerEvent) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const box = root.current?.getBoundingClientRect()
        if (!box) return
        const x = event.clientX - (box.left + box.width / 2)
        const y = event.clientY - (box.top + box.height / 2)
        const reach = Math.max(Math.hypot(x, y), 160)
        root.current?.style.setProperty("--look-x", String(x / reach))
        root.current?.style.setProperty("--look-y", String(y / reach))
      })
    }
    window.addEventListener("pointermove", look, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", look)
    }
  }, [gaze])

  return (
    <span
      ref={root}
      data-mood={mood}
      className={cn(
        "bot-face relative inline-block size-8 shrink-0",
        className
      )}
      style={
        {
          "--bot": `var(--bot-${color}, var(--bot-teal))`,
          "--bot-side": `var(--bot-${color}-side, var(--bot-teal-side))`,
          "--delay": `${-(h % 50) / 10}s`,
          ...style,
        } as React.CSSProperties
      }
      aria-hidden
    >
      <svg viewBox="0 0 40 40" className="size-full overflow-visible">
        <g className="bot-body">
          <g fill="var(--bot-side)">
            {DEPTH.map((d) => (
              <g key={d} transform={`translate(${d} ${d * 0.5})`}>
                {silhouette}
              </g>
            ))}
          </g>
          <g fill="var(--bot)">{silhouette}</g>
          <g className="bot-look">
            {mood === "asleep" ? (
              <g
                fill="none"
                stroke="var(--bot-ink)"
                strokeWidth="2.2"
                strokeLinecap="round"
              >
                <path d={`M${17 - gap} 19q3 3 6 0M${17 + gap} 19q3 3 6 0`} />
              </g>
            ) : (
              <g className="bot-eyes" fill="var(--bot-ink)">
                <ellipse cx={20 - gap} cy="18" rx={eye.rx} ry={eye.ry} />
                <ellipse cx={20 + gap} cy="18" rx={eye.rx} ry={eye.ry} />
              </g>
            )}
            {mood === "waiting" ? (
              <ellipse cx="20" cy="28" rx="2.6" ry="3" fill="var(--bot-ink)" />
            ) : (
              <path
                d={
                  mood === "working" ? "M18 28h4" : "M16.500 27q3.500 3.500 7 0"
                }
                fill="none"
                stroke="var(--bot-ink)"
                strokeWidth="2"
                strokeLinecap="round"
              />
            )}
          </g>
        </g>
      </svg>
      {mood === "waiting" && (
        <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-attention ring-2 ring-background" />
      )}
    </span>
  )
}
