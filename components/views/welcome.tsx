"use client"

import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { BotDialog, type BotDraft } from "@/components/bot-dialog"
import { BotFace } from "@/components/bot-face"
import { IdeaCard } from "@/components/chat/cards"
import { openBot } from "@/components/sidebar"
import { Button } from "@/components/ui/button"
import { ViewHeader } from "@/components/view-header"
import { useMood, useStore } from "@/lib/store"
import type { Bot } from "@/lib/types"
import { cn } from "@/lib/utils"

const PRESETS: (Partial<BotDraft> & {
  name: string
  role: string
  color: string
  pitch: string
})[] = [
  {
    name: "Ada",
    role: "Researcher",
    color: "teal",
    pitch: "Reads widely, checks claims against sources, and writes it up.",
    instructions:
      "Research questions using primary sources wherever they exist. Open the pages, do not rely on search snippets.\n" +
      "Link every important claim to where it came from, and say when sources disagree or something could not be confirmed.\n" +
      "Deliver a short answer first, then the detail.",
  },
  {
    name: "Miles",
    role: "Chief of staff",
    color: "coral",
    pitch:
      "Keeps track of things, prepares you for the day, and chases loose ends.",
    instructions:
      "Keep track of my commitments, deadlines and open questions, and remember my preferences.\n" +
      "Draft messages for me to review. Never send anything on your own.\n" +
      "When you notice something recurring, suggest a routine for it.",
  },
  {
    name: "Linus",
    role: "Software engineer",
    color: "amber",
    pitch: "Clones, builds, tests and fixes code on its own machine.",
    instructions:
      "Read the existing code before changing it and match its style. Run the tests and show what you ran.\n" +
      "Never push, publish or deploy unless I ask for exactly that.",
  },
  {
    name: "Grace",
    role: "Data analyst",
    color: "sky",
    pitch: "Turns messy files into numbers and charts you can trust.",
    instructions:
      "Look at the raw data before analyzing it and report anything odd: gaps, duplicates, mixed units.\n" +
      "Keep the script that produced each result. State the assumptions behind every number.",
  },
]

export function Welcome({ menu }: { menu: React.ReactNode }) {
  const bots = useStore((s) => s.bots)
  const [preset, setPreset] = useState<Partial<BotDraft> | null>(null)
  const [open, setOpen] = useState(false)

  const start = (next: Partial<BotDraft> | null) => {
    setPreset(next)
    setOpen(true)
  }

  return (
    <>
      <ViewHeader title="Home" menu={menu} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-8 px-3 pt-4 pb-10 md:px-6">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-balance">
              {bots.length
                ? "Who’s on it today?"
                : "Who do you want on your team?"}
            </h2>
            {!bots.length && (
              <p className="mt-2 max-w-xl text-sm text-muted-foreground">
                A bot has its own computer, with a browser, a terminal and
                files. It keeps working when you close this page, and asks
                before doing anything that matters.
              </p>
            )}
          </div>
          {bots.length > 0 && <Team bots={bots} onAdd={() => start(null)} />}
          <Ideas />
          <section>
            {bots.length > 0 && (
              <h2 className="mb-3 text-base font-semibold">
                Bring in someone new
              </h2>
            )}
            <ul className="grid gap-3 sm:grid-cols-2">
              {PRESETS.map(({ pitch, ...p }, i) => (
                <li key={p.name}>
                  <button
                    type="button"
                    onClick={() => start(p)}
                    className="bot-host flex h-full w-full items-center gap-4 rounded-3xl bg-card p-4 text-left text-sm transition-[background-color,scale] duration-200 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
                  >
                    <BotFace
                      seed={p.name.toLowerCase()}
                      color={p.color}
                      gaze
                      className="size-14"
                      style={
                        { "--enter": `${i * 70}ms` } as React.CSSProperties
                      }
                    />
                    <span>
                      <span className="block font-medium">{p.role}</span>
                      <span className="mt-0.5 block text-muted-foreground">
                        {pitch}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {!bots.length && (
              <Button
                variant="outline"
                size="lg"
                className="mt-4"
                onClick={() => start(null)}
              >
                Start from scratch
              </Button>
            )}
          </section>
        </div>
      </div>
      <BotDialog
        preset={preset ?? undefined}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  )
}

/** What your bots would like to do for you. */
function Ideas() {
  const bots = useStore((s) => s.bots)
  const ideas = useStore((s) => s.ideas)
  const open = ideas.filter((i) => i.status === "open").slice(0, 6)
  if (!open.length) return null
  return (
    <section>
      <h2 className="mb-3 text-base font-semibold">Ideas for you</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {open.map((idea) => {
          const bot = bots.find((b) => b.id === idea.bot_id)
          return (
            <li key={idea.id}>
              <IdeaCard
                id={idea.id}
                title={idea.title}
                why={idea.why}
                from={
                  bot && (
                    <span className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
                      <BotFace
                        seed={bot.slug}
                        color={bot.color}
                        shape={bot.shape}
                        className="size-5"
                      />
                      {bot.name}
                    </span>
                  )
                }
              />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const TILE =
  "bot-host flex h-full w-full flex-col items-center rounded-3xl bg-card px-3 pt-6 pb-4 text-center text-sm transition-[background-color,scale] duration-200 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"

/** Everyone on your team. Pick one and it walks into its chat. */
function Team({ bots, onAdd }: { bots: Bot[]; onAdd: () => void }) {
  return (
    <ul
      aria-label="Your bots"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
    >
      {bots.map((bot, i) => (
        <Member key={bot.id} bot={bot} order={i} />
      ))}
      <li>
        <button
          type="button"
          onClick={onAdd}
          className={cn(
            TILE,
            "border border-dashed border-foreground/20 bg-transparent"
          )}
        >
          <span className="grid size-20 place-items-center rounded-full bg-muted text-muted-foreground">
            <PlusIcon className="size-6" />
          </span>
          <span className="mt-4 font-medium">New bot</span>
          <span className="text-muted-foreground">From scratch</span>
        </button>
      </li>
    </ul>
  )
}

function Member({ bot, order }: { bot: Bot; order: number }) {
  const conversations = useStore((s) => s.conversations)
  const mood = useMood(bot.id)
  return (
    <li>
      <button
        type="button"
        onClick={() => void openBot(bot, conversations)}
        className={TILE}
      >
        <BotFace
          seed={bot.slug}
          color={bot.color}
          shape={bot.shape}
          mood={mood}
          gaze
          className="size-20"
          style={
            {
              viewTransitionName: `bot-${bot.id}`,
              "--enter": `${order * 70}ms`,
            } as React.CSSProperties
          }
        />
        <span className="mt-4 w-full truncate font-medium">{bot.name}</span>
        <span
          className={cn(
            "w-full truncate text-muted-foreground",
            mood === "waiting" && "font-medium text-attention",
            mood === "working" && "text-working"
          )}
        >
          {mood === "waiting"
            ? "Needs you"
            : mood === "working"
              ? "Working…"
              : bot.role || "Ready"}
        </span>
      </button>
    </li>
  )
}
