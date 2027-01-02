"use client"

import { useEffect, useState } from "react"

import { describeRunning } from "@/components/chat/tool-names"
import { duration } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Message } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Always says what is happening and for how long, so a slow model never looks like a frozen one. */
export function LiveStatus({ message }: { message: Message }) {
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
    <span className="flex min-w-0 items-baseline gap-2">
      <span role="status" className="min-w-0 overflow-hidden">
        {/* Keyed, so each new step slides in over the last. */}
        <span
          key={label}
          className={cn(
            "status-in block truncate",
            waiting ? "text-attention" : "text-working"
          )}
        >
          {label}…
        </span>
      </span>
      {/* Not announced: a screen reader would read every tick. */}
      <span aria-hidden className="shrink-0 font-normal tabular-nums">
        {duration(now + skew - message.created)}
      </span>
    </span>
  )
}
