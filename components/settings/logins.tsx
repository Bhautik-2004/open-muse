"use client"

import { KeyRoundIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"

import { ConfirmDelete } from "@/components/confirm-delete"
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
import { Field, LIST } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Login } from "@/lib/types"
import { cn } from "@/lib/utils"

export function Logins() {
  const logins = useStore((s) => s.logins)
  const [editing, setEditing] = useState<Login | "new" | null>(null)
  const [deleting, setDeleting] = useState<Login | null>(null)
  return (
    <Section
      title="Logins"
      text="Bots can sign in with these without seeing the password: it is filled into the page for them, only on the site it belongs to, and only after you allow it, unless the bot has full autonomy. The browser stays signed in for all your bots, so save accounts you would let them use."
    >
      <ul className={cn(LIST, "mb-3")}>
        {logins.map((login) => (
          <li key={login.id} className="flex items-center gap-3 py-2 text-sm">
            <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
            <button
              type="button"
              className="min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setEditing(login)}
            >
              <span className="block truncate font-medium hover:underline">
                {login.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {new URL(login.url).host}
                {login.username && `, ${login.username}`}
                {login.has_code && ", with one-time codes"}
              </span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${login.name}`}
              onClick={() => setDeleting(login)}
            >
              <Trash2Icon />
            </Button>
          </li>
        ))}
      </ul>
      <Button variant="outline" onClick={() => setEditing("new")}>
        Add login
      </Button>
      <Dialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md">
          {editing && (
            <Form
              login={editing === "new" ? undefined : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDelete
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete the login ${deleting?.name}?`}
        description="Bots can no longer sign in with it. Where the browser is already signed in, it stays that way."
        onConfirm={() => attempt(api(`/logins/${deleting!.id}`, "DELETE"))}
      />
    </Section>
  )
}

function Form({ login, onDone }: { login?: Login; onDone: () => void }) {
  const [draft, setDraft] = useState({
    name: login?.name ?? "",
    url: login?.url ?? "",
    username: login?.username ?? "",
    password: "",
    totp: "",
  })
  const [saving, setSaving] = useState(false)
  const field = (key: keyof typeof draft) => ({
    id: `login-${key}`,
    value: draft[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setDraft({ ...draft, [key]: e.target.value }),
  })

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    const body = {
      ...draft,
      // Left empty while editing means: keep what is saved.
      password: draft.password || (login ? null : ""),
      totp: draft.totp || (login ? null : ""),
    }
    const path = login ? `/logins/${login.id}` : "/logins"
    const saved = await attempt(
      api(path, login ? "PUT" : "POST", body).then(() => true)
    )
    setSaving(false)
    if (saved) onDone()
  }

  return (
    <form onSubmit={save} className="grid gap-4" autoComplete="off">
      <DialogHeader>
        <DialogTitle>{login ? "Edit login" : "Add login"}</DialogTitle>
        <DialogDescription>
          Encrypted on your server. Bots see the name, site and user name.
        </DialogDescription>
      </DialogHeader>
      <Field label="Name" htmlFor="login-name">
        <Input
          {...field("name")}
          required
          maxLength={60}
          placeholder="Company shop"
        />
      </Field>
      <Field
        label="Site"
        htmlFor="login-url"
        hint="It is only filled in on this site and its subdomains."
      >
        <Input {...field("url")} required placeholder="https://example.com" />
      </Field>
      <Field label="User name or email" htmlFor="login-username">
        <Input {...field("username")} autoComplete="off" />
      </Field>
      <Field label="Password" htmlFor="login-password">
        <Input
          {...field("password")}
          type="password"
          required={!login}
          autoComplete="new-password"
          placeholder={login ? "Unchanged" : undefined}
        />
      </Field>
      <Field
        label="Two-factor key"
        htmlFor="login-totp"
        hint="Optional. The text sites show next to the QR code. With it, Open Muse makes the one-time codes too, so this login no longer needs your phone."
      >
        <Input
          {...field("totp")}
          type="password"
          autoComplete="off"
          placeholder={login?.has_code ? "Unchanged" : undefined}
        />
      </Field>
      <DialogFooter>
        <Button type="submit" disabled={saving}>
          {login ? "Save" : "Add login"}
        </Button>
      </DialogFooter>
    </form>
  )
}
