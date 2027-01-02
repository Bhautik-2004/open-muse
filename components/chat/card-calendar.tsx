"use client"

import { CalendarDaysIcon, CheckIcon, ListIcon } from "lucide-react"
import { useState } from "react"

import {
  act,
  Shell,
  useBusy,
  useWidth,
  type CardProps,
} from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import {
  clockDate,
  dayText,
  daysOf,
  layoutDay,
  onDay,
  spanText,
  timeText,
} from "@/lib/cards"
import type { CardOf, Span } from "@/lib/types"
import { cn } from "@/lib/utils"

const HOUR = 44
/** Narrower than this a column cannot hold a title. */
const COLUMN = 72
const GUTTER = 48

type Item = Span & { title: string; where: string; free?: number }
type View = {
  items: Item[]
  days: number[]
  picked: number | undefined
  busy: boolean
  pick: (index: number) => void
}

const itemsOf = (card: CardOf<"calendar">): Item[] => [
  ...card.events,
  ...card.free.map((f, i) => ({ ...f, title: "Free", where: "", free: i })),
]

export function CalendarCard({ card, message }: CardProps<"calendar">) {
  const [width, measure] = useWidth()
  const [list, setList] = useState(false)
  const [busy, run] = useBusy()
  const items = itemsOf(card)
  const days = daysOf(items)
  const fits =
    days.length <= 7 &&
    width >= GUTTER + days.length * COLUMN &&
    items.some((i) => !i.all_day)
  const view: View = {
    items,
    days,
    picked: card.state.picked,
    busy: !!busy,
    pick: (index) => run("pick", () => act(message, card, "pick", { index })),
  }
  return (
    <Shell
      title={card.title}
      wide
      actions={
        fits && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0 text-muted-foreground"
            aria-label={list ? "Show as calendar" : "Show as list"}
            title={list ? "Show as calendar" : "Show as list"}
            onClick={() => setList(!list)}
          >
            {list ? <CalendarDaysIcon /> : <ListIcon />}
          </Button>
        )
      }
    >
      <div ref={measure}>
        {width > 0 &&
          (fits && !list ? <Grid {...view} /> : <Agenda {...view} />)}
      </div>
      {card.free.length > 0 && (
        <p role="status" className="mt-3 text-muted-foreground">
          {view.picked === undefined
            ? "Pick a free time."
            : `You picked ${spanText(card.free[view.picked])}.`}
        </p>
      )}
    </Shell>
  )
}

