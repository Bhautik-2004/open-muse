"use client"

import { ChevronRightIcon } from "lucide-react"
import { useState } from "react"

import { BotFace } from "@/components/bot-face"
import { Markdown } from "@/components/chat/markdown"
import { describeRunning } from "@/components/chat/tool-names"
import { duration } from "@/lib/format"
import type { Bot, Helper, ToolPart } from "@/lib/types"
import { cn } from "@/lib/utils"

/** The subagents of a delegate call, each with its own face, so parallel work looks parallel. */
export function Helpers({
  part,
  bot,
  live,
}: {
  part: ToolPart
  bot?: Bot
  live: boolean
}) {
  const [reports, setReports] = useState(false)
  const tasks = Array.isArray(part.input.tasks) ? part.input.tasks : []
  const over = part.status !== "running" && part.status !== "waiting"
  const helpers: Partial<Helper>[] =
    part.helpers ?? tasks.map((task) => ({ task: String(task) }))
  const done = helpers.filter((h) => h.status === "done").length
  const busy = live && !over
  return (
    <section
      aria-label="Helpers"
      className="overflow-hidden rounded-3xl bg-muted/60 text-sm"
    >
      <p className="flex items-baseline gap-2 px-4 pt-3 pb-1">
        <span className="font-heading text-base font-semibold">
          {helpers.length === 1 ? "1 helper" : `${helpers.length} helpers`}
          {busy && helpers.length > 1 && " working in parallel"}
        </span>
        {part.helpers && busy && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {done} of {helpers.length} done
          </span>
        )}
      </p>
      <ul className="px-1.5 pb-1.5">
        {helpers.map((helper, i) => (
          <HelperRow
            key={i}
            helper={helper}
            seed={`${i}-${bot?.slug ?? "gone"}`}
            color={bot?.color ?? "teal"}
            order={i}
            over={!busy}
          />
        ))}
      </ul>
      {over && part.output && (
        <div className="border-t px-4 py-2.5">
          <button
            type="button"
            aria-expanded={reports}
            onClick={() => setReports(!reports)}
            className="text-xs font-medium outline-none hover:underline focus-visible:underline"
          >
            {reports ? "Hide their reports" : "Read their reports"}
          </button>
          {reports && (
            <div className="mt-2 max-h-96 overflow-y-auto">
              <Markdown text={part.output} />
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function HelperRow(props: {
  helper: Partial<Helper>
  seed: string
  color: string
  order: number
  /** Nothing is running any more, whatever was last reported. */
  over: boolean
}) {
  const { helper, over } = props
  const [open, setOpen] = useState(false)
  const going = helper.status === "running" || helper.status === "waiting"
  const status = over && going ? "stopped" : helper.status
  const doing = {
    running: helper.tool
      ? describeRunning({
          ...helper.tool,
          type: "tool",
          id: "",
          status: "running",
        })
      : "Getting started",
    waiting: "Waiting for you",
    done: "Done",
    error: "Failed",
    stopped: "Stopped",
    unknown: "",
  }[status ?? "unknown"]
  return (
    <li
      className="animate-in duration-300 fill-mode-backwards fade-in slide-in-from-bottom-2"
      style={{ animationDelay: `${props.order * 70}ms` }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-3 rounded-2xl px-2.5 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <BotFace
          seed={props.seed}
          color={props.color}
          mood={
            status === "waiting"
              ? "waiting"
              : status === "running" || (!status && !over)
                ? "working"
                : status === "stopped"
                  ? "asleep"
                  : "idle"
          }
          className="mt-0.5 size-7"
        />
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block leading-snug wrap-anywhere",
              open ? "whitespace-pre-wrap" : "line-clamp-1"
            )}
          >
            {helper.task}
          </span>
          {doing && (
            <span
              className={cn(
                "block truncate text-xs text-muted-foreground",
                status === "waiting" && "text-attention",
                status === "error" && "text-destructive"
              )}
            >
              {doing}
              {!!helper.steps &&
                ` · ${helper.steps} ${helper.steps === 1 ? "step" : "steps"}`}
              {helper.seconds !== undefined && ` · ${duration(helper.seconds)}`}
            </span>
          )}
        </span>
        <ChevronRightIcon
          className={cn(
            "mt-1 size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
      </button>
    </li>
  )
}
