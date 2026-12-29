"use client"

import { ChevronRightIcon } from "lucide-react"
import { useId, useRef, useState } from "react"

import { BotFace, COLORS, SHAPES } from "@/components/bot-face"
import { ConfirmDelete } from "@/components/confirm-delete"
import { ModelInput } from "@/components/model-input"
import { openBot } from "@/components/sidebar"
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
import { Field } from "@/components/view-header"
import { go, useRoute } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { AUTONOMY, CHECKINS, ENGINE_NAMES } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Autonomy, Bot, Checkins, Engine } from "@/lib/types"
import { cn } from "@/lib/utils"

export type BotDraft = Omit<
  Bot,
  "id" | "slug" | "next_checkin" | "last_checkin" | "checkin_note"
>

type Props = {
  bot?: Bot
  preset?: Partial<BotDraft>
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function BotDialog(props: Props) {
  const name = useRef<HTMLInputElement>(null)
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        initialFocus={name}
        className="max-h-[92svh] overflow-y-auto sm:max-w-lg"
      >
        {/* Mounted with the dialog, so every opening starts from the saved values. */}
        <Form {...props} nameRef={name} />
      </DialogContent>
    </Dialog>
  )
}

export function DeleteBot(props: {
  bot: Bot
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: () => void
}) {
  const { bot } = props
  const { view, id } = useRoute()
  const conversations = useStore((s) => s.conversations)

  async function remove() {
    const done = await attempt(
      api(`/bots/${bot.id}`, "DELETE").then(() => true)
    )
    if (!done) return
    props.onDeleted?.()
    // Leave its private chat, which no longer exists. Anything else stays open.
    const current = conversations.find((c) => c.id === id)
    if (view === "c" && current?.kind === "dm" && current.bot_ids[0] === bot.id)
      go("")
  }

  return (
    <ConfirmDelete
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={`Delete ${bot.name}?`}
      description="Its chats, memories and routines are deleted for good. Files on the computer stay."
      onConfirm={remove}
    />
  )
}

