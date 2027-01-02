"use client"

import {
  CheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  ExternalLinkIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  PencilLineIcon,
  RefreshCwIcon,
  RepeatIcon,
  VideoIcon,
  XIcon,
} from "lucide-react"
import { Fragment, useEffect, useState } from "react"

import {
  act,
  Outcome,
  Shell,
  useBusy,
  type CardProps,
} from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { clashes, dayText, gaps, gapText, timeText } from "@/lib/cards"
import { ago } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { CardPart, DayEvent, MailThread, Task } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Does things in the service, and shows its question when it wants them confirmed first. */
export function useService(message: string, card: CardPart, service: string) {
  const [busy, run] = useBusy()
  const [asked, setAsked] = useState<{
    action: string
    more: object
    question: string
  } | null>(null)
  const send = (
    action: string,
    more: object = {},
    done?: () => void,
    name = action
  ) =>
    run(name, async () => {
      const result = await act<{ confirm?: string }>(
        message,
        card,
        action,
        more
      )
      if (!result) return
      setAsked(
        result.confirm ? { action, more, question: result.confirm } : null
      )
      if (!result.confirm) done?.()
    })
  const question = asked && (
    <div
      role="alert"
      className="mt-3 space-y-3 rounded-2xl bg-attention/10 p-3"
    >
      <p className="font-medium">{service} asks you to confirm</p>
      <p className="max-h-60 overflow-y-auto wrap-anywhere whitespace-pre-wrap text-muted-foreground">
        {asked.question}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!!busy}
          onClick={() =>
            send(asked.action, { ...asked.more, confirmed: asked.question })
          }
        >
          Go ahead
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setAsked(null)}>
          Go back
        </Button>
      </div>
    </div>
  )
  return { busy, send, question }
}

function Corner({
  busy,
  refresh,
  children,
}: {
  busy: string
  refresh?: () => void
  children?: React.ReactNode
}) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      {children}
      {refresh && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Get the latest"
          title="Get the latest"
          disabled={!!busy}
          onClick={refresh}
        >
          <RefreshCwIcon
            className={cn(busy === "refresh" && "motion-safe:animate-spin")}
          />
        </Button>
      )}
    </span>
  )
}

function Out({ url, label }: { url: string; label: string }) {
  if (!url) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      nativeButton={false}
      render={<a href={url} target="_blank" rel="noreferrer noopener" />}
    >
      <ExternalLinkIcon />
      {label}
    </Button>
  )
}

// --- GitHub

const CHECKS = {
  failed: { icon: XIcon, tone: "text-destructive" },
  running: { icon: CircleDashedIcon, tone: "text-attention" },
  passed: { icon: CheckIcon, tone: "text-good" },
  skipped: { icon: CircleSlashIcon, tone: "text-muted-foreground" },
} as const

const WAYS = [
  ["merge", "Merge commit"],
  ["squash", "Squash"],
  ["rebase", "Rebase"],
] as const

