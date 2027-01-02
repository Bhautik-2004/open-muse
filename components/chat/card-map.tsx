"use client"

import { MapIcon, MinusIcon, PlusIcon } from "lucide-react"
import { useRef, useState, useSyncExternalStore } from "react"

import { Shell, useWidth, type CardProps } from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { frame, project, TILE } from "@/lib/cards"
import type { Place } from "@/lib/types"
import { cn } from "@/lib/utils"

const HEIGHT = 300
const KEY = "open-muse-maps"
const CLOSEST = 18

/** Map pictures come from outside, so they wait for a yes, which is remembered on this device. */
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const allowed = () => {
  try {
    return localStorage.getItem(KEY) === "yes"
  } catch {
    return false
  }
}
function allow() {
  try {
    localStorage.setItem(KEY, "yes")
  } catch {
    // Without storage it is asked again next time.
  }
  listeners.forEach((l) => l())
}

export function MapCard({ card }: CardProps<"map">) {
  const { places } = card
  const shown = useSyncExternalStore(subscribe, allowed, () => false)
  const [width, measure] = useWidth()
  const [active, setActive] = useState<number | null>(null)
  return (
    <Shell title={card.title}>
      <div ref={measure} className="mb-3">
        {!shown ? (
          <div className="grid place-items-center gap-3 rounded-2xl bg-muted p-6 text-center">
            <p className="max-w-80 text-muted-foreground">
              Maps come from OpenStreetMap, which then sees the area you look
              at.
            </p>
            <Button size="sm" onClick={allow}>
              <MapIcon />
              Show maps
            </Button>
          </div>
        ) : (
          width > 0 && (
            <Tiles
              // Fits the places again when the card gets another width.
              key={width}
              places={places}
              width={width}
              active={active}
              onPick={setActive}
            />
          )
        )}
      </div>
      <ol className="-mx-2">
        {places.map((p, i) => (
          <li
            key={i}
            className={cn(
              "flex items-start gap-2.5 rounded-xl px-2 py-1.5",
              active === i && "bg-muted"
            )}
          >
            <Pin value={i + 1} />
            <span className="min-w-0 flex-1 wrap-anywhere">
              <button
                type="button"
                aria-pressed={active === i}
                className="rounded text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => setActive(active === i ? null : i)}
              >
                {p.name}
              </button>
              {(p.address || p.note || p.rough) && (
                <span className="block text-muted-foreground">
                  {[p.address, p.note, p.rough && "Approximate place"]
                    .filter(Boolean)
                    .join(". ")}
                </span>
              )}
            </span>
            <a
              href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${p.name} on OpenStreetMap`}
              className="shrink-0 rounded text-xs text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Open
            </a>
          </li>
        ))}
      </ol>
    </Shell>
  )
}

function Pin({ value, big }: { value: number; big?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-(--chart-1) font-semibold text-white tabular-nums",
        big
          ? "size-7 text-xs shadow-md ring-2 ring-white"
          : "mt-0.5 size-4.5 text-[10px]"
      )}
    >
      {value}
    </span>
  )
}

function Tiles({
  places,
  width,
  active,
  onPick,
}: {
  places: Place[]
  width: number
  active: number | null
  onPick: (index: number) => void
}) {
  /** The middle is a part of the world from 0 to 1. */
  const [view, setView] = useState(() => frame(places, width, HEIGHT))
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [seen, setSeen] = useState(active)
  if (seen !== active) {
    setSeen(active)
    if (active !== null) {
      const at = project(places[active].lat, places[active].lon, 0)
      setView({ ...view, x: at.x / TILE, y: at.y / TILE })
    }
  }

  const size = TILE * 2 ** view.zoom
  const left = view.x * size - width / 2
  const top = view.y * size - HEIGHT / 2
  const move = (dx: number, dy: number) =>
    setView((v) => {
      const world = TILE * 2 ** v.zoom
      return {
        ...v,
        x: (((v.x + dx / world) % 1) + 1) % 1,
        y: Math.min(1, Math.max(0, v.y + dy / world)),
      }
    })
  const zoom = (by: number) =>
    setView((v) => ({
      ...v,
      zoom: Math.min(CLOSEST, Math.max(1, v.zoom + by)),
    }))

  const count = 2 ** view.zoom
  const tiles: { x: number; y: number }[] = []
  for (let y = Math.floor(top / TILE); y * TILE < top + HEIGHT; y++)
    for (let x = Math.floor(left / TILE); x * TILE < left + width; x++)
      if (y >= 0 && y < count) tiles.push({ x, y })

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.target !== event.currentTarget) return
    const step = {
      ArrowLeft: [-60, 0],
      ArrowRight: [60, 0],
      ArrowUp: [0, -60],
      ArrowDown: [0, 60],
    }[event.key]
    if (step) move(step[0], step[1])
    else if (event.key === "+" || event.key === "=") zoom(1)
    else if (event.key === "-") zoom(-1)
    else return
    event.preventDefault()
  }

  return (
    <div
      role="group"
      aria-label="Map. Arrow keys move it, plus and minus zoom."
      tabIndex={0}
      onKeyDown={onKeyDown}
      style={{ height: HEIGHT }}
      className="relative cursor-grab touch-none overflow-hidden rounded-2xl bg-muted outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
      onPointerDown={(e) => {
        if (e.button || (e.target as Element).closest("button, a")) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        move(drag.current.x - e.clientX, drag.current.y - e.clientY)
        drag.current = { x: e.clientX, y: e.clientY }
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={(e) => {
        if (!(e.target as Element).closest("button, a")) zoom(1)
      }}
    >
      <div className="dark:brightness-90 dark:hue-rotate-180 dark:invert">
        {tiles.map(({ x, y }) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${view.zoom}/${x}/${y}`}
            src={`https://tile.openstreetmap.org/${view.zoom}/${((x % count) + count) % count}/${y}.png`}
            // OpenStreetMap asks to be told which site its maps are on.
            referrerPolicy="origin"
            alt=""
            draggable={false}
            className="absolute max-w-none"
            style={{
              left: Math.round(x * TILE - left),
              top: Math.round(y * TILE - top),
              width: TILE,
              height: TILE,
            }}
          />
        ))}
      </div>
      {places.map((p, i) => {
        const at = project(p.lat, p.lon, view.zoom)
        // The world repeats sideways, so this is the nearest copy of the place.
        const x = at.x - left - Math.round((at.x - view.x * size) / size) * size
        return (
          <button
            key={i}
            type="button"
            aria-label={p.name}
            title={p.name}
            onClick={() => onPick(i)}
            style={{ left: x, top: at.y - top }}
            className={cn(
              "absolute -translate-x-1/2 -translate-y-1/2 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring",
              active === i && "z-10 scale-125"
            )}
          >
            <Pin value={i + 1} big />
          </button>
        )
      })}
      <div className="absolute top-2 right-2 z-20 flex flex-col gap-1">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Zoom in"
          disabled={view.zoom >= CLOSEST}
          onClick={() => zoom(1)}
        >
          <PlusIcon />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Zoom out"
          disabled={view.zoom <= 1}
          onClick={() => zoom(-1)}
        >
          <MinusIcon />
        </Button>
      </div>
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
        className="absolute right-0 bottom-0 z-20 rounded-tl-lg bg-card/90 px-1.5 py-0.5 text-[10px] text-muted-foreground"
      >
        © OpenStreetMap contributors
      </a>
    </div>
  )
}
