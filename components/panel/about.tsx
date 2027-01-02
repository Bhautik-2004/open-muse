"use client"

import {
  CpuIcon,
  type LucideIcon,
  MessageCircleIcon,
  PencilIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react"
import { useEffect, useId, useState } from "react"

import { AvatarPicker } from "@/components/avatar-picker"
import { BotFace } from "@/components/bot-face"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useFetch } from "@/hooks/use-fetch"
import { api, attempt } from "@/lib/api"
import { autonomyLevels, effectiveAutonomy, updateBot } from "@/lib/bots"
import { AUTONOMY, CHECKINS, dateTime, ENGINE_NAMES } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Autonomy, Bot, Checkins } from "@/lib/types"
import { cn } from "@/lib/utils"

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
    <section
      aria-label={bot.name}
      className="mx-auto w-full max-w-130 space-y-4 xl:max-w-none"
    >
      {onEdit ? (
        <Identity bot={bot} onEdit={onEdit} />
      ) : (
        <div className="flex items-center gap-3 px-3 pt-2">
          <BotFace
            seed={bot.slug}
            color={bot.color}
            shape={bot.shape}
            className="size-10"
          />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{bot.name}</p>
            <p className="truncate text-muted-foreground">
              {bot.role || AUTONOMY[bot.autonomy].hint}
            </p>
          </div>
        </div>
      )}
      <div className={cn(CARD, "p-3")}>
        <h2 className="mb-2 text-sm font-medium">What {bot.name} remembers</h2>
        <ul className="mb-2 space-y-0.5">
          {memories.data?.map((m) => (
            <li
              key={m.id}
              className="-mx-1 flex items-start gap-1 rounded-lg py-0.5 pl-1 text-sm hover:bg-muted/60"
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
              className="accent-primary"
              checked={shared}
              onChange={(e) => setShared(e.target.checked)}
            />
            Tell all my bots
          </label>
        )}
      </div>
      <CheckIns bot={bot} />
      <div className={cn(CARD, "p-3")}>
        <h2 className="mb-2 text-sm font-medium">Always allowed</h2>
        <ul className="space-y-0.5">
          {rules.data?.map((r) => (
            <li
              key={r.id}
              className="-mx-1 flex items-center gap-1 rounded-lg py-0.5 pl-1 text-sm hover:bg-muted/60"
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

/** Who the bot is. Everything here is saved as you change it. */
function Identity({ bot, onEdit }: { bot: Bot; onEdit: () => void }) {
  const local = useStore((s) => s.local)
  const save = (change: Partial<Bot>) => void updateBot(bot.id, change)
  const autonomy = effectiveAutonomy(bot.autonomy, local)
  return (
    <>
      <AvatarPicker
        seed={bot.slug}
        color={bot.color}
        shape={bot.shape}
        onChange={save}
        className="pt-4"
      />
      <div className={cn(CARD, "divide-y px-3")}>
        <TextRow
          label="Name"
          value={bot.name}
          maxLength={40}
          check={(name) =>
            !name
              ? "A bot needs a name."
              : name.includes("@")
                ? "A name cannot have an @ in it."
                : ""
          }
          onSave={(name) => updateBot(bot.id, { name })}
        />
        <TextRow
          label="Main job"
          value={bot.role}
          maxLength={200}
          onSave={(role) => updateBot(bot.id, { role })}
        />
        <TextRow
          label="How it works"
          value={bot.instructions}
          maxLength={50_000}
          long
          onSave={(instructions) => updateBot(bot.id, { instructions })}
        />
      </div>
      <div className={cn(CARD, "divide-y px-3")}>
        <ChoiceRow
          icon={ShieldCheckIcon}
          label="Permission"
          hint={AUTONOMY[autonomy].hint}
          value={autonomy}
          options={autonomyLevels(local).map((value) => ({
            value,
            label: AUTONOMY[value].label,
          }))}
          onChange={(value) => save({ autonomy: value as Autonomy })}
        />
        <ChoiceRow
          icon={MessageCircleIcon}
          label="Writes first"
          hint={CHECKINS[bot.checkins].hint}
          value={bot.checkins}
          options={Object.entries(CHECKINS).map(([value, { label }]) => ({
            value,
            label,
          }))}
          onChange={(value) => save({ checkins: value as Checkins })}
        />
        <div className="flex min-h-13 items-center gap-2.5">
          <CpuIcon className="size-4.5 shrink-0 text-muted-foreground" />
          <span className="text-sm font-medium">Model</span>
          <span className="min-w-0 flex-1 truncate text-right text-sm text-muted-foreground">
            {bot.model ||
              (bot.engine === "api" ? "None" : ENGINE_NAMES[bot.engine])}
          </span>
          <Button variant="outline" size="sm" onClick={onEdit}>
            Change
          </Button>
        </div>
      </div>
    </>
  )
}

const CARD = "rounded-2xl bg-sidebar"

/** Saves when you leave the field. */
function TextRow(props: {
  label: string
  value: string
  maxLength: number
  long?: boolean
  /** What is wrong with a value, or "". */
  check?: (value: string) => string
  onSave: (value: string) => Promise<boolean>
}) {
  const { label, value, long } = props
  const id = useId()
  /** What is being typed, or null while the saved value shows. */
  const [draft, setDraft] = useState<string | null>(null)
  const problem = draft === null ? "" : (props.check?.(draft.trim()) ?? "")

  async function commit() {
    if (draft === null || problem) return
    const next = draft.trim()
    setDraft(null)
    // Nothing typed is lost when it could not be saved.
    if (next !== value && !(await props.onSave(next))) setDraft(next)
  }

  const field = {
    id,
    value: draft ?? value,
    maxLength: props.maxLength,
    "aria-invalid": !!problem,
    "aria-describedby": problem ? `${id}-problem` : undefined,
    onBlur: () => void commit(),
  }
  return (
    <div className="grid grid-cols-[6rem_1fr] items-start py-2.5">
      <label htmlFor={id} className="text-sm leading-8">
        {label}
      </label>
      <div className="min-w-0">
        {long ? (
          <Textarea
            {...field}
            rows={2}
            placeholder="Tone, sources to trust, things it must never do"
            className="max-h-48 min-h-16 py-1.5"
            onChange={(e) => setDraft(e.target.value)}
          />
        ) : (
          <Input
            {...field}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === "Enter") e.currentTarget.blur()
              if (e.key === "Escape") setDraft(null)
            }}
          />
        )}
        {problem && (
          <p
            id={`${id}-problem`}
            role="alert"
            className="mt-1 text-xs text-destructive"
          >
            {problem}
          </p>
        )}
      </div>
    </div>
  )
}

function ChoiceRow(props: {
  icon: LucideIcon
  label: string
  hint: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  const { icon: Icon, options } = props
  return (
    <div className="flex items-start gap-2.5 py-3">
      <Icon className="mt-1 size-4.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{props.label}</span>
          <Select
            items={options}
            value={props.value}
            onValueChange={(v) => v && props.onChange(String(v))}
          >
            <SelectTrigger
              size="sm"
              aria-label={props.label}
              className="shrink-0 border-border bg-card px-2 text-[13px] font-medium shadow-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" alignItemWithTrigger={false}>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{props.hint}</p>
      </div>
    </div>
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
    <div className={cn(CARD, "p-3")}>
      <h2 className="mb-1 text-sm font-medium">Writing to you first</h2>
      <p className="text-sm text-muted-foreground">
        {bot.next_checkin
          ? `Next look: ${dateTime(bot.next_checkin, timezone)}.`
          : "It only looks when you ask it to."}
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
