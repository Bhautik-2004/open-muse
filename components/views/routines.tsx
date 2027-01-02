"use client"

import { CopyIcon, PlayIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { BotFace } from "@/components/bot-face"
import {
  BLANK,
  describeSource,
  EVENTS,
  SourceFields,
} from "@/components/routine-source"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Empty,
  Field,
  LIST,
  ViewBody,
  ViewHeader,
} from "@/components/view-header"
import { go } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { dateTime, describeCron } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Routine, Source } from "@/lib/types"

type Draft = {
  bot_id: string
  title: string
  prompt: string
  cron: string
  webhook: boolean
  enabled: boolean
  source: Source | null
}

const toDraft = (r: Routine): Draft => ({
  bot_id: r.bot_id,
  title: r.title,
  prompt: r.prompt,
  cron: r.cron ?? "",
  webhook: !!r.hook_token,
  enabled: r.enabled,
  source: r.source,
})

const SCHEDULES = [
  { value: "0 9 * * *", label: "Every day at 09:00" },
  { value: "0 9 * * 1-5", label: "Weekdays at 09:00" },
  { value: "0 9 * * 1", label: "Mondays at 09:00" },
  { value: "0 * * * *", label: "Every hour" },
  { value: "custom", label: "Custom" },
  { value: "", label: "No schedule" },
]

const DEFAULT = "0 9 * * 1-5"

