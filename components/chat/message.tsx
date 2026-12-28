"use client"

import {
  CheckIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  CircleIcon,
  DownloadIcon,
  FileIcon,
  LoaderIcon,
  type LucideIcon,
} from "lucide-react"
import { memo, useContext, useState } from "react"

import { BotFace } from "@/components/bot-face"
import { Helpers } from "@/components/chat/helpers"
import { Markdown } from "@/components/chat/markdown"
import { describeTool } from "@/components/chat/tool-names"
import { Button } from "@/components/ui/button"
import { fileUrl, imageUrl } from "@/lib/api"
import { fileLabel, OpenFile } from "@/lib/files"
import { clock, duration } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Bot, Message, Part, ToolPart } from "@/lib/types"
import { cn } from "@/lib/utils"

type Block =
  | { kind: "tools"; parts: ToolPart[] }
  | { kind: "helpers"; part: ToolPart }
  | { kind: "part"; part: Exclude<Part, ToolPart> }

/** Consecutive tool calls read as one stretch of work. */
function group(parts: Part[]): Block[] {
  const blocks: Block[] = []
  for (const part of parts) {
    if (part.type === "tool") {
      if (part.name === "update_plan") continue // shown as the plan itself
      if (part.name === "delegate") {
        blocks.push({ kind: "helpers", part })
        continue
      }
      const last = blocks.at(-1)
      if (last?.kind === "tools") last.parts.push(part)
      else blocks.push({ kind: "tools", parts: [part] })
    } else if (part.type !== "text" || part.text.trim()) {
      blocks.push({ kind: "part", part })
    }
  }
  return blocks
}

export const MessageView = memo(function MessageView({
  message,
  bot,
}: {
  message: Message
  bot?: Bot
}) {
  const skew = useStore((s) => s.skew)
  // Only what arrives while you watch moves; history is simply there.
  const [fresh] = useState(
    () =>
      message.status === "running" ||
      Date.now() / 1000 + skew - message.created < 3
  )
  if (message.role === "user")
    return <UserMessage message={message} fresh={fresh} />
  if (message.role === "event") return <EventMessage message={message} />
  const running = message.status === "running"
  // Until there is something to show, the bot on the ledge speaks for itself.
  if (running && !message.parts.length) return null
  const blocks = group(message.parts)
  const waiting = message.parts.some(
    (p) => p.type === "tool" && p.status === "waiting"
  )
  const total = message.usage?.seconds
  return (
    <article
      className={cn("flex gap-3", fresh && "message-in")}
      aria-busy={running}
    >
      <BotFace
        seed={bot?.slug ?? "gone"}
        color={bot?.color ?? "teal"}
        mood={waiting ? "waiting" : running ? "working" : "idle"}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-3 text-[15px] leading-relaxed">
        <p className="mb-1 text-sm">
          <span className="font-heading text-base font-semibold">
            {bot?.name ?? "Removed bot"}
          </span>
          <span className="ml-2 text-xs text-muted-foreground tabular-nums">
            {clock(message.created)}
            {!running && total !== undefined && ` · took ${duration(total)}`}
          </span>
        </p>
        {blocks.map((block, i) =>
          block.kind === "tools" ? (
            <Work
              key={i}
              parts={block.parts}
              live={running && i === blocks.length - 1}
            />
          ) : block.kind === "helpers" ? (
            <Helpers key={i} part={block.part} bot={bot} live={running} />
          ) : (
            <PartView key={i} part={block.part} />
          )
        )}
        {(message.status === "stopped" || message.status === "interrupted") && (
          <p className="text-sm text-muted-foreground">
            {message.status === "stopped"
              ? "You stopped this."
              : "The server restarted while this was running."}
          </p>
        )}
      </div>
    </article>
  )
})

function UserMessage({ message, fresh }: { message: Message; fresh: boolean }) {
  return (
    <article
      className={cn("flex flex-col items-end gap-1.5", fresh && "message-sent")}
    >
      {message.parts.map((part, i) =>
        part.type === "text" ? (
          <p
            key={i}
            className="max-w-[85%] rounded-3xl rounded-br-md bg-primary px-4 py-2.5 text-[15px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-primary-foreground"
          >
            {part.text}
          </p>
        ) : part.type === "file" ? (
          <FileCard
            key={i}
            path={part.path}
            name={part.name}
            image={part.image}
          />
        ) : null
      )}
    </article>
  )
}

function EventMessage({ message }: { message: Message }) {
  const title =
    message.parts.find((p) => p.type === "routine")?.title ?? "Routine"
  const text = message.parts.find((p) => p.type === "text")?.text
  return (
    <details className="text-center text-xs text-muted-foreground">
      <summary className="cursor-pointer list-none hover:text-foreground">
        Routine “{title}” started at {clock(message.created)}
      </summary>
      <p className="mx-auto mt-2 max-w-md rounded-2xl bg-muted p-3 text-left text-sm whitespace-pre-wrap">
        {text}
      </p>
    </details>
  )
}

function PartView({ part }: { part: Exclude<Part, ToolPart> }) {
  switch (part.type) {
    case "text":
      return <Markdown text={part.text} />
    case "error":
      return (
        <p
          role="alert"
          className="rounded-2xl bg-destructive/8 px-4 py-3 text-sm wrap-anywhere whitespace-pre-wrap text-destructive"
        >
          {part.text}
        </p>
      )
    case "file":
      return <FileCard path={part.path} name={part.name} image={part.image} />
    case "plan":
      return (
        <ol className="space-y-1.5 rounded-2xl border px-4 py-3 text-sm">
          {part.steps.map((s, i) => {
            const Icon =
              {
                done: CheckIcon,
                active: CircleDashedIcon,
                pending: CircleIcon,
              }[s.status] ?? CircleIcon
            return (
              <li
                key={i}
                className={cn(
                  "flex gap-2.5",
                  s.status !== "active" && "text-muted-foreground"
                )}
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    s.status === "pending" && "opacity-40"
                  )}
                />
                <span className={cn(s.status === "active" && "font-medium")}>
                  {s.step}
                </span>
                <span className="sr-only">({s.status})</span>
              </li>
            )
          })}
        </ol>
      )
    default:
      return null
  }
}

