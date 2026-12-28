"use client"

import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Field } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { SERVICES } from "@/lib/services"
import type { Connector } from "@/lib/types"

export type Setup = {
  connector: Connector
  issuer: string
  redirect_uri: string
}
type Client = { issuer: string; client_id: string; client_secret: string }

/** Must be called straight from a click, or the browser blocks the window. */
export function openPopup() {
  const popup = window.open("", "_blank", "popup,width=560,height=760")
  if (popup) {
    popup.document.title = "Open Muse"
    popup.document.body.textContent = "Opening the sign-in page…"
  }
  return popup
}

/** Sends the popup to the service. Returns what is missing when the user has to register an app first. */
export async function signIn(
  connector: Connector,
  popup: Window | null,
  client?: Client
): Promise<Setup | undefined> {
  const result = await attempt(
    api<{ url?: string; setup?: Omit<Setup, "connector"> }>(
      `/connectors/${connector.id}/sign-in`,
      "POST",
      { origin: window.location.origin, client }
    )
  )
  const url = result?.url
  if (!url) {
    popup?.close()
    return result?.setup && { connector, ...result.setup }
  }
  if (popup && !popup.closed) {
    popup.opener = null // the service's page gets no handle on this one
    popup.location.href = url
  } else {
    toast(`Sign in to ${connector.name}`, {
      duration: Infinity,
      action: {
        label: "Open",
        onClick: () => window.open(url, "_blank", "noopener"),
      },
    })
  }
}

export async function getSetup(connector: Connector) {
  const result = await attempt(
    api<{ setup: Omit<Setup, "connector"> }>(
      `/connectors/${connector.id}/sign-in`,
      "POST",
      { origin: window.location.origin, setup: true }
    )
  )
  return result && { connector, ...result.setup }
}

/** For services that only accept apps their users registered. */
export function SetupForm({
  setup,
  onDone,
}: {
  setup: Setup
  onDone: () => void
}) {
  const { connector, issuer, redirect_uri } = setup
  const [id, setId] = useState("")
  const [secret, setSecret] = useState("")
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const guide = SERVICES.find((s) => s.url === connector.config.url)?.setup

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const popup = openPopup()
    setBusy(true)
    await signIn(connector, popup, {
      issuer,
      client_id: id.trim(),
      client_secret: secret.trim(),
    })
    setBusy(false)
    onDone()
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(redirect_uri)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("Copying did not work. Select the address instead.")
    }
  }

  return (
    <form onSubmit={submit} className="grid min-w-0 gap-5">
      <DialogHeader>
        <DialogTitle>Set up {connector.name}</DialogTitle>
        <DialogDescription>
          {connector.name} only accepts apps you register yourself. You do this
          once, then sign in as usual.
        </DialogDescription>
      </DialogHeader>
      {guide ? (
        <div className="grid gap-3 text-sm">
          <ol className="grid list-decimal gap-1.5 pl-5">
            {guide.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <Button
            variant="outline"
            className="w-fit"
            nativeButton={false}
            render={
              <a href={guide.link} target="_blank" rel="noopener noreferrer" />
            }
          >
            Open the registration page <ExternalLinkIcon />
          </Button>
          {guide.note && (
            <p className="text-xs text-muted-foreground">{guide.note}</p>
          )}
        </div>
      ) : (
        <p className="text-sm">
          Register an app in the developer settings of{" "}
          <span className="wrap-anywhere">{new URL(issuer).hostname}</span>,
          with the redirect address below.
        </p>
      )}
      <Field label="Redirect address" htmlFor="redirect">
        <div className="flex gap-2">
          <Input
            id="redirect"
            readOnly
            value={redirect_uri}
            onFocus={(e) => e.target.select()}
            className="font-mono text-xs"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Copy the redirect address"
            onClick={copy}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </div>
      </Field>
      <Field label="Client ID" htmlFor="client-id">
        <Input
          id="client-id"
          required
          autoComplete="off"
          value={id}
          onChange={(e) => setId(e.target.value)}
        />
      </Field>
      <Field
        label="Client secret"
        htmlFor="client-secret"
        hint="Stored encrypted. Bots never see it."
      >
        <Input
          id="client-secret"
          type="password"
          autoComplete="off"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
      </Field>
      <DialogFooter>
        <Button type="submit" disabled={busy}>
          {busy ? "Opening…" : "Save and sign in"}
        </Button>
      </DialogFooter>
    </form>
  )
}