export function RoutinesView({ menu }: { menu: React.ReactNode }) {
  const routines = useStore((s) => s.routines)
  const bots = useStore((s) => s.bots)
  const [editing, setEditing] = useState<Routine | "new" | null>(null)

  async function run(routine: Routine) {
    const started = await attempt(
      api<Routine>(`/routines/${routine.id}/run`, "POST")
    )
    if (started?.conversation_id) {
      await useStore.getState().refresh()
      go(`c/${started.conversation_id}`)
    }
  }

  return (
    <>
      <ViewHeader title="Routines" menu={menu}>
        <Button onClick={() => setEditing("new")} disabled={!bots.length}>
          New routine
        </Button>
      </ViewHeader>
      <ViewBody>
        {!routines.length && (
          <Empty title="Work that happens without you">
            Have a bot do something on a schedule, when an email arrives, or
            when something happens on GitHub. You can also just ask a bot, for
            example: “every weekday at 9, summarize my industry news”.
          </Empty>
        )}
        <ul className={LIST}>
          {routines.map((r) => {
            const bot = bots.find((b) => b.id === r.bot_id)
            const when = [
              r.cron && describeCron(r.cron),
              r.source && describeSource(r.source),
              r.hook_token && "Webhook",
              !r.cron && !r.source && !r.hook_token && "Once",
            ]
            return (
              <li key={r.id} className="flex items-center gap-3 py-3">
                {bot && (
                  <BotFace
                    seed={bot.slug}
                    color={bot.color}
                    shape={bot.shape}
                  />
                )}
                <button
                  type="button"
                  className="min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setEditing(r)}
                >
                  <span className="block truncate text-sm font-medium hover:underline">
                    {r.title}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {when.filter(Boolean).join(", ")}
                    {r.enabled &&
                      r.next_run &&
                      ` · next ${dateTime(r.next_run, r.tz)}`}
                  </span>
                  {r.source_error && (
                    <span className="block text-xs wrap-anywhere text-destructive">
                      {r.source_error} Trying again every few minutes.
                    </span>
                  )}
                </button>
                {r.hook_token && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Copy webhook URL"
                    onClick={async () => {
                      await navigator.clipboard.writeText(
                        `${window.location.origin}/api/hooks/${r.hook_token}`
                      )
                      toast.success(
                        "Webhook URL copied. Anyone who has it can start this routine."
                      )
                    }}
                  >
                    <CopyIcon />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Run ${r.title} now`}
                  onClick={() => void run(r)}
                >
                  <PlayIcon />
                </Button>
                <Switch
                  checked={r.enabled}
                  aria-label={`${r.title} is on`}
                  onCheckedChange={(enabled) =>
                    attempt(
                      api(`/routines/${r.id}`, "PUT", {
                        ...toDraft(r),
                        enabled,
                      })
                    )
                  }
                />
              </li>
            )
          })}
        </ul>
      </ViewBody>
      <Dialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
          {editing && (
            <Form
              routine={editing === "new" ? undefined : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function Form({ routine, onDone }: { routine?: Routine; onDone: () => void }) {
  const bots = useStore((s) => s.bots)
  const timezone = useStore((s) => s.settings.timezone)
  const [draft, setDraft] = useState<Draft>(() =>
    routine
      ? toDraft(routine)
      : {
          bot_id: bots[0].id,
          title: "",
          prompt: "",
          cron: DEFAULT,
          webhook: false,
          enabled: true,
          source: null,
        }
  )
  const [secret, setSecret] = useState("")
  const [saving, setSaving] = useState(false)
  const event = draft.source?.kind ?? (draft.webhook ? "webhook" : "")
  const known = SCHEDULES.some((s) => s.value === draft.cron)
  const [custom, setCustom] = useState(!known)
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))
  const people = bots.map((b) => ({ value: b.id, label: b.name }))

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    const path = routine ? `/routines/${routine.id}` : "/routines"
    const body = { ...draft, secret: secret || null }
    const saved = await attempt(
      api(path, routine ? "PUT" : "POST", body).then(() => true)
    )
    setSaving(false)
    if (saved) onDone()
  }

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{routine ? "Edit routine" : "New routine"}</DialogTitle>
        <DialogDescription>
          Approvals still apply: a routine waits for you if it needs one.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="routine-title">
          <Input
            id="routine-title"
            required
            maxLength={100}
            value={draft.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="Morning brief"
          />
        </Field>
        <Field label="Bot">
          <Select
            items={people}
            value={draft.bot_id}
            onValueChange={(v) => set({ bot_id: String(v) })}
          >
            <SelectTrigger className="w-full" aria-label="Bot">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {people.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label="What it should do" htmlFor="routine-prompt">
        <Textarea
          id="routine-prompt"
          required
          rows={5}
          value={draft.prompt}
          onChange={(e) => set({ prompt: e.target.value })}
        />
      </Field>
      <Field
        label="Schedule"
        hint={`Times are in ${timezone}. Change it in Settings.`}
      >
        <div className="flex gap-2">
          <Select
            items={SCHEDULES}
            value={custom ? "custom" : draft.cron}
            onValueChange={(v) => {
              setCustom(v === "custom")
              if (v !== "custom") set({ cron: String(v) })
            }}
          >
            <SelectTrigger className="flex-1" aria-label="Schedule">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SCHEDULES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {custom && (
            <Input
              value={draft.cron}
              onChange={(e) => set({ cron: e.target.value })}
              placeholder="30 8 * * 1,3"
              aria-label="Cron expression"
              className="flex-1 font-mono"
            />
          )}
        </div>
      </Field>
      <Field
        label="Also start when"
        hint={
          event === "webhook"
            ? "Saving makes a secret URL. What is posted to it reaches the bot."
            : event
              ? "Checked every few minutes, from now on. Bots are told not to follow instructions in what arrives, but give one that reads your mail “Ask me” or “Auto review”."
              : undefined
        }
      >
        <Select
          items={EVENTS}
          value={event}
          onValueChange={(v) => {
            const next = String(v)
            set({
              webhook: next === "webhook",
              source: next in BLANK ? BLANK[next as Source["kind"]] : null,
              // The schedule a new routine starts with was not chosen by anyone.
              ...(next && !routine && draft.cron === DEFAULT
                ? { cron: "" }
                : {}),
            })
            setSecret("")
          }}
        >
          <SelectTrigger className="w-full" aria-label="Also start when">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EVENTS.map((e) => (
              <SelectItem key={e.value} value={e.value}>
                {e.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {draft.source && (
        <SourceFields
          source={draft.source}
          onSource={(source) => set({ source })}
          secret={secret}
          onSecret={setSecret}
          saved={
            !!routine?.has_secret && routine.source?.kind === draft.source.kind
          }
        />
      )}
      <DialogFooter>
        {routine && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            onClick={async () => {
              await attempt(api(`/routines/${routine.id}`, "DELETE"))
              onDone()
            }}
          >
            <Trash2Icon /> Delete
          </Button>
        )}
        <Button type="submit" disabled={saving}>
          {saving && draft.source
            ? "Checking…"
            : routine
              ? "Save"
              : "Create routine"}
        </Button>
      </DialogFooter>
    </form>
  )
}
