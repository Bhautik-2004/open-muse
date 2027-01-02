"use client"

import { CheckIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { ConfirmDelete } from "@/components/confirm-delete"
import { ModelInput } from "@/components/model-input"
import { Computer } from "@/components/panel/computer"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Backup, Password } from "@/components/settings/account"
import { Logins } from "@/components/settings/logins"
import { Section } from "@/components/settings/section"
import { Sites } from "@/components/settings/sites"
import { TelegramSection } from "@/components/settings/telegram"
import { Usage } from "@/components/settings/usage"
import { Field, LIST, ViewBody, ViewHeader } from "@/components/view-header"
import { useFetch } from "@/hooks/use-fetch"
import { api, attempt } from "@/lib/api"
import { ENGINE_NAMES } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Provider } from "@/lib/types"
import { cn } from "@/lib/utils"

export function SettingsView({ menu }: { menu: React.ReactNode }) {
  return (
    <>
      <ViewHeader title="Settings" menu={menu} />
      <ViewBody>
        <div className="space-y-8">
          <Providers />
          <Engines />
          <Sentinel />
          <Usage />
          <Logins />
          <Sites />
          <TelegramSection />
          <General />
          <Password />
          <Backup />
        </div>
      </ViewBody>
    </>
  )
}

function Providers() {
  const providers = useStore((s) => s.providers)
  const kinds = useStore((s) => s.provider_kinds)
  const [kind, setKind] = useState("anthropic")
  const [name, setName] = useState("")
  const [key, setKey] = useState("")
  const [url, setUrl] = useState("")
  const [checking, setChecking] = useState(false)
  const [deleting, setDeleting] = useState<Provider | null>(null)
  const items = Object.entries(kinds).map(([value, k]) => ({
    value,
    label: k.name,
  }))
  const custom = kind === "custom"

  async function add(event: React.FormEvent) {
    event.preventDefault()
    setChecking(true)
    const body = { kind, name, api_key: key, base_url: url }
    const saved = await attempt(api<Provider>("/providers", "POST", body))
    if (saved) {
      setKey("")
      setUrl("")
      setName("")
      const models = await attempt(
        api<string[]>(`/providers/${saved.id}/models`)
      )
      if (models)
        toast.success(
          `${saved.name} works. ${models.length} ${models.length === 1 ? "model" : "models"} available.`
        )
    }
    setChecking(false)
  }

  return (
    <Section
      title="API keys"
      text="Bots can think with any of these. Keys are encrypted and never reach the bots’ computer, unless a bot uses Claude Code, Codex or OpenCode with them."
    >
      <ul className={cn(LIST, "mb-3")}>
        {providers.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              {p.name}
              {p.base_url && (
                <span className="ml-2 font-mono text-xs text-muted-foreground">
                  {p.base_url}
                </span>
              )}
            </span>
            <span className="text-xs text-muted-foreground">
              {p.has_key ? "Key saved" : "No key"}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${p.name}`}
              onClick={() => setDeleting(p)}
            >
              <Trash2Icon />
            </Button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={add}
        className="grid gap-4 rounded-2xl bg-card p-4 sm:grid-cols-2"
      >
        <Field label="Provider">
          <Select
            items={items}
            value={kind}
            onValueChange={(v) => setKind(String(v))}
          >
            <SelectTrigger className="w-full" aria-label="Provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="API key" htmlFor="provider-key">
          <Input
            id="provider-key"
            type="password"
            autoComplete="off"
            required={!custom && kind !== "ollama"}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </Field>
        <Field label="Name" htmlFor="provider-name">
          <Input
            id="provider-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={kinds[kind]?.name}
          />
        </Field>
        <Field label="Base URL" htmlFor="provider-url">
          <Input
            id="provider-url"
            type="url"
            required={custom}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={
              kinds[kind]?.base_url ??
              (custom ? "https://example.com/v1" : "Default")
            }
          />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={checking}>
            {checking ? "Checking…" : "Add key"}
          </Button>
        </div>
      </form>
      <ConfirmDelete
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete the ${deleting?.name} key?`}
        description="Bots that think with it stop working until you choose another model for them."
        onConfirm={() => attempt(api(`/providers/${deleting!.id}`, "DELETE"))}
      />
    </Section>
  )
}

type EngineStatus = {
  online: boolean
  engines: Record<string, "signed_in" | "signed_out" | "missing">
  error?: string
}

