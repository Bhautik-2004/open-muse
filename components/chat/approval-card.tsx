"use client"

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  GlobeIcon,
  HandIcon,
  ShieldQuestionMarkIcon,
  TerminalIcon,
} from "lucide-react"
import { useLayoutEffect, useRef, useState } from "react"

import { PERCH } from "@/components/chat/perch"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Approval, Bot, Message } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Everything waiting on you, one at a time, so a busy bot cannot bury the conversation. */
export function Approvals({
  approvals,
  bots,
  message,
  onTakeover,
}: {
  approvals: Approval[]
  /** The message being worked on, which knows if a helper is the one asking. */
  message?: Message
  bots: Bot[]
  onTakeover: () => void
}) {
  const [index, setIndex] = useState(0)
  const root = useRef<HTMLElement>(null)
  // Deciding removes a request from the list, which leaves the next one at the same index.
  const at = Math.min(index, approvals.length - 1)
  const approval = approvals[at]
  if (!approval) return null
  const count = approvals.length
  const helper = message?.parts
    .flatMap((p) => (p.type === "tool" ? (p.helpers ?? []) : []))
    .find((h) => h.approval === approval.id)
  const seat = Math.max(
    0,
    bots.findIndex((b) => b.id === approval.bot_id)
  )

  return (
    <section
      ref={root}
      tabIndex={-1}
      aria-label={count > 1 ? `${count} requests need you` : "A bot needs you"}
      className={cn(
        "bubble-in relative isolate mb-4 text-sm outline-none",
        count > 1 && "mt-4"
      )}
    >
      {count > 2 && (
        <span
          aria-hidden
          className="absolute inset-x-8 -top-3 -z-20 h-12 rounded-3xl border border-attention/25 bg-attention-soft"
        />
      )}
      {count > 1 && (
        <span
          aria-hidden
          className="absolute inset-x-4 -top-1.5 -z-10 h-12 rounded-3xl border border-attention/40 bg-attention-soft"
        />
      )}
      <div className="rounded-3xl border border-attention/60 bg-attention-soft p-4 shadow-[0_12px_32px_-16px_oklch(0_0_0/0.4)]">
        <ApprovalCard
          key={approval.id}
          approval={approval}
          helper={helper?.task}
          onTakeover={onTakeover}
          onDecided={() => root.current?.focus()}
        >
          {count > 1 && (
            <div className="-mt-1 -mr-1 flex shrink-0 items-center text-xs text-muted-foreground">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Previous request"
                disabled={at === 0}
                onClick={() => setIndex(at - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="min-w-10 text-center tabular-nums">
                {at + 1} of {count}
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Next request"
                disabled={at === count - 1}
                onClick={() => setIndex(at + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          )}
        </ApprovalCard>
      </div>
      <span
        aria-hidden
        className="absolute -bottom-2 size-4 rotate-45 rounded-br-sm border-r border-b border-attention/60 bg-attention-soft transition-[left] duration-300"
        style={{ left: 16 + seat * PERCH + 20 }}
      />
    </section>
  )
}

function ApprovalCard({
  approval,
  helper,
  onTakeover,
  onDecided,
  children,
}: {
  approval: Approval
  /** The task of the helper that asks, if it is one. */
  helper?: string
  onTakeover: () => void
  onDecided: () => void
  children?: React.ReactNode
}) {
  const bot = useStore((s) => s.bots.find((b) => b.id === approval.bot_id))
  const held = useStore((s) => s.control)
  const local = useStore((s) => s.local)
  const [denying, setDenying] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const name = bot?.name ?? "A bot"
  const takeover = approval.kind === "takeover"
  const Icon = takeover
    ? HandIcon
    : approval.tool === "shell"
      ? TerminalIcon
      : approval.tool.startsWith("browser")
        ? GlobeIcon
        : ShieldQuestionMarkIcon

  // The next request appears under the pointer, so a double click must not approve it unseen.
  const shownAt = useRef(0)
  useLayoutEffect(() => {
    shownAt.current = performance.now()
  }, [])

  async function decide(approved: boolean, always = false) {
    if (performance.now() - shownAt.current < 500) return
    setBusy(true)
    onDecided()
    await attempt(
      api(`/approvals/${approval.id}`, "POST", { approved, always, note })
    )
    setBusy(false)
  }

  async function takeControl() {
    if (
      await attempt(
        api("/computer/control", "POST", { held: true }).then(() => true)
      )
    )
      onTakeover()
  }

  return (
    <div className="animate-in duration-200 fade-in">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-attention/15 text-attention">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-heading text-base leading-snug font-semibold wrap-anywhere">
            {takeover ? `${name} needs you at the computer` : approval.title}
          </p>
          <p className="text-xs wrap-anywhere text-muted-foreground">
            {takeover
              ? approval.title
              : helper
                ? `${name}’s helper is asking`
                : `${name} is asking`}
            {local &&
              approval.tool === "shell" &&
              " · Runs on this computer as you, without a sandbox"}
          </p>
        </div>
        {children}
      </div>
      {helper && (
        <p className="mt-2 truncate text-xs text-muted-foreground">
          For: {helper}
        </p>
      )}
      {approval.reason && (
        <p className="mt-2 wrap-anywhere text-muted-foreground">
          {approval.reason}
        </p>
      )}
      <Detail detail={approval.detail} />
      {denying ? (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void decide(false)
          }}
        >
          <Input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What should it do instead? (optional)"
            aria-label="What should it do instead?"
            className="min-w-48 flex-1 bg-muted"
          />
          <Button type="submit" variant="destructive" disabled={busy}>
            {takeover ? "Decline" : "Deny"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setDenying(false)}
          >
            Back
          </Button>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {takeover ? (
            held ? (
              <Button onClick={() => decide(true)} disabled={busy}>
                I’m done, continue
              </Button>
            ) : (
              <Button onClick={takeControl}>Take control</Button>
            )
          ) : (
            <>
              <Button onClick={() => decide(true)} disabled={busy}>
                Allow once
              </Button>
              {approval.rule_key && (
                <Button
                  variant="outline"
                  onClick={() => decide(true, true)}
                  disabled={busy}
                >
                  Always allow this
                </Button>
              )}
            </>
          )}
          <Button
            variant="ghost"
            onClick={() => setDenying(true)}
            disabled={busy}
          >
            {takeover ? "Decline" : "Deny"}
          </Button>
        </div>
      )}
    </div>
  )
}

function Detail({ detail }: { detail: Record<string, unknown> }) {
  if (typeof detail.command === "string")
    return (
      <Fold>
        <pre className="font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {detail.command}
        </pre>
      </Fold>
    )
  const entries = Object.entries(detail).filter(
    ([, v]) => v !== "" && v !== null
  )
  if (!entries.length) return null
  return (
    <Fold>
      <dl className="space-y-1.5 text-xs">
        {entries.map(([key, value]) => (
          <div key={key} className="grid grid-cols-[6rem_1fr] gap-2">
            <dt className="truncate text-muted-foreground">
              {key.replaceAll("_", " ")}
            </dt>
            <dd className="font-mono wrap-anywhere whitespace-pre-wrap">
              {typeof value === "string"
                ? value
                : JSON.stringify(value, null, 1)}
            </dd>
          </div>
        ))}
      </dl>
    </Fold>
  )
}

/** Shows the start of something long, and always says when there is more to read before deciding. */
function Fold({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const el = box.current!
    const watch = new ResizeObserver(() =>
      setLong(el.firstElementChild!.scrollHeight > 128)
    )
    watch.observe(el.firstElementChild!)
    return () => watch.disconnect()
  }, [])
  return (
    <div className="mt-3 overflow-hidden rounded-2xl bg-muted">
      <div
        ref={box}
        tabIndex={open ? 0 : undefined}
        className={cn(
          "px-3.5 py-3",
          open ? "max-h-[45svh] overflow-y-auto" : "max-h-32 overflow-hidden",
          long &&
            !open &&
            "mask-[linear-gradient(to_bottom,black_60%,transparent)]"
        )}
      >
        {children}
      </div>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="w-full px-3.5 pt-1 pb-2.5 text-left text-xs font-medium outline-none hover:underline focus-visible:underline"
        >
          {open ? "Show less" : "There’s more. Show all of it"}
        </button>
      )}
    </div>
  )
}
