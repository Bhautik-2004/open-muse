"use client"

import { useRef, useState } from "react"
import { toast } from "sonner"

import { Section } from "@/components/settings/section"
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
import { Field } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"

export function Password() {
  const fixed = useStore((s) => s.settings.password_from_env)
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const body = { current, password }
    if (!(await attempt(api("/password", "POST", body).then(() => true))))
      return
    setCurrent("")
    setPassword("")
    toast.success("Password changed. Other devices have to sign in again.")
  }

  return (
    <Section
      title="Password"
      text={
        fixed
          ? "It is set by MUSE_PASSWORD where you start Open Muse. Change it there, then restart."
          : "Changing it signs out every other device."
      }
    >
      {!fixed && (
        <form
          onSubmit={save}
          className="grid items-end gap-4 rounded-2xl bg-card p-4 sm:grid-cols-[1fr_1fr_auto]"
        >
          <Field label="Current password" htmlFor="password-current">
            <Input
              id="password-current"
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>
          <Field label="New password" htmlFor="password-new">
            <Input
              id="password-new"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </Field>
          <Button type="submit" variant="outline">
            Change
          </Button>
        </form>
      )}
    </Section>
  )
}

export function Backup() {
  const [file, setFile] = useState<File | null>(null)
  const [asking, setAsking] = useState<"backup" | "restore" | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  return (
    <Section
      title="Backup"
      text="One file with your chats, bots, settings and credentials. Files your bots made are not in it: they are on the computer. Anyone with the backup can read your saved keys and logins, so keep it private."
    >
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setAsking("backup")}>
          Download a backup
        </Button>
        <Button variant="ghost" onClick={() => picker.current?.click()}>
          Restore one…
        </Button>
        <input
          ref={picker}
          type="file"
          accept=".zip"
          hidden
          onChange={(e) => {
            const chosen = e.target.files?.[0]
            e.target.value = ""
            if (!chosen) return
            setFile(chosen)
            setAsking("restore")
          }}
        />
      </div>
      <Dialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent className="sm:max-w-sm">
          {asking && (
            <Confirm
              restore={asking === "restore" ? file! : undefined}
              onDone={() => setAsking(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Section>
  )
}

function Confirm({ restore, onDone }: { restore?: File; onDone: () => void }) {
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)

  async function download() {
    const response = await fetch("/api/backup", {
      method: "POST",
      headers: { "X-Muse": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    })
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as {
        detail?: string
      } | null
      throw new Error(data?.detail ?? "The backup could not be made.")
    }
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement("a")
    link.href = url
    link.download =
      response.headers.get("Content-Disposition")?.match(/"(.+)"/)?.[1] ??
      "open-muse.zip"
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
    onDone()
  }

  async function upload(file: File) {
    const form = new FormData()
    form.set("file", file)
    form.set("password", password)
    await api("/restore", "POST", form)
    window.location.reload()
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        await attempt(restore ? upload(restore) : download())
        setBusy(false)
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {restore ? "Restore this backup?" : "Download a backup"}
        </DialogTitle>
        <DialogDescription>
          {restore
            ? `Everything here is replaced by what is in ${restore.name}, and bots that are working stop. Then sign in with the password from that time. What is here now is kept in a folder on the server.`
            : "It holds your credentials, so confirm that it is you."}
        </DialogDescription>
      </DialogHeader>
      <Field label="Your password" htmlFor="confirm-password">
        <Input
          id="confirm-password"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <DialogFooter>
        <Button
          type="submit"
          variant={restore ? "destructive" : "default"}
          disabled={busy}
        >
          {busy ? "One moment…" : restore ? "Replace everything" : "Download"}
        </Button>
      </DialogFooter>
    </form>
  )
}
