"use client"

import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { BotDialog, type BotDraft } from "@/components/bot-dialog"
import { BotFace } from "@/components/bot-face"
import { IdeaCard } from "@/components/chat/cards"
import { openBot } from "@/components/sidebar"
import { Button } from "@/components/ui/button"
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
      <header className="flex h-16 shrink-0 items-center gap-2 px-3 md:px-6">
        {menu}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-10">
        <div className="px-5 md:px-10">
          <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
            {bots.length
              ? "Who’s on it today?"
              : "Who do you want on your team?"}
          </h1>
          {!bots.length && (
            <p className="mt-4 max-w-xl text-muted-foreground">
              A bot has its own computer, with a browser, a terminal and files.
              It keeps working when you close this page, and asks before doing
              anything that matters.
            </p>
          )}
        </div>
        {bots.length > 0 && <Stage bots={bots} onAdd={() => start(null)} />}
        <Ideas />
        <section className="px-3 pt-10 md:px-8">
          {bots.length > 0 && (
            <h2 className="mb-3 px-2 text-xl font-semibold">
              Bring in someone new
            </h2>
          )}
          <ul className="grid gap-1 sm:grid-cols-2 xl:grid-cols-4">
            {PRESETS.map(({ pitch, ...p }, i) => (
              <li key={p.name}>
                <button
                  type="button"
                  onClick={() => start(p)}
                  className="bot-host flex h-full w-full items-start gap-4 rounded-3xl p-3 text-left transition-[background-color,scale] duration-200 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 active:scale-[0.98] xl:flex-col xl:p-4"
                >
                  <BotFace
                    seed={p.name.toLowerCase()}
                    color={p.color}
                    gaze
                    className={bots.length ? "size-14" : "size-14 xl:size-24"}
                    style={{ "--enter": `${i * 70}ms` } as React.CSSProperties}
                  />
                  <span className="text-sm">
                    <span className="font-heading text-lg leading-tight font-semibold">
                      {p.role}
                    </span>
                    <span className="mt-1 block text-muted-foreground">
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
              className="mt-4 ml-3"
              onClick={() => start(null)}
            >
              Start from scratch
            </Button>
          )}
        </section>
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
    <section className="px-5 pt-10 md:px-10">
      <h2 className="mb-3 text-xl font-semibold">Ideas for you</h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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

/** Everyone on your team, standing on the same floor. Pick one and it walks into its chat. */
function Stage({ bots, onAdd }: { bots: Bot[]; onAdd: () => void }) {
  const size = bots.length <= 3 ? 136 : bots.length <= 5 ? 108 : 84
  return (
    <section aria-label="Your bots" className="relative mt-8">
      <div
        aria-hidden
        className="absolute inset-x-0 bottom-0 h-28 bg-(--floor)"
      />
      <ul className="relative flex items-end gap-2 overflow-x-auto px-2 pt-10 pb-5 sm:gap-6 md:px-7">
        {bots.map((bot, i) => (
          <Performer key={bot.id} bot={bot} size={size} order={i} />
        ))}
        <li className="shrink-0">
          <button
            type="button"
            onClick={onAdd}
            className="group flex flex-col items-center rounded-3xl px-2 pt-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            style={{ width: size + 24 }}
          >
            <span
              className="grid place-items-center rounded-[34%] border-2 border-dashed border-foreground/35 text-muted-foreground transition-[border-color,color,scale] duration-200 group-hover:border-foreground group-hover:text-foreground group-active:scale-[0.96]"
              style={{ width: size, height: size }}
            >
              <PlusIcon className="size-7" />
            </span>
            <span className="mt-4 block font-heading text-lg leading-tight font-semibold">
              New bot
            </span>
            <span className="block whitespace-nowrap text-muted-foreground">
              From scratch
            </span>
          </button>
        </li>
      </ul>
    </section>
  )
}

function Performer(props: { bot: Bot; size: number; order: number }) {
  const { bot, size, order } = props
  const conversations = useStore((s) => s.conversations)
  const mood = useMood(bot.id)
  return (
    <li className="shrink-0">
      <button
        type="button"
        onClick={() => void openBot(bot, conversations)}
        className="bot-host flex flex-col items-center rounded-3xl px-2 pt-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        style={{ width: size + 24 }}
      >
        <span className="relative">
          <span
            aria-hidden
            className="absolute inset-x-2 -bottom-1.5 h-3 rounded-[50%] bg-black/20"
          />
          <BotFace
            seed={bot.slug}
            color={bot.color}
            shape={bot.shape}
            mood={mood}
            gaze
            style={
              {
                width: size,
                height: size,
                viewTransitionName: `bot-${bot.id}`,
                "--enter": `${order * 70}ms`,
              } as React.CSSProperties
            }
          />
        </span>
        <span className="mt-4 block w-full truncate font-heading text-lg leading-tight font-semibold">
          {bot.name}
        </span>
        <span
          className={cn(
            "block w-full truncate text-muted-foreground",
            mood === "waiting" && "font-medium text-attention"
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
