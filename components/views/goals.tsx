"use client"

import { MoreHorizontalIcon } from "lucide-react"
import { useState } from "react"

import { BotFace } from "@/components/bot-face"
import { Progress, Steps } from "@/components/chat/cards"
import { openBot } from "@/components/sidebar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Empty, LIST, ViewBody, ViewHeader } from "@/components/view-header"
import { go } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Conversation, Goal } from "@/lib/types"

export function GoalsView({ menu }: { menu: React.ReactNode }) {
  const goals = useStore((s) => s.goals)
  const active = goals.filter((g) => g.status === "active")
  const past = goals.filter((g) => g.status !== "active")
  return (
    <>
      <ViewHeader title="Goals" menu={menu} />
      <ViewBody>
        <NewGoal />
        {!goals.length && (
          <Empty title="What are you working towards?">
            Name something that takes weeks. A bot breaks it into steps, keeps
            track, and brings it up when it matters.
          </Empty>
        )}
        <ul className="mt-6 space-y-3">
          {active.map((g) => (
            <GoalRow key={g.id} goal={g} />
          ))}
        </ul>
        {past.length > 0 && (
          <>
            <h2 className="mt-8 mb-2 text-sm font-medium text-muted-foreground">
              Behind you
            </h2>
            <ul className={LIST}>
              {past.map((g) => (
                <li key={g.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{g.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {g.status === "done" ? "Reached" : "Let go"}
                  </span>
                  <Options goal={g} />
                </li>
              ))}
            </ul>
          </>
        )}
      </ViewBody>
    </>
  )
}

/** A goal starts as a message, because working out the steps is a conversation. */
function NewGoal() {
  const bots = useStore((s) => s.bots)
  const [chosen, setChosen] = useState("")
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const bot = bots.find((b) => b.id === chosen) ?? bots[0]
  if (!bot) return null

  async function start(event: React.FormEvent) {
    event.preventDefault()
    if (!text.trim() || !bot) return
    setBusy(true)
    const chat = await attempt(
      api<Conversation>(`/bots/${bot.id}/chat`, "POST")
    )
    const sent =
      chat &&
      (await attempt(
        api(`/conversations/${chat.id}/messages`, "POST", {
          text: `I have a new goal: ${text.trim()}. Track it for me and work out the first steps.`,
        }).then(() => true)
      ))
    setBusy(false)
    if (!sent) return
    await useStore.getState().refresh()
    go(`c/${chat.id}`)
  }

  return (
    <form onSubmit={start} className="flex flex-wrap gap-2">
      <Input
        value={text}
        maxLength={300}
        onChange={(e) => setText(e.target.value)}
        placeholder="Learn enough Spanish for a trip in June"
        aria-label="New goal"
        className="min-w-56 flex-1"
      />
      {bots.length > 1 && (
        <Select
          items={bots.map((b) => ({ value: b.id, label: b.name }))}
          value={bot.id}
          onValueChange={(v) => setChosen(String(v))}
        >
          <SelectTrigger aria-label="Who keeps track of it">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {bots.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Button type="submit" disabled={!text.trim() || busy}>
        Start
      </Button>
    </form>
  )
}

function GoalRow({ goal }: { goal: Goal }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === goal.bot_id))
  const conversations = useStore((s) => s.conversations)
  const [open, setOpen] = useState(false)
  return (
    <li className="rounded-3xl bg-card p-4">
      <div className="flex items-start gap-3">
        {bot && (
          <button
            type="button"
            aria-label={`Talk to ${bot.name}`}
            onClick={() => void openBot(bot, conversations)}
            className="bot-host rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
          >
            <BotFace seed={bot.slug} color={bot.color} shape={bot.shape} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-sm leading-8 font-medium">{goal.title}</h2>
          {goal.note && goal.steps.length > 0 && (
            <p className="text-sm text-muted-foreground">{goal.note}</p>
          )}
        </div>
        <Options goal={goal} />
      </div>
      <div className="mt-3 text-sm sm:pl-11">
        {open ? <Steps goal={goal} /> : <Progress goal={goal} />}
        {goal.steps.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 -ml-2.5 text-muted-foreground"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide steps" : "All steps"}
          </Button>
        )}
      </div>
    </li>
  )
}

function Options({ goal }: { goal: Goal }) {
  const mark = (status: Goal["status"]) =>
    void attempt(api(`/goals/${goal.id}`, "PATCH", { status }))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`Options for ${goal.title}`}
          />
        }
      >
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        {goal.status === "active" ? (
          <>
            <DropdownMenuItem onClick={() => mark("done")}>
              Reached it
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => mark("dropped")}>
              Let it go
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem onClick={() => mark("active")}>
              Pick it up again
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => void attempt(api(`/goals/${goal.id}`, "DELETE"))}
            >
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
