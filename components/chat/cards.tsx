"use client"

import { CheckIcon, LightbulbIcon, TargetIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { go } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Conversation, Goal } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Something a bot offers to do. One tap sends it off. */
export function IdeaCard(props: {
  id: string
  title: string
  why: string
  /** Shown above the title where the chat does not already say who is asking. */
  from?: React.ReactNode
}) {
  // Deleted with its bot, or older than what the server lists: then it can no longer be answered.
  const status = useStore(
    (s) => s.ideas.find((i) => i.id === props.id)?.status ?? "dismissed"
  )
  const [busy, setBusy] = useState(false)

  async function answer(accept: boolean) {
    setBusy(true)
    const chat = await attempt(
      api<Conversation | null>(`/ideas/${props.id}`, "POST", { accept })
    )
    if (chat) {
      await useStore.getState().refresh()
      go(`c/${chat.id}`)
    }
    setBusy(false)
  }

  return (
    <div
      className={cn(
        "flex h-full w-full max-w-md flex-col rounded-3xl border bg-card p-4 text-sm transition-opacity",
        status === "dismissed" && "opacity-60"
      )}
    >
      {props.from}
      <p className="flex gap-2.5 font-medium">
        <LightbulbIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        {props.title}
      </p>
      <p className="mt-1 pl-6.5 text-muted-foreground">{props.why}</p>
      <div className="mt-auto pt-3 pl-6.5">
        {status === "open" ? (
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void answer(true)}>
              Do it
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void answer(false)}
            >
              Not now
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            {status === "accepted" ? "You said yes" : "You passed on this"}
          </p>
        )}
      </div>
    </div>
  )
}

/** Where a goal stands today, even in an old message. */
export function GoalCard({ id, title }: { id: string; title: string }) {
  const goal = useStore((s) => s.goals.find((g) => g.id === id))
  return (
    <a
      href="#/goals"
      className="block w-full max-w-md rounded-3xl border bg-card p-4 text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/30"
    >
      <span className="flex gap-2.5 font-medium">
        <TargetIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">{goal?.title ?? title}</span>
        {goal?.status === "done" && (
          <span className="text-xs font-normal text-muted-foreground">
            Reached
          </span>
        )}
      </span>
      {goal ? (
        <span className="mt-3 block pl-6.5">
          <Progress goal={goal} />
        </span>
      ) : (
        <span className="mt-1 block pl-6.5 text-muted-foreground">
          No longer tracked
        </span>
      )}
    </a>
  )
}

export function Progress({ goal }: { goal: Goal }) {
  const done = goal.steps.filter((s) => s.done).length
  const next = goal.steps.find((s) => !s.done)
  if (!goal.steps.length)
    return <span className="text-muted-foreground">{goal.note}</span>
  return (
    <span className="block">
      <span className="flex items-center gap-3">
        <span
          aria-hidden
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
        >
          <span
            className="block h-full rounded-full bg-foreground transition-[width] duration-500"
            style={{ width: `${(100 * done) / goal.steps.length}%` }}
          />
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {done} of {goal.steps.length}
        </span>
      </span>
      {next && (
        <span className="mt-1.5 block text-muted-foreground">
          Next: {next.step}
        </span>
      )}
    </span>
  )
}

export function Steps({ goal }: { goal: Goal }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {goal.steps.map((s, i) => (
        <li
          key={i}
          className={cn("flex gap-2.5", s.done && "text-muted-foreground")}
        >
          <span
            aria-hidden
            className={cn(
              "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
              s.done && "border-transparent bg-foreground text-background"
            )}
          >
            {s.done && <CheckIcon className="size-3" />}
          </span>
          {s.step}
          <span className="sr-only">{s.done ? "(done)" : "(to do)"}</span>
        </li>
      ))}
    </ul>
  )
}