function Agenda({ items, days, picked, busy, pick }: View) {
  return (
    <ol className="space-y-4">
      {days
        .map((day) => ({
          day,
          here: items
            .filter((i) => onDay(i, day))
            .sort(
              (a, b) =>
                Number(b.all_day) - Number(a.all_day) ||
                a.start.localeCompare(b.start)
            ),
        }))
        .filter(({ here }) => here.length)
        .map(({ day, here }) => (
          <li key={day}>
            <p className="mb-1.5 font-medium">{dayText(day)}</p>
            <ul className="space-y-1.5">
              {here.map((item, i) => {
                const time = item.all_day
                  ? "All day"
                  : `${timeText(item.start)} – ${timeText(item.end)}`
                return (
                  <li key={i}>
                    {item.free === undefined ? (
                      <div className="flex gap-3 rounded-xl bg-muted px-3 py-2">
                        <span className="w-32 shrink-0 text-muted-foreground tabular-nums">
                          {time}
                        </span>
                        <span className="min-w-0 wrap-anywhere">
                          {item.title}
                          {item.where && (
                            <span className="block text-xs text-muted-foreground">
                              {item.where}
                            </span>
                          )}
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || picked !== undefined}
                        onClick={() => pick(item.free!)}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-xl border border-dashed border-good px-3 py-2 text-left text-good outline-none hover:not-disabled:bg-good/10 focus-visible:ring-3 focus-visible:ring-ring/50",
                          picked === item.free && "border-solid bg-good/15",
                          picked !== undefined &&
                            picked !== item.free &&
                            "opacity-50"
                        )}
                      >
                        <span className="w-32 shrink-0 tabular-nums">
                          {time}
                        </span>
                        {picked === item.free ? (
                          <>
                            <CheckIcon aria-hidden className="size-4" />
                            Picked
                          </>
                        ) : (
                          "Free"
                        )}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
    </ol>
  )
}

function Grid({ items, days, picked, busy, pick }: View) {
  const placed = days.map((day) => layoutDay(items, day))
  const all = placed.flat()
  const from = Math.floor(Math.min(...all.map((p) => p.from)) / 60)
  const to = Math.max(
    from + 3,
    Math.ceil(Math.max(...all.map((p) => p.to)) / 60)
  )
  const hours = Array.from({ length: to - from }, (_, i) => from + i)
  const columns = {
    gridTemplateColumns: `${GUTTER}px repeat(${days.length}, minmax(0, 1fr))`,
  }
  const whole = days.map((day) =>
    items.filter((i) => i.all_day && onDay(i, day))
  )
  return (
    <div>
      <div className="grid" style={columns}>
        <span />
        {days.map((day, i) => (
          <div key={day} className="min-w-0 space-y-1 px-0.5 pb-2 text-center">
            <p className="text-xs font-medium text-muted-foreground">
              {dayText(day, "short")}
            </p>
            {whole[i].map((item, k) =>
              item.free === undefined ? (
                <p
                  key={k}
                  title={item.title}
                  className="truncate rounded-md bg-muted px-1.5 py-0.5 text-left text-xs"
                >
                  {item.title}
                </p>
              ) : (
                <FreeTime
                  key={k}
                  item={item}
                  {...{ picked, busy, pick }}
                  className="w-full py-0.5"
                />
              )
            )}
          </div>
        ))}
      </div>
      <div className="max-h-120 overflow-y-auto" tabIndex={0} role="group">
        <div className="relative grid pt-2" style={columns}>
          <div>
            {hours.map((h) => (
              <div
                key={h}
                style={{ height: HOUR }}
                className="-translate-y-2 pr-2 text-right text-[11px] text-muted-foreground tabular-nums"
              >
                {clockDate(
                  `2000-01-01T${String(h).padStart(2, "0")}:00`
                ).toLocaleTimeString(undefined, {
                  hour: "numeric",
                  timeZone: "UTC",
                })}
              </div>
            ))}
          </div>
          {placed.map((column, d) => (
            <div
              key={days[d]}
              className="relative border-l"
              style={{
                height: hours.length * HOUR,
                backgroundImage: `linear-gradient(var(--border) 1px, transparent 1px)`,
                backgroundSize: `100% ${HOUR}px`,
              }}
            >
              {column.map((p, i) => {
                const style = {
                  top: ((p.from - from * 60) / 60) * HOUR + 1,
                  height: Math.max(18, ((p.to - p.from) / 60) * HOUR - 2),
                  left: `calc(${(p.lane / p.lanes) * 100}% + 1px)`,
                  width: `calc(${100 / p.lanes}% - 3px)`,
                }
                const { item } = p
                return item.free === undefined ? (
                  <div
                    key={i}
                    style={style}
                    title={`${item.title}, ${spanText(item)}${item.where ? `, ${item.where}` : ""}`}
                    className="absolute overflow-hidden rounded-md border-l-2 border-foreground/40 bg-muted px-1.5 py-0.5 text-xs leading-tight"
                  >
                    <span
                      className={cn(
                        "block font-medium",
                        p.lanes > 1 ? "truncate" : "wrap-break-word"
                      )}
                    >
                      {item.title}
                    </span>
                    <span className="block text-muted-foreground">
                      {timeText(item.start)}
                    </span>
                  </div>
                ) : (
                  <FreeTime
                    key={i}
                    item={item}
                    {...{ picked, busy, pick }}
                    style={style}
                    className="absolute"
                  />
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function FreeTime({
  item,
  picked,
  busy,
  pick,
  className,
  style,
}: {
  item: Item
  className: string
  style?: React.CSSProperties
} & Pick<View, "picked" | "busy" | "pick">) {
  const mine = picked === item.free
  return (
    <button
      type="button"
      style={style}
      disabled={busy || picked !== undefined}
      aria-label={`${mine ? "Picked" : "Pick"} ${spanText(item)}`}
      title={spanText(item)}
      onClick={() => pick(item.free!)}
      className={cn(
        "flex items-start gap-1 overflow-hidden rounded-md border border-dashed border-good bg-card px-1.5 py-0.5 text-left text-xs leading-tight font-medium text-good outline-none hover:not-disabled:bg-good/10 focus-visible:ring-3 focus-visible:ring-ring/50",
        mine && "border-solid bg-good/15",
        picked !== undefined && !mine && "opacity-50",
        className
      )}
    >
      {mine && <CheckIcon aria-hidden className="size-3 shrink-0" />}
      {mine ? "Picked" : "Free"}
    </button>
  )
}