export function FileCard({
  path,
  name,
  image,
}: {
  path: string
  name: string
  image?: string | null
}) {
  const picture = image
    ? imageUrl(image)
    : /\.(png|jpe?g|gif|webp)$/i.test(name)
      ? fileUrl(path)
      : null
  const open = useContext(OpenFile)
  return (
    <div className="w-72 max-w-full overflow-hidden rounded-2xl border bg-card text-sm">
      {picture && (
        <button
          type="button"
          onClick={() => open(path)}
          aria-label={`Open ${name}`}
          className="block w-full border-b outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- private files behind the session cookie */}
          <img
            src={picture}
            alt=""
            className="mx-auto max-h-72 max-w-full object-contain"
          />
        </button>
      )}
      <div className="flex items-center pr-2 hover:bg-muted/60">
        <button
          type="button"
          onClick={() => open(path)}
          aria-label={`Open ${name}`}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
        >
          <FileIcon className="size-5 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <span className="block truncate leading-tight font-medium">
              {name}
            </span>
            <span className="block text-xs text-muted-foreground">
              {fileLabel(name)}
            </span>
          </span>
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Download ${name}`}
          nativeButton={false}
          render={<a href={fileUrl(path, true)} download={name} />}
        >
          <DownloadIcon />
        </Button>
      </div>
    </div>
  )
}

function Work({ parts, live }: { parts: ToolPart[]; live: boolean }) {
  const [open, setOpen] = useState(false)
  const latest = parts[parts.length - 1]
  if (parts.length === 1) return <ToolRow part={latest} />
  const failed = parts.filter((p) => p.status === "error").length
  return (
    <div className="rounded-3xl bg-muted/60">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <ChevronRightIcon
          className={cn(
            "size-4 shrink-0 transition-transform",
            open && "rotate-90"
          )}
        />
        <span className="shrink-0">{parts.length} actions</span>
        {failed > 0 && <span className="shrink-0">({failed} failed)</span>}
        {live && !open && <Line part={latest} />}
      </button>
      {open && (
        <div className="relative space-y-0.5 px-1.5 pb-1.5 before:absolute before:top-3 before:bottom-6 before:left-[1.8rem] before:w-px before:bg-border">
          {parts.map((part) => (
            <ToolRow key={part.id} part={part} nested />
          ))}
        </div>
      )}
    </div>
  )
}

function Line({ part }: { part: ToolPart }) {
  const { label, target } = describeTool(part)
  return (
    <span className="min-w-0 flex-1 truncate">
      · {label} <span className="font-mono text-[0.92em]">{target}</span>
    </span>
  )
}

function ToolRow({ part, nested }: { part: ToolPart; nested?: boolean }) {
  const [open, setOpen] = useState(false)
  const { icon, label, target } = describeTool(part)
  const Icon: LucideIcon = part.status === "running" ? LoaderIcon : icon
  return (
    <div className={cn(!nested && "rounded-3xl bg-muted/60")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2.5 rounded-3xl px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <span
          className={cn(
            "relative grid size-7 shrink-0 place-items-center rounded-full transition-colors duration-300",
            part.status === "running" || part.status === "waiting"
              ? "bg-primary text-primary-foreground"
              : "bg-secondary text-muted-foreground"
          )}
        >
          <Icon
            className={cn(
              "size-3.5",
              part.status === "running" && "motion-safe:animate-spin"
            )}
          />
        </span>
        <span className="shrink-0">{label}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {target}
        </span>
        {part.seconds !== undefined && part.seconds >= 1 && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {duration(part.seconds)}
          </span>
        )}
        {part.status === "error" && (
          <span className="shrink-0 text-xs text-destructive">Failed</span>
        )}
        {part.status === "denied" && (
          <span className="shrink-0 text-xs text-muted-foreground">
            You denied this
          </span>
        )}
        {part.status === "waiting" && (
          <span className="shrink-0 text-xs text-attention">
            Waiting for you
          </span>
        )}
        {part.status === "stopped" && (
          <span className="shrink-0 text-xs text-muted-foreground">
            Stopped
          </span>
        )}
      </button>
      {!open && part.status === "running" && part.log?.length ? (
        <p className="truncate px-3 pb-2 pl-11.5 font-mono text-xs text-muted-foreground">
          {part.log.at(-1)}
        </p>
      ) : null}
      {open && (
        <div className="animate-in space-y-2 px-3 pt-1 pb-3 pl-11.5 duration-200 fade-in slide-in-from-top-1">
          <Code
            text={
              part.name === "shell"
                ? String(part.input.command)
                : JSON.stringify(part.input, null, 2)
            }
          />
          {part.log && <Code text={part.log.join("\n")} />}
          {part.image && (
            // eslint-disable-next-line @next/next/no-img-element -- private image behind the session cookie
            <img
              src={imageUrl(part.image)}
              alt="What the bot saw"
              className="max-h-96 rounded-xl border"
            />
          )}
          {part.output && <Code text={part.output} />}
        </div>
      )}
    </div>
  )
}

function Code({ text }: { text: string }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-xl bg-background/80 p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
      {text}
    </pre>
  )
}
