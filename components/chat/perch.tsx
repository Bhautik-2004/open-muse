"use client"

import { useEffect, useState } from "react"

import { BotFace } from "@/components/bot-face"
import { describeRunning } from "@/components/chat/tool-names"
import { duration } from "@/lib/format"
import { useMood, useStore } from "@/lib/store"
import type { Bot, Message } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Width of one bot on the ledge. Approval bubbles use it to point at whoever is asking. */
export const PERCH = 60

/** The chat's bots, peeking over the message box. They read along as you type and rise when they have work. */
export function Perch(props: {
  bots: Bot[]
  conversation: string
  /** The message being worked on, if any. */
  message?: Message
  draft: string
}) {
  const { bots, conversation, message, draft } = props
  return (
    <div className="pointer-events-none flex h-11 items-end pl-4">
      {bots.map((bot, i) => (
        <Peeker
          key={bot.id}
          bot={bot}
          conversation={conversation}
          lead={i === 0}
          busy={message?.bot_id === bot.id}
          draft={draft}
        />
      ))}
      {message && <LiveStatus key={message.id} message={message} />}
    </div>
  )
}

function Peeker(props: {
  bot: Bot
  conversation: string
  lead: boolean
  busy: boolean
  draft: string
}) {
  const { bot, draft } = props
  const mood = useMood(bot.id, props.conversation)
  // A group is busy as a whole; only the one holding the task looks it.
  const shown = mood === "working" && !props.busy ? "idle" : mood
  const line = draft.split("\n").at(-1)!.length
  return (
    <span className="relative h-11" style={{ width: PERCH }} aria-hidden>
      <BotFace
        seed={bot.slug}
        color={bot.color}
        shape={bot.shape}
        mood={shown}
        gaze={!draft}
        className={cn(
          "absolute top-0 left-1 size-13 transition-transform duration-500 ease-(--spring)",
          shown === "waiting"
            ? "-translate-y-1"
            : shown === "working"
              ? "-translate-y-2"
              : props.lead
                ? "translate-y-0"
                : "translate-y-4"
        )}
        style={
          {
            viewTransitionName: `bot-${bot.id}`,
            ...(draft && {
              "--look-x": Math.min(line / 45, 1) * 1.6 - 0.6,
              "--look-y": 0.9,
            }),
          } as React.CSSProperties
        }
      />
      {["left-1.5", "left-10"].map((side, i) => (
        <span
          key={side}
          style={{ background: `var(--bot-${bot.color}, var(--bot-teal))` }}
          className={cn(
            "absolute -bottom-1.5 z-20 h-2.5 w-3.5 rounded-full ring-1 ring-black/10 transition-transform duration-500 ease-(--spring)",
            side,
            i === 1 && shown === "waiting" && "bot-wave"
          )}
        />
      ))}
    </span>
  )
}

/** Always says what is happening and for how long, so a slow model never looks like a frozen one. */
function LiveStatus({ message }: { message: Message }) {
  const skew = useStore((s) => s.skew)
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => clearInterval(timer)
  }, [])
  const tools = message.parts.filter((p) => p.type === "tool")
  const waiting = tools.some((p) => p.status === "waiting")
  const tool = tools.findLast((p) => p.status === "running")
  const label = waiting
    ? "Waiting for you"
    : tool
      ? describeRunning(tool)
      : (message.activity ?? "Thinking")
  return (
    <p className="mb-2 ml-2 flex min-w-0 items-baseline gap-2 text-sm">
      <span role="status" className="min-w-0 overflow-hidden">
        {/* Keyed, so each new step slides in over the last. */}
        <span key={label} className="status-in block truncate font-medium">
          {label}…
        </span>
      </span>
      {/* Not announced: a screen reader would read every tick. */}
      <span aria-hidden className="shrink-0 text-muted-foreground tabular-nums">
        {duration(now + skew - message.created)}
      </span>
    </p>
  )
}