function Engines() {
  const { data, loading, reload } = useFetch<EngineStatus>("/engines")
  const local = useStore((s) => s.local)
  const [signingIn, setSigningIn] = useState<string | null>(null)

  async function signIn(engine: string) {
    if (
      !(await attempt(api(`/engines/${engine}/login`, "POST").then(() => true)))
    )
      return
    if (local) {
      toast.success(
        "Finish signing in in the terminal window that opened, then check again."
      )
      return
    }
    await attempt(api("/computer/control", "POST", { held: true }))
    setSigningIn(engine)
  }

  async function close() {
    setSigningIn(null)
    await attempt(api("/computer/control", "POST", { held: false }))
    reload()
  }

  return (
    <Section
      title="Engines"
      text="Use a coding agent you already pay for as a bot’s brain. Its own tools are switched off: it works through the same tools and approvals as every other bot."
    >
      {data && !data.online && (
        <p className="text-sm text-destructive">{data.error}</p>
      )}
      <ul className={LIST}>
        {Object.entries(ENGINE_NAMES).map(([engine, name]) => {
          const status = data?.engines[engine]
          const signedIn = status === "signed_in"
          return (
            <li
              key={engine}
              className="flex min-h-12 items-center gap-3 py-2 text-sm"
            >
              <span className="flex-1">{name}</span>
              {loading ? (
                <span className="text-xs text-muted-foreground">Checking…</span>
              ) : (
                data?.online && (
                  <>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      {signedIn && <CheckIcon className="size-3.5" />}
                      {status === "missing"
                        ? "Not installed"
                        : signedIn
                          ? "Signed in"
                          : "Not signed in"}
                    </span>
                    <Button
                      variant="outline"
                      onClick={() => void signIn(engine)}
                    >
                      {signedIn ? "Sign in again" : "Sign in"}
                    </Button>
                  </>
                )
              )}
            </li>
          )
        })}
      </ul>
      {local && (
        <Button variant="ghost" className="mt-2" onClick={reload}>
          Check again
        </Button>
      )}
      <Dialog open={!!signingIn} onOpenChange={(open) => !open && void close()}>
        <DialogContent className="sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>
              Sign in to{" "}
              {signingIn &&
                ENGINE_NAMES[signingIn as keyof typeof ENGINE_NAMES]}
            </DialogTitle>
            <DialogDescription>
              Follow the terminal on the computer. Links open in its browser.
              Close this window when it says you are signed in.
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-4 flex min-w-0 flex-col">
            <Computer />
          </div>
        </DialogContent>
      </Dialog>
    </Section>
  )
}

function Sentinel() {
  const providers = useStore((s) => s.providers)
  const saved = useStore((s) => s.settings.sentinel)
  const [providerId, setProviderId] = useState(saved.provider_id ?? "")
  const [model, setModel] = useState(saved.model)
  const items = [
    { value: "", label: "The bot’s own model" },
    ...providers.map((p) => ({ value: p.id, label: p.name })),
  ]

  return (
    <Section
      title="Auto review"
      text="For bots set to “Auto review”, this model judges risky actions before they happen. A small, fast one is fine. Bots that think with an engine need one chosen here, or they ask you instead."
    >
      <form
        className="grid items-end gap-3 rounded-2xl bg-card p-4 sm:grid-cols-[1fr_1fr_auto]"
        onSubmit={async (e) => {
          e.preventDefault()
          const sentinel = {
            provider_id: providerId || null,
            model: providerId ? model.trim() : "",
          }
          if (
            await attempt(
              api("/settings", "PATCH", { sentinel }).then(() => true)
            )
          )
            toast.success("Saved")
        }}
      >
        <Field label="Reviewer">
          <Select
            items={items}
            value={providerId}
            onValueChange={(v) => setProviderId(String(v ?? ""))}
          >
            <SelectTrigger className="w-full" aria-label="Reviewer">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {items.map((i) => (
                <SelectItem key={i.value} value={i.value}>
                  {i.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {providerId ? (
          <Field label="Model" htmlFor="sentinel-model">
            <ModelInput
              id="sentinel-model"
              providerId={providerId}
              value={model}
              onChange={setModel}
            />
          </Field>
        ) : (
          <span />
        )}
        <Button
          type="submit"
          variant="outline"
          disabled={!!providerId && !model.trim()}
        >
          Save
        </Button>
      </form>
    </Section>
  )
}

function General() {
  const settings = useStore((s) => s.settings)
  const [timezone, setTimezone] = useState(settings.timezone)
  const [notifyUrl, setNotifyUrl] = useState(settings.notify_url)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const body = { timezone: timezone.trim(), notify_url: notifyUrl.trim() }
    if (await attempt(api("/settings", "PATCH", body).then(() => true)))
      toast.success("Saved")
  }

  async function enableNotifications() {
    if (!("Notification" in window))
      return toast.error("This browser has no notifications.")
    const answer = await Notification.requestPermission()
    if (answer === "granted")
      toast.success("You will be notified while this tab is in the background.")
    else
      toast.error(
        "Notifications are blocked in your browser’s settings for this site."
      )
  }

  return (
    <Section title="General" text="When bots run, and how they reach you.">
      <form onSubmit={save} className="grid gap-4 rounded-2xl bg-card p-4">
        <Field
          label="Timezone"
          htmlFor="timezone"
          hint="Used for routines and for the times bots see."
        >
          <Input
            id="timezone"
            required
            list="zones"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          />
          <datalist id="zones">
            {Intl.supportedValuesOf("timeZone").map((z) => (
              <option key={z} value={z} />
            ))}
          </datalist>
        </Field>
        <Field
          label="Push address"
          htmlFor="notify"
          hint="Optional. Receives a short text by POST when a bot needs you or finishes. An ntfy.sh topic URL works as is."
        >
          <Input
            id="notify"
            type="url"
            value={notifyUrl}
            onChange={(e) => setNotifyUrl(e.target.value)}
            placeholder="https://ntfy.sh/your-secret-topic"
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline">
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void enableNotifications()}
          >
            Turn on browser notifications
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={async () => {
              await attempt(api("/auth/logout", "POST"))
              window.location.reload()
            }}
          >
            Sign out
          </Button>
        </div>
      </form>
    </Section>
  )
}
