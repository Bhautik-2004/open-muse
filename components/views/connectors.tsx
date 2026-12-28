"use client"

import { PlusIcon, Trash2Icon, XIcon } from "lucide-react"
import { useState } from "react"

import { ConfirmDelete } from "@/components/confirm-delete"
import {
  getSetup,
  openPopup,
  type Setup,
  SetupForm,
  signIn,
} from "@/components/sign-in"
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
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Field, ViewBody, ViewHeader } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { type Service, SERVICES } from "@/lib/services"
import { useStore } from "@/lib/store"
import type { Connector } from "@/lib/types"

export function ConnectorsView({ menu }: { menu: React.ReactNode }) {
  const connectors = useStore((s) => s.connectors)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Connector | null>(null)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [busy, setBusy] = useState("")
  const available = SERVICES.filter(
    (s) => !connectors.some((c) => c.config.url === s.url || c.name === s.name)
  )

  async function connect(service: Service) {
    // A service that needs setup shows a form first, so there is nothing to open yet.
    const popup = service.setup ? null : openPopup()
    setBusy(service.url)
    const created = await attempt(
      api<Connector>("/connectors", "POST", {
        name: service.name,
        kind: "http",
        url: service.url,
        oauth: true,
      })
    )
    if (!created) popup?.close()
    else if (service.setup) setSetup((await getSetup(created)) ?? null)
    else setSetup((await signIn(created, popup)) ?? null)
    setBusy("")
  }

  async function again(connector: Connector) {
    const service = SERVICES.find((s) => s.url === connector.config.url)
    setBusy(connector.id)
    if (service?.setup && !connector.config.client)
      setSetup((await getSetup(connector)) ?? null)
    else setSetup((await signIn(connector, openPopup())) ?? null)
    setBusy("")
  }
  return (
    <>
      <ViewHeader title="Connectors" menu={menu}>
        <Button onClick={() => setAdding(true)}>Add connector</Button>
      </ViewHeader>
      <ViewBody>
        <ul className="divide-y">
          {connectors.map((c) => (
            <li key={c.id} className="flex items-start gap-3 py-4">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">{c.name}</p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {c.config.url ?? c.config.command}
                </p>
                {c.status === "error" && (
                  <p className="mt-1 wrap-anywhere text-destructive">
                    {c.error}
                  </p>
                )}
                {c.status === "sign_in" && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      disabled={busy === c.id}
                      onClick={() => again(c)}
                    >
                      Sign in
                    </Button>
                    {c.config.client && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () =>
                          setSetup((await getSetup(c)) ?? null)
                        }
                      >
                        Change client ID
                      </Button>
                    )}
                    <span className="text-muted-foreground">
                      Bots can use it once you sign in.
                    </span>
                  </div>
                )}
                {c.status === "connecting" && (
                  <p className="mt-1 text-muted-foreground">Connecting…</p>
                )}
                {c.status === "connected" && (
                  <details className="mt-1 text-muted-foreground">
                    <summary className="w-fit cursor-pointer hover:text-foreground">
                      {c.tools.length} {c.tools.length === 1 ? "tool" : "tools"}
                    </summary>
                    <ul className="mt-1.5 flex flex-wrap gap-1">
                      {c.tools.map((t) => (
                        <li
                          key={t.name}
                          className="rounded-lg bg-muted px-2 py-0.5 font-mono text-xs"
                        >
                          {t.name}
                          {t.read_only && (
                            <span className="font-sans opacity-70">
                              {" "}
                              read-only
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete ${c.name}`}
                onClick={() => setDeleting(c)}
              >
                <Trash2Icon />
              </Button>
              <Switch
                className="mt-1.5"
                checked={c.enabled}
                aria-label={`${c.name} is on`}
                onCheckedChange={(enabled) =>
                  attempt(api(`/connectors/${c.id}`, "PATCH", { enabled }))
                }
              />
            </li>
          ))}
        </ul>
        {!!available.length && (
          <section className={connectors.length ? "mt-10" : undefined}>
            <h2 className="font-heading text-lg font-semibold">
              Connect with a sign-in
            </h2>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              You sign in on the service’s own page. Bots can use it without
              ever seeing your password or keys.
            </p>
            <ul className="mt-4 grid gap-x-6 sm:grid-cols-2">
              {available.map((s) => (
                <li
                  key={s.url}
                  className="flex items-center gap-3 border-b py-3"
                >
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-medium">{s.name}</p>
                    <p className="text-muted-foreground">{s.about}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    aria-label={`${s.setup ? "Set up" : "Connect"} ${s.name}`}
                    onClick={() => connect(s)}
                  >
                    {busy === s.url
                      ? "Opening…"
                      : s.setup
                        ? "Set up"
                        : "Connect"}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </ViewBody>
      <Dialog open={!!setup} onOpenChange={(open) => !open && setSetup(null)}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
          {setup && <SetupForm setup={setup} onDone={() => setSetup(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
          <Form onDone={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
      <ConfirmDelete
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        description="Bots lose access to it, and its saved credentials are erased."
        onConfirm={() => attempt(api(`/connectors/${deleting!.id}`, "DELETE"))}
      />
    </>
  )
}

function Form({ onDone }: { onDone: () => void }) {
  const [kind, setKind] = useState<"http" | "stdio">("http")
  const [name, setName] = useState("")
  const [target, setTarget] = useState("")
  const [secrets, setSecrets] = useState<{ key: string; value: string }[]>([])
  const [busy, setBusy] = useState(false)
  const http = kind === "http"

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    const body = {
      name: name.trim(),
      kind,
      [http ? "url" : "command"]: target.trim(),
      secrets: Object.fromEntries(
        secrets.filter((s) => s.key.trim()).map((s) => [s.key.trim(), s.value])
      ),
    }
    const saved = await attempt(api<Connector>("/connectors", "POST", body))
    setBusy(false)
    if (saved) onDone()
  }

  const change = (i: number, part: Partial<{ key: string; value: string }>) =>
    setSecrets(secrets.map((s, j) => (i === j ? { ...s, ...part } : s)))

  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Add connector</DialogTitle>
        <DialogDescription>
          Connect an MCP server. Tools it marks as read-only run without asking.
        </DialogDescription>
      </DialogHeader>
      <Tabs value={kind} onValueChange={(v) => setKind(v as "http" | "stdio")}>
        <TabsList>
          <TabsTrigger value="http">Remote URL</TabsTrigger>
          <TabsTrigger value="stdio">Command</TabsTrigger>
        </TabsList>
      </Tabs>
      <Field label="Name" htmlFor="connector-name">
        <Input
          id="connector-name"
          required
          maxLength={30}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="GitHub"
        />
      </Field>
      <Field
        label={http ? "URL" : "Command"}
        htmlFor="connector-target"
        hint={
          http
            ? undefined
            : "Runs on the server with npx or uvx available, not on the bots’ computer. Only add ones you trust."
        }
      >
        <Input
          id="connector-target"
          required
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder={
            http
              ? "https://example.com/mcp"
              : "npx -y @modelcontextprotocol/server-memory"
          }
          className="font-mono text-xs"
        />
      </Field>
      <Field
        label={http ? "Headers" : "Environment variables"}
        hint={
          http
            ? "For example Authorization, with the value “Bearer …”. Stored encrypted."
            : "Stored encrypted."
        }
      >
        <div className="grid gap-2">
          {secrets.map((s, i) => (
            <div key={i} className="flex gap-2">
              <Input
                value={s.key}
                onChange={(e) => change(i, { key: e.target.value })}
                placeholder={http ? "Authorization" : "API_KEY"}
                aria-label="Name"
                className="flex-1"
              />
              <Input
                type="password"
                autoComplete="off"
                value={s.value}
                onChange={(e) => change(i, { value: e.target.value })}
                placeholder="Value"
                aria-label="Value"
                className="flex-1"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Remove"
                onClick={() => setSecrets(secrets.filter((_, j) => j !== i))}
              >
                <XIcon />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            onClick={() => setSecrets([...secrets, { key: "", value: "" }])}
          >
            <PlusIcon /> Add
          </Button>
        </div>
      </Field>
      <DialogFooter>
        <Button type="submit" disabled={busy}>
          {busy ? "Connecting…" : "Connect"}
        </Button>
      </DialogFooter>
    </form>
  )
}
