"use client"

import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ExternalLinkIcon,
  Undo2Icon,
} from "lucide-react"
import { useMemo, useState } from "react"

import {
  act,
  CopyButton,
  Outcome,
  Shell,
  useBusy,
  type CardProps,
} from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { diff } from "@/lib/cards"
import { amount } from "@/lib/chart"
import { cn } from "@/lib/utils"

// --- key numbers

export function NumbersCard({ card }: CardProps<"numbers">) {
  const { items } = card
  return (
    <Shell title={card.title}>
      <dl
        className={cn(
          "grid gap-2",
          items.length > 1 && "grid-cols-2",
          (items.length === 3 || items.length > 4) && "sm:grid-cols-3"
        )}
      >
        {items.map((item, i) => {
          const down = /^[-−–▼↓]/.test(item.change)
          const flat = !/[1-9]/.test(item.change)
          const Arrow = down ? ArrowDownIcon : ArrowUpIcon
          return (
            <div key={i} className="min-w-0 rounded-2xl bg-muted p-3">
              <dt className="wrap-break-word text-muted-foreground">
                {item.label}
              </dt>
              <dd>
                <span className="block text-2xl font-semibold tracking-tight wrap-anywhere">
                  {typeof item.value === "number"
                    ? amount(item.value, "")
                    : item.value}
                </span>
                {item.change && (
                  <span
                    className={cn(
                      "mt-0.5 flex items-center gap-1 text-xs font-medium",
                      flat
                        ? "text-muted-foreground"
                        : down === item.less_is_better
                          ? "text-good"
                          : "text-destructive"
                    )}
                  >
                    {!flat && <Arrow aria-hidden className="size-3 shrink-0" />}
                    {item.change}
                  </span>
                )}
                {item.trend.length > 1 && <Trend values={item.trend} />}
              </dd>
            </div>
          )
        })}
      </dl>
    </Shell>
  )
}

