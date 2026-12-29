"use client"

import { PencilIcon, Trash2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { BotFace } from "@/components/bot-face"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useFetch } from "@/hooks/use-fetch"
import { api, attempt } from "@/lib/api"
import { AUTONOMY, CHECKINS, dateTime } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Bot } from "@/lib/types"

/** Without a bot_id it is about the user, and every bot knows it. */
type Memory = { id: string; bot_id: string; content: string }
type Rule = { id: string; tool: string; title: string; rule_key: string }

export function About({ bot, onEdit }: { bot: Bot; onEdit?: () => void }) {
  const busy = useStore((s) => s.running.length)
  const memories = useFetch<Memory[]>(`/bots/${bot.id}/memories`)
  const rules = useFetch<Rule[]>(`/bots/${bot.id}/rules`)
  const [draft, setDraft] = useState("")
  const [shared, setShared] = useState(false)
  const [editing, setEditing] = useState<Memory | null>(null)
  const { reload: reloadMemories } = memories
  const { reload: reloadRules } = rules

  // Bots save memories while they work, so look again whenever one starts or finishes.
  useEffect(() => {
    reloadMemories()
    reloadRules()
  }, [busy, reloadMemories, reloadRules])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!draft.trim()) return
    const done = editing
      ? await attempt(
          api(`/memories/${editing.id}`, "PUT", { content: draft }).then(
            () => true
          )
        )
      : await attempt(
          api(`/bots/${bot.id}/memories`, "POST", {
            content: draft,
            shared,
          }).then(() => true)
        )
    if (!done) return
    setDraft("")
    setEditing(null)
    reloadMemories()
  }

  return (
    <section className="space-y-6 border-b p-4 last:border-0">
      <div className="flex items-center gap-3">
        <BotFace
          seed={bot.slug}
          color={bot.color}
          shape={bot.shape}
          className="size-10"
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{bot.name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {bot.role || AUTONOMY[bot.autonomy].hint}
          </p>
        </div>
        {onEdit && (
          <Button variant="outline" onClick={onEdit}>
            Edit
          </Button>
        )}
      </div>
      <div>
        <h2 className="mb-2 text-sm font-medium">What {bot.name} remembers</h2>
        <ul className="mb-2 space-y-0.5">
          {memories.data?.map((m) => (
            <li
              key={m.id}
              className="flex items-start gap-1 rounded-xl py-0.5 pl-2 text-sm hover:bg-muted/60"
            >
              <span className="min-w-0 flex-1 py-1 wrap-anywhere">
                {m.content}
                {!m.bot_id && (
                  <span className="ml-1.5 text-xs whitespace-nowrap text-muted-foreground">
                    All bots
                  </span>
                )}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Edit memory"
                onClick={() => {
                  setEditing(m)
                  setDraft(m.content)
                }}
              >
                <PencilIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete memory"
                onClick={async () => {
                  await attempt(api(`/memories/${m.id}`, "DELETE"))
                  reloadMemories()
                }}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
          {memories.data?.length === 0 && (
            <li className="text-sm text-muted-foreground">
              Nothing yet. It saves lasting facts as you work together.
            </li>
          )}
        </ul>
        <form onSubmit={save} className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add something it should know"
            aria-label="Memory"
          />
          <Button type="submit" variant="outline" disabled={!draft.trim()}>
            {editing ? "Save" : "Add"}
          </Button>
        </form>
        {!editing && draft.trim() && (
          <label className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              className="accent-foreground"
              checked={shared}
              onChange={(e) => setShared(e.target.checked)}
            />
            Tell all my bots
          </label>
        )}
      </div>
      <CheckIns bot={bot} />
      <div>
        <h2 className="mb-2 text-sm font-medium">Always allowed</h2>
        <ul className="space-y-0.5">
          {rules.data?.map((r) => (
            <li
              key={r.id}
              className="flex items-center gap-1 rounded-xl py-0.5 pl-2 text-sm hover:bg-muted/60"
            >
              <span className="min-w-0 flex-1 truncate">
                {r.title}{" "}
                {r.tool === "shell" && (
                  <code className="font-mono text-xs text-muted-foreground">
                    {r.rule_key}
                  </code>
                )}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove rule"
                onClick={async () => {
                  await attempt(api(`/rules/${r.id}`, "DELETE"))
                  reloadRules()
                }}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
          {rules.data?.length === 0 && (
            <li className="text-sm text-muted-foreground">
              No exceptions. “Always allow this” on an approval adds one here.
            </li>
          )}
        </ul>
      </div>
    </section>
  )
}

/** Whether it writes first, and what came of the last time it looked up. */
function CheckIns({ bot }: { bot: Bot }) {
  const timezone = useStore((s) => s.settings.timezone)
  const [asked, setAsked] = useState<number | null>(null)
  // Pressed, and not finished since.
  const looking = asked !== null && (bot.last_checkin ?? 0) <= asked

  async function checkIn() {
    setAsked(bot.last_checkin ?? 0)
    const started = await attempt(
      api(`/bots/${bot.id}/check-in`, "POST").then(() => true)
    )
    if (!started) setAsked(null)
  }

  return (
    <div>
      <h2 className="mb-1 text-sm font-medium">Writing to you first</h2>
      <p className="text-sm text-muted-foreground">
        {CHECKINS[bot.checkins].label}. {CHECKINS[bot.checkins].hint}
        {bot.next_checkin &&
          ` Next look: ${dateTime(bot.next_checkin, timezone)}.`}
      </p>
      {bot.last_checkin && (
        <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
          Last look, {dateTime(bot.last_checkin, timezone)}: {bot.checkin_note}
        </p>
      )}
      <Button
        variant="outline"
        size="sm"
        className="mt-2"
        disabled={looking}
        onClick={() => void checkIn()}
      >
        {looking ? "Looking…" : "Look now"}
      </Button>
    </div>
  )
}