export function PullCard({ card, message }: CardProps<"pull">) {
  const { busy, send, question } = useService(message, card, "GitHub")
  const [open, setOpen] = useState<"merge" | "close" | "comment" | null>(null)
  const [comment, setComment] = useState("")
  const [commented, setCommented] = useState(false)
  const [all, setAll] = useState(false)
  const { status, draft, checks } = card
  const live = status === "open"
  const count = (state: keyof typeof CHECKS) =>
    checks?.filter((c) => c.state === state).length ?? 0
  const failed = count("failed")
  const against = card.reviews?.filter((r) => !r.approved) ?? []
  const approved = card.reviews?.filter((r) => r.approved) ?? []
  const conflict = card.merge === "dirty"
  const stuck = live && (failed > 0 || conflict || against.length > 0)
  const look =
    status === "merged"
      ? { icon: GitMergeIcon, label: "Merged", tone: "bg-primary/12" }
      : status === "closed"
        ? {
            icon: GitPullRequestClosedIcon,
            label: "Closed",
            tone: "bg-destructive/10 text-destructive",
          }
        : draft
          ? {
              icon: GitPullRequestDraftIcon,
              label: "Draft",
              tone: "bg-muted text-muted-foreground",
            }
          : {
              icon: GitPullRequestIcon,
              label: "Open",
              tone: "bg-good/12 text-good",
            }
  const listed = all
    ? checks
    : checks?.filter((c) => c.state === "failed").slice(0, 4)
  const close = () => setOpen(null)

  return (
    <Shell
      title={card.title}
      actions={<Corner busy={busy} refresh={() => send("refresh")} />}
    >
      <p className="-mt-2 mb-3 wrap-anywhere text-muted-foreground">
        {card.repo} #{card.number}
        {card.author && ` by ${card.author}`}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
            look.tone
          )}
        >
          <look.icon aria-hidden className="size-3.5" />
          {look.label}
        </span>
        <span className="tabular-nums">
          <span className="text-good">+{card.added}</span>{" "}
          <span className="text-destructive">−{card.removed}</span>{" "}
          <span className="text-muted-foreground">
            in {card.files} {card.files === 1 ? "file" : "files"}
          </span>
        </span>
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {card.head} → {card.base}
        </span>
      </div>

      <div className="mt-3 space-y-2 rounded-2xl bg-muted p-3">
        {!checks ? (
          <p className="text-muted-foreground">The checks could not be read.</p>
        ) : !checks.length ? (
          <p className="text-muted-foreground">No checks run on this.</p>
        ) : (
          <>
            <button
              type="button"
              aria-expanded={all}
              onClick={() => setAll(!all)}
              className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              {(["failed", "running", "passed"] as const).map((state) => {
                const { icon: Icon, tone } = CHECKS[state]
                return count(state) ? (
                  <span
                    key={state}
                    className={cn(
                      "inline-flex items-center gap-1 font-medium",
                      tone
                    )}
                  >
                    <Icon aria-hidden className="size-3.5" />
                    {count(state)} {state}
                  </span>
                ) : null
              })}
              <span className="ml-auto text-xs text-muted-foreground">
                {all ? "Show less" : "All checks"}
              </span>
            </button>
            {!!listed?.length && (
              <ul className="max-h-60 space-y-1 overflow-y-auto">
                {listed.map((c, i) => {
                  const { icon: Icon, tone } = CHECKS[c.state]
                  return (
                    <li key={i} className="flex items-center gap-2">
                      <Icon
                        aria-hidden
                        className={cn("size-3.5 shrink-0", tone)}
                      />
                      <span className="sr-only">{c.state}: </span>
                      {c.url ? (
                        <a
                          href={c.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="min-w-0 truncate underline-offset-3 hover:underline"
                        >
                          {c.name}
                        </a>
                      ) : (
                        <span className="min-w-0 truncate">{c.name}</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
        {conflict && live && (
          <p className="text-destructive">It conflicts with {card.base}.</p>
        )}
        {approved.length > 0 && (
          <p>Approved by {approved.map((r) => r.who).join(", ")}</p>
        )}
        {against.length > 0 && (
          <p className="text-attention">
            {against.map((r) => r.who).join(", ")} asked for changes
          </p>
        )}
        {live && card.waiting.length > 0 && (
          <p className="text-muted-foreground">
            Waiting for {card.waiting.join(", ")} to review
          </p>
        )}
      </div>

      {open === "merge" && live && (
        <div className="mt-3 space-y-3 rounded-2xl bg-attention/10 p-3">
          <p>
            <span className="font-medium">
              Merge into {card.base}? Choose how.
            </span>
            {stuck &&
              ` ${failed ? `${failed} ${failed === 1 ? "check" : "checks"} failed.` : "Changes were asked for."}`}
          </p>
          <div className="flex flex-wrap gap-2">
            {WAYS.map(([choice, label]) => (
              <Button
                key={choice}
                size="sm"
                variant={choice === "merge" ? "default" : "secondary"}
                disabled={!!busy}
                onClick={() => send("merge", { choice }, close)}
              >
                {label}
              </Button>
            ))}
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {open === "close" && live && (
        <div className="mt-3 space-y-3 rounded-2xl bg-attention/10 p-3">
          <p className="font-medium">Close this without merging it?</p>
          <div className="flex gap-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={!!busy}
              onClick={() => send("close", {}, close)}
            >
              Close it
            </Button>
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {open === "comment" && (
        <div className="mt-3 space-y-2">
          <Textarea
            autoFocus
            aria-label="Your comment"
            placeholder="Posted as you"
            className="max-h-60 min-h-20"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!!busy || !comment.trim()}
              onClick={() =>
                send("comment", { body: comment }, () => {
                  setComment("")
                  setCommented(true)
                  close()
                })
              }
            >
              {busy === "comment" ? "Posting" : "Post comment"}
            </Button>
            <Button variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {question}
      {!open && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {live && (
            <Button
              size="sm"
              variant={stuck ? "secondary" : "default"}
              disabled={!!busy || draft || conflict || card.merge === "blocked"}
              onClick={() => setOpen("merge")}
            >
              <GitMergeIcon />
              Merge
            </Button>
          )}
          {stuck && (
            <Button size="sm" disabled={!!busy} onClick={() => send("ask")}>
              Ask to fix it
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setOpen("comment")}
          >
            Comment
          </Button>
          {live && (
            <Button variant="ghost" size="sm" onClick={() => setOpen("close")}>
              Close
            </Button>
          )}
          <Out url={card.url} label="GitHub" />
        </div>
      )}
      {live && card.merge === "blocked" && (
        <p className="mt-3 text-xs text-muted-foreground">
          The repository’s rules do not let it be merged yet.
        </p>
      )}
      {commented && (
        <div className="mt-3">
          <Outcome>Your comment is posted.</Outcome>
        </div>
      )}
    </Shell>
  )
}

// --- Gmail

const GROUPS = [
  ["reply", "Needs a reply"],
  ["read", "Worth reading"],
  ["later", "Can wait"],
] as const

function Tick({
  on,
  label,
  disabled,
  tone = "",
  onClick,
}: {
  on: boolean
  label: string
  disabled?: boolean
  tone?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "relative mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 outline-none after:absolute after:-inset-2 hover:not-disabled:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
        on
          ? "border-good bg-good text-card"
          : tone || "border-muted-foreground/50"
      )}
    >
      {on && <CheckIcon aria-hidden className="size-3" strokeWidth={3} />}
    </button>
  )
}

export function InboxCard({ card, message }: CardProps<"inbox">) {
  const { busy, send } = useService(message, card, "Gmail")
  const { done } = card.state
  const left = card.threads.filter((t) => !done.includes(t.id)).length
  const row = (t: MailThread) => {
    const ticked = done.includes(t.id)
    return (
      <li key={t.id} className="flex gap-3 py-2.5">
        <Tick
          on={ticked}
          label={`Handled: ${t.subject}`}
          disabled={!!busy}
          onClick={() => send("tick", { item: t.id, done: !ticked })}
        />
        <div className={cn("min-w-0 flex-1", ticked && "opacity-50")}>
          <div className="flex items-baseline gap-2">
            <span
              title={t.address}
              className={cn(
                "min-w-0 truncate",
                t.unread ? "font-semibold" : "font-medium"
              )}
            >
              {t.name || t.address}
            </span>
            {t.count > 1 && (
              <span className="text-xs text-muted-foreground">{t.count}</span>
            )}
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">
              {t.date && ago(Date.parse(t.date) / 1000)}
            </span>
          </div>
          <p className={cn("truncate", ticked && "line-through")}>
            {t.url ? (
              <a
                href={t.url}
                target="_blank"
                rel="noreferrer noopener"
                className="underline-offset-3 hover:underline"
              >
                {t.subject}
              </a>
            ) : (
              t.subject
            )}
          </p>
          <p
            className={cn(
              "text-muted-foreground",
              t.note ? "wrap-anywhere" : "truncate"
            )}
          >
            {t.note || t.snippet}
          </p>
          {t.group === "reply" && !ticked && (
            <Button
              variant="secondary"
              size="sm"
              className="mt-2"
              disabled={!!busy}
              onClick={() =>
                send("ask", { item: t.id }, undefined, `ask-${t.id}`)
              }
            >
              <PencilLineIcon />
              Draft a reply
            </Button>
          )}
        </div>
      </li>
    )
  }
  return (
    <Shell
      title={card.title}
      actions={
        <Corner busy={busy}>{left ? `${left} left` : "All done"}</Corner>
      }
    >
      <div className="space-y-4">
        {GROUPS.map(([group, label]) => {
          const here = card.threads.filter((t) => t.group === group)
          return here.length ? (
            <section key={group}>
              <h4
                className={cn(
                  "text-xs font-medium",
                  group === "reply" ? "text-attention" : "text-muted-foreground"
                )}
              >
                {label}
              </h4>
              <ul className="divide-y">{here.map(row)}</ul>
            </section>
          ) : null
        })}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Ticks stay on this card. Your mailbox does not change.
      </p>
    </Shell>
  )
}

// --- Google Calendar

const ANSWERS = [
  ["accepted", "Yes"],
  ["tentative", "Maybe"],
  ["declined", "No"],
] as const

/** The time on the user's clock, as the card writes times. */
function useNow(): string {
  const zone = useStore((s) => s.settings.timezone)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return new Date(now)
    .toLocaleString("sv-SE", { timeZone: zone })
    .slice(0, 16)
    .replace(" ", "T")
}

export function DayCard({ card, message }: CardProps<"day">) {
  const { busy, send, question } = useService(message, card, "Google Calendar")
  const now = useNow()
  const whole = card.events.filter((e) => e.all_day)
  const timed = card.events.filter((e) => !e.all_day)
  const clash = clashes(timed)
  const before = gaps(timed)
  const today = now.startsWith(card.date)
  return (
    <Shell
      title={dayText(card.date)}
      actions={<Corner busy={busy} refresh={() => send("refresh")} />}
    >
      {whole.length > 0 && (
        <ul className="mb-3 flex flex-wrap gap-1.5">
          {whole.map((e) => (
            <li
              key={e.id}
              className="rounded-full bg-muted px-2.5 py-1 text-xs"
            >
              {e.title}
            </li>
          ))}
        </ul>
      )}
      {!timed.length && (
        <p className="text-muted-foreground">
          {whole.length ? "No meetings." : "Nothing planned."}
        </p>
      )}
      <ol>
        {timed.map((e) => {
          const free = before.get(e.id) ?? 0
          return (
            <Fragment key={e.id + e.start}>
              {free >= 30 && (
                <li className="flex gap-3 py-1 text-xs text-good">
                  <span className="w-14 shrink-0" />
                  <span className="border-l-2 border-dashed border-good/50 py-1 pl-3">
                    {gapText(free)} free
                  </span>
                </li>
              )}
              <EventRow
                event={e}
                clash={clash.get(e.id)}
                past={today && e.end <= now}
                current={today && e.start <= now && now < e.end}
                busy={busy}
                answer={(choice) =>
                  send(
                    "respond",
                    { item: e.id, choice },
                    undefined,
                    `${e.id}-${choice}`
                  )
                }
              />
            </Fragment>
          )
        })}
      </ol>
      {question}
    </Shell>
  )
}

function EventRow({
  event: e,
  clash,
  past,
  current,
  busy,
  answer,
}: {
  event: DayEvent
  clash?: string
  past: boolean
  current: boolean
  busy: string
  answer: (choice: string) => void
}) {
  const declined = e.reply === "declined"
  return (
    <li className="flex gap-3 py-1">
      <span
        className={cn(
          "w-14 shrink-0 py-1.5 text-right text-xs leading-5 text-muted-foreground tabular-nums",
          current && "font-medium text-primary"
        )}
      >
        {timeText(e.start)}
        <span className="block">{current ? "Now" : timeText(e.end)}</span>
      </span>
      <div
        className={cn(
          "min-w-0 flex-1 rounded-r-xl border-l-2 border-foreground/30 bg-muted px-3 py-2",
          current && "border-primary",
          clash && "border-attention",
          (past || declined) && "opacity-55"
        )}
      >
        <div className="flex items-start gap-2">
          <p
            className={cn(
              "min-w-0 flex-1 font-medium wrap-anywhere",
              declined && "line-through"
            )}
          >
            {e.url ? (
              <a
                href={e.url}
                target="_blank"
                rel="noreferrer noopener"
                className="underline-offset-3 hover:underline"
              >
                {e.title}
              </a>
            ) : (
              e.title
            )}
          </p>
          {e.join && !past && !declined && (
            <Button
              variant={current ? "default" : "outline"}
              size="xs"
              nativeButton={false}
              render={
                <a href={e.join} target="_blank" rel="noreferrer noopener" />
              }
            >
              <VideoIcon />
              Join
            </Button>
          )}
        </div>
        {(e.where || e.people > 1) && (
          <p className="text-xs wrap-anywhere text-muted-foreground">
            {[e.where, e.people > 1 && `${e.people} people`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {clash && (
          <p className="text-xs text-attention">Clashes with {clash}</p>
        )}
        {e.reply && !e.series && !past && (
          <div
            role="group"
            aria-label={`Going to ${e.title}?`}
            className="mt-2 flex items-center gap-1"
          >
            <span className="mr-1 text-xs text-muted-foreground">Going?</span>
            {ANSWERS.map(([choice, label]) => (
              <Button
                key={choice}
                size="xs"
                variant={e.reply === choice ? "default" : "outline"}
                aria-pressed={e.reply === choice}
                disabled={!!busy}
                onClick={() => e.reply !== choice && answer(choice)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>
    </li>
  )
}

// --- Todoist

const PRIORITY: Record<number, string> = {
  1: "border-destructive",
  2: "border-attention",
  3: "border-primary",
}

export function TasksCard({ card, message }: CardProps<"tasks">) {
  const { busy, send, question } = useService(message, card, "Todoist")
  const { done } = card.state
  const left = card.tasks.filter((t) => !done[t.id]).length
  const groups = [
    ["Overdue", card.tasks.filter((t) => t.day < card.date)],
    ["Today", card.tasks.filter((t) => t.day >= card.date)],
  ] as const
  const row = (t: Task, late: boolean) => {
    const state = done[t.id]
    return (
      <li key={t.id} className="flex items-start gap-3 py-2">
        <Tick
          on={state === "done"}
          label={`Done: ${t.title}`}
          tone={PRIORITY[t.priority]}
          disabled={
            !!busy || state === "moved" || (state === "done" && t.recurring)
          }
          onClick={() => send("tick", { item: t.id, done: !state })}
        />
        <div className={cn("min-w-0 flex-1", state && "opacity-50")}>
          <p
            className={cn("wrap-anywhere", state === "done" && "line-through")}
          >
            {t.title}
          </p>
          {(late || t.time || t.recurring) && (
            <p
              className={cn(
                "flex items-center gap-1.5 text-xs",
                late ? "text-destructive" : "text-muted-foreground"
              )}
            >
              {late && dayText(t.day, "short")}
              {t.time && timeText(`${t.day}T${t.time}`)}
              {t.recurring && (
                <RepeatIcon aria-label="Repeats" className="size-3" />
              )}
            </p>
          )}
        </div>
        {state === "moved" ? (
          <span className="shrink-0 text-xs leading-6 text-muted-foreground">
            Moved to tomorrow
          </span>
        ) : (
          !state && (
            <Button
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              aria-label={`Move to tomorrow: ${t.title}`}
              disabled={!!busy}
              onClick={() =>
                send("move", { item: t.id }, undefined, `move-${t.id}`)
              }
            >
              Tomorrow
            </Button>
          )
        )}
      </li>
    )
  }
  return (
    <Shell
      title={`Tasks for ${dayText(card.date)}`}
      actions={
        <Corner busy={busy} refresh={() => send("refresh")}>
          {card.tasks.length > 0 && (left ? `${left} left` : "All done")}
        </Corner>
      }
    >
      {!card.tasks.length && (
        <p className="text-muted-foreground">Nothing is due.</p>
      )}
      <div className="space-y-3">
        {groups.map(([label, tasks]) =>
          tasks.length ? (
            <section key={label}>
              {groups[0][1].length > 0 && (
                <h4 className="text-xs font-medium text-muted-foreground">
                  {label}
                </h4>
              )}
              <ul className="divide-y">
                {tasks.map((t) => row(t, label === "Overdue"))}
              </ul>
            </section>
          ) : null
        )}
      </div>
      {card.more && (
        <p className="mt-2 text-xs text-muted-foreground">
          There are more in Todoist.
        </p>
      )}
      {question}
    </Shell>
  )
}