function Trend({ values }: { values: number[] }) {
  const low = Math.min(...values)
  const range = Math.max(...values) - low || 1
  const points = values.map(
    (v, i) =>
      `${(i / (values.length - 1)) * 100},${26 - ((v - low) / range) * 24}`
  )
  return (
    <svg
      viewBox="0 0 100 28"
      preserveAspectRatio="none"
      className="mt-2 h-7 w-full overflow-visible"
      role="img"
      aria-label={`From ${amount(values[0], "")} to ${amount(values[values.length - 1], "")}`}
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="var(--chart-1)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

// --- comparison

export function ComparisonCard({ card, message }: CardProps<"comparison">) {
  const { options, rows, best, why } = card
  const { picked } = card.state
  const [busy, run] = useBusy()
  const shade = (i: number) => i === best && "bg-muted"
  return (
    <Shell title={card.title} wide>
      <div
        role="region"
        aria-label={`${card.title}, table`}
        tabIndex={0}
        className="-mx-4 overflow-x-auto px-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead>
            <tr>
              <td className="w-24" />
              {options.map((option, i) => (
                <th
                  key={i}
                  scope="col"
                  className={cn(
                    "min-w-28 rounded-t-2xl px-3 pt-3 pb-2 align-bottom font-medium wrap-break-word",
                    shade(i)
                  )}
                >
                  {i === best && (
                    <span className="mb-1 block text-xs text-good">
                      Best pick
                    </span>
                  )}
                  {option}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th
                  scope="row"
                  className="border-t py-2 pr-3 align-top font-normal wrap-break-word text-muted-foreground"
                >
                  {row.label}
                </th>
                {row.values.map((value, i) => (
                  <td
                    key={i}
                    className={cn(
                      "border-t px-3 py-2 align-top wrap-break-word",
                      shade(i)
                    )}
                  >
                    {value || "–"}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <td />
              {options.map((option, i) => (
                <td
                  key={i}
                  className={cn("rounded-b-2xl px-3 pt-2 pb-3", shade(i))}
                >
                  {picked === undefined ? (
                    <Button
                      variant={i === best ? "default" : "secondary"}
                      size="sm"
                      disabled={!!busy}
                      aria-label={`Choose ${option}`}
                      onClick={() =>
                        run("pick", () =>
                          act(message, card, "pick", { index: i })
                        )
                      }
                    >
                      Choose
                    </Button>
                  ) : (
                    picked === i && <Outcome>Chosen</Outcome>
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {why && <p className="mt-3 text-muted-foreground">{why}</p>}
    </Shell>
  )
}

// --- before and after

export function EditCard({ card, message }: CardProps<"edit">) {
  const { before, after, path } = card
  const { status } = card.state
  const [busy, run] = useBusy()
  const changes = useMemo(() => diff(before, after), [before, after])
  const button = (
    action: string,
    label: React.ReactNode,
    variant: "default" | "secondary" | "ghost"
  ) => (
    <Button
      variant={variant}
      size="sm"
      disabled={!!busy}
      onClick={() => run(action, () => act(message, card, action))}
    >
      {label}
    </Button>
  )
  return (
    <Shell title={card.title}>
      {path && (
        <p className="-mt-2 mb-3 text-xs wrap-anywhere text-muted-foreground">
          {path.split("/").at(-1)}
        </p>
      )}
      <div
        tabIndex={0}
        role="region"
        aria-label="What changes"
        className="max-h-96 overflow-y-auto rounded-2xl bg-muted p-3 leading-relaxed wrap-anywhere whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        {changes.map((c, i) =>
          c.kind === "same" ? (
            <span key={i}>{c.text}</span>
          ) : c.kind === "gone" ? (
            <del
              key={i}
              className="rounded-sm bg-destructive/12 text-destructive decoration-1"
            >
              {c.text}
            </del>
          ) : (
            <ins
              key={i}
              className={cn(
                "rounded-sm bg-good/15 text-good no-underline",
                changes[i - 1]?.kind === "gone" && "ml-1"
              )}
            >
              {c.text}
            </ins>
          )
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {path && status === "accepted" && (
          <>
            <Outcome>In the file now.</Outcome>
            {button(
              "undo",
              <>
                <Undo2Icon />
                Undo
              </>,
              "secondary"
            )}
          </>
        )}
        {path && status !== "accepted" && (
          <>
            {button("accept", "Accept", "default")}
            {!status && button("reject", "Reject", "ghost")}
          </>
        )}
        <CopyButton text={after} />
        {status === "undone" && (
          <span role="status" className="text-muted-foreground">
            Undone. The file is as it was.
          </span>
        )}
        {status === "rejected" && (
          <span role="status" className="text-muted-foreground">
            Rejected. The file is unchanged.
          </span>
        )}
      </div>
    </Shell>
  )
}

// --- checklist

export function ChecklistCard({ card, message }: CardProps<"checklist">) {
  const { done } = card.state
  /** Ticks that the server has not confirmed yet. */
  const [mine, setMine] = useState<Record<number, boolean>>({})
  const waiting = Object.entries(mine).filter(
    ([i, on]) => done[Number(i)] !== on
  )
  if (waiting.length < Object.keys(mine).length)
    setMine(Object.fromEntries(waiting))
  const ticked = card.items.map((_, i) => mine[i] ?? done[i])
  const count = ticked.filter(Boolean).length

  async function tick(index: number, on: boolean) {
    setMine((all) => ({ ...all, [index]: on }))
    if (!(await act(message, card, "tick", { index, done: on })))
      setMine((all) =>
        Object.fromEntries(
          Object.entries(all).filter(([i]) => Number(i) !== index)
        )
      )
  }

  return (
    <Shell
      title={card.title}
      actions={
        <span
          role="status"
          className="shrink-0 text-muted-foreground tabular-nums"
        >
          {count} of {ticked.length}
        </span>
      }
    >
      <ul className="-mx-2">
        {card.items.map((item, i) => (
          <li key={i}>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl px-2 py-1.5 hover:bg-muted has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={ticked[i]}
                onChange={(e) => tick(i, e.target.checked)}
              />
              <span
                aria-hidden
                className="mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-[5px] border border-muted-foreground/50 text-background peer-checked:border-foreground peer-checked:bg-foreground"
              >
                {ticked[i] && <CheckIcon className="size-3.5" />}
              </span>
              <span className="min-w-0 wrap-anywhere peer-checked:text-muted-foreground peer-checked:line-through">
                {item}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Shell>
  )
}

// --- sources

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export function SourcesCard({ card }: CardProps<"sources">) {
  return (
    <Shell title={card.title}>
      <ol className="-mx-2">
        {card.sources.map((source, i) => (
          <li key={i}>
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group block rounded-xl px-2 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {host(source.url)}
                <ExternalLinkIcon aria-hidden className="size-3" />
              </span>
              <span className="block font-medium wrap-anywhere group-hover:underline">
                {source.title}
              </span>
              {source.summary && (
                <span className="block wrap-anywhere text-muted-foreground">
                  {source.summary}
                </span>
              )}
            </a>
          </li>
        ))}
      </ol>
    </Shell>
  )
}