function Form({
  bot,
  preset,
  onOpenChange,
  nameRef,
}: Props & { nameRef: React.Ref<HTMLInputElement> }) {
  const providers = useStore((s) => s.providers)
  const kinds = useStore((s) => s.provider_kinds)
  const local = useStore((s) => s.local)
  const bots = useStore((s) => s.bots)
  const id = useId()
  const last = bots.at(-1)
  const [draft, setDraft] = useState<BotDraft>(
    () =>
      bot ?? {
        name: "",
        role: "",
        instructions: "",
        color: COLORS[bots.length % COLORS.length],
        // Someone who already chose how a bot thinks should not have to do it again.
        engine: last?.engine ?? (providers.length ? "api" : "claude"),
        provider_id: last ? last.provider_id : (providers[0]?.id ?? null),
        model: last?.model ?? "",
        vision: last?.vision ?? true,
        autonomy: "ask",
        shape: "",
        checkins: "quiet",
        ...preset,
      }
  )
  // Without a sandbox the server reviews "full" like "auto", so it is not offered.
  const levels = (Object.keys(AUTONOMY) as Autonomy[]).filter(
    (level) => !local || level !== "full"
  )
  const autonomy = levels.includes(draft.autonomy) ? draft.autonomy : "auto"
  const [deleting, setDeleting] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<BotDraft>) =>
    setDraft((d) => ({ ...d, ...change }))

  const thinkers = [
    ...providers.map((p) => ({ value: `api:${p.id}`, label: `${p.name} API` })),
    ...Object.entries(ENGINE_NAMES).map(([value, label]) => ({ value, label })),
  ]
  const thinker =
    draft.engine === "api" ? `api:${draft.provider_id}` : draft.engine
  // Claude Code and Codex can run on a saved key in place of their own sign-in.
  const keyKind =
    draft.engine === "claude"
      ? "anthropic"
      : draft.engine === "codex"
        ? "openai"
        : null
  const keys = keyKind ? providers.filter((p) => p.kind === keyKind) : []
  const ready =
    draft.name.trim() &&
    (draft.engine !== "api" || (draft.provider_id && draft.model.trim()))

  // Open when something in there still has to be chosen.
  const [advanced, setAdvanced] = useState(
    !bots.length ||
      (draft.engine === "api" && !(draft.provider_id && draft.model.trim()))
  )

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    const body = {
      ...draft,
      name: draft.name.trim(),
      model: draft.model.trim(),
    }
    const saved = await attempt(
      api<Bot>(bot ? `/bots/${bot.id}` : "/bots", bot ? "PUT" : "POST", body)
    )
    setBusy(false)
    if (!saved) return
    onOpenChange(false)
    if (!bot) await openBot(saved, [])
  }

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{bot ? `Edit ${bot.name}` : "New bot"}</DialogTitle>
        <DialogDescription>
          {bot
            ? "Changes apply from its next message."
            : "Give it a name and one main job. It will introduce itself."}
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-center gap-4">
        <BotFace
          seed={bot?.slug ?? draft.name.toLowerCase()}
          color={draft.color}
          shape={draft.shape}
          gaze
          className="size-20"
        />
        <div className="grid gap-3">
          <div className="flex gap-1.5" role="radiogroup" aria-label="Shape">
            {SHAPES.map((shape, i) => (
              <button
                key={shape}
                type="button"
                role="radio"
                aria-checked={draft.shape === shape}
                aria-label={`Shape ${i + 1}`}
                onClick={() =>
                  set({ shape: draft.shape === shape ? "" : shape })
                }
                className="rounded-lg p-1 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:bg-muted aria-checked:ring-2 aria-checked:ring-foreground"
              >
                <BotFace
                  seed={bot?.slug ?? draft.name.toLowerCase()}
                  color={draft.color}
                  shape={shape}
                  className="block size-6"
                />
              </button>
            ))}
          </div>
          <div className="flex gap-2 pl-1" role="radiogroup" aria-label="Color">
            {COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={draft.color === color}
                aria-label={color}
                onClick={() => set({ color })}
                style={{ background: `var(--bot-${color})` }}
                className="size-6 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-checked:ring-2 aria-checked:ring-foreground aria-checked:ring-offset-2 aria-checked:ring-offset-popover"
              />
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor={`${id}-name`}>
          <Input
            id={`${id}-name`}
            ref={nameRef}
            required
            maxLength={40}
            pattern="[^@]+"
            title="Anything without an @"
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="Ada"
          />
        </Field>
        <Field label="Main job" htmlFor={`${id}-role`}>
          <Input
            id={`${id}-role`}
            maxLength={200}
            value={draft.role}
            onChange={(e) => set({ role: e.target.value })}
            placeholder="Market researcher"
          />
        </Field>
      </div>

      <Field label="How it should work" htmlFor={`${id}-how`}>
        <Textarea
          id={`${id}-how`}
          rows={4}
          value={draft.instructions}
          onChange={(e) => set({ instructions: e.target.value })}
          placeholder="Tone, sources to trust, what good work looks like, and things it must never do."
          className="max-h-60"
        />
      </Field>

      <Field
        label="Writes to you first"
        hint={`${CHECKINS[draft.checkins].hint}${draft.checkins === "off" ? "" : " Each look uses your model."}`}
      >
        <Select
          items={Object.entries(CHECKINS).map(([value, { label }]) => ({
            value,
            label,
          }))}
          value={draft.checkins}
          onValueChange={(v) => set({ checkins: v as Checkins })}
        >
          <SelectTrigger className="w-full" aria-label="Writes to you first">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(CHECKINS).map(([value, { label }]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <details open={advanced} className="group/more">
        <summary
          onClick={(e) => {
            e.preventDefault()
            setAdvanced(!advanced)
          }}
          className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <ChevronRightIcon className="size-4 transition-transform group-open/more:rotate-90" />
          Model and permissions
          <span className="min-w-0 flex-1 truncate text-right font-normal text-muted-foreground group-open/more:hidden">
            {[
              thinkers.find((t) => t.value === thinker)?.label,
              draft.model,
              AUTONOMY[autonomy].label,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </summary>
        <div className="grid gap-5 pt-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Thinks with">
              <Select
                items={thinkers}
                value={thinker}
                onValueChange={(value) => {
                  const [engine, provider] = String(value).split(":")
                  set({
                    engine: engine as Engine,
                    provider_id: provider ?? null,
                    model: "",
                  })
                }}
              >
                <SelectTrigger className="w-full" aria-label="Thinks with">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {thinkers.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Model" htmlFor={`${id}-model`}>
              <ModelInput
                id={`${id}-model`}
                providerId={draft.engine === "api" ? draft.provider_id : null}
                value={draft.model}
                onChange={(model) => set({ model })}
                placeholder={
                  draft.engine === "api"
                    ? "Choose or type a model"
                    : draft.engine === "opencode"
                      ? "provider/model"
                      : "Its default"
                }
              />
            </Field>
          </div>
          {draft.engine === "opencode" && !draft.model.trim() && (
            <p className="-mt-3 text-xs text-muted-foreground">
              Left empty, OpenCode picks a model itself. Without a key or
              sign-in that is a shared free one, which often runs out.
            </p>
          )}
          {!providers.length && (
            <p className="-mt-3 text-xs text-muted-foreground">
              To use{" "}
              {Object.values(kinds)
                .slice(0, 4)
                .map((k) => k.name)
                .join(", ")}{" "}
              or another API, add a key in{" "}
              <a href="#/settings" className="underline">
                Settings
              </a>
              .
            </p>
          )}
          {keyKind && keys.length > 0 && (
            <label className="-mt-2 flex items-center justify-between gap-4 text-sm">
              <span>
                Use the saved {kinds[keyKind]?.name} key
                <span className="block text-xs text-muted-foreground">
                  Off: uses the account signed in on the computer.
                </span>
              </span>
              <Switch
                checked={!!draft.provider_id}
                onCheckedChange={(on) =>
                  set({ provider_id: on ? keys[0].id : null })
                }
              />
            </label>
          )}

          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">
              When an action has consequences
            </legend>
            <div className="grid gap-1.5">
              {levels.map((level) => (
                <label
                  key={level}
                  className={cn(
                    "flex cursor-pointer gap-3 rounded-2xl border px-3 py-2.5 text-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/30",
                    autonomy === level && "border-foreground"
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-autonomy`}
                    className="mt-1 accent-foreground outline-none"
                    checked={autonomy === level}
                    onChange={() => set({ autonomy: level })}
                  />
                  <span>
                    {AUTONOMY[level].label}
                    <span className="block text-xs text-muted-foreground">
                      {AUTONOMY[level].hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex items-center justify-between gap-4 text-sm">
            <span>
              Can see images
              <span className="block text-xs text-muted-foreground">
                Turn off for text-only models.
              </span>
            </span>
            <Switch
              checked={draft.vision}
              onCheckedChange={(vision) => set({ vision })}
            />
          </label>
        </div>
      </details>

      <DialogFooter>
        {bot && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            onClick={() => setDeleting(true)}
          >
            Delete bot
          </Button>
        )}
        <Button type="submit" disabled={!ready || busy}>
          {bot ? "Save" : "Create bot"}
        </Button>
      </DialogFooter>
      {bot && (
        <DeleteBot
          bot={bot}
          open={deleting}
          onOpenChange={setDeleting}
          onDeleted={() => onOpenChange(false)}
        />
      )}
    </form>
  )
}
