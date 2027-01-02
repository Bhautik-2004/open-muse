"use client"

import { MailIcon, SendIcon } from "lucide-react"
import { useId, useState } from "react"

import {
  act,
  CopyButton,
  Outcome,
  Shell,
  useBusy,
  type CardProps,
} from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useStore } from "@/lib/store"

const GMAIL = "https://gmailmcp.googleapis.com/"

export function EmailCard({ card, message }: CardProps<"email">) {
  const id = useId()
  const { status, final } = card.state
  const start = final ?? card
  const [to, setTo] = useState(start.to.join(", "))
  const [cc, setCc] = useState(start.cc.join(", "))
  const [subject, setSubject] = useState(start.subject)
  const [body, setBody] = useState(start.body)
  /** What Gmail says it will send, when that differs from what is here. */
  const [confirm, setConfirm] = useState("")
  const [busy, run] = useBusy()
  const gmail = useStore((s) =>
    s.connectors.some(
      (c) => c.status === "connected" && c.config.url?.startsWith(GMAIL)
    )
  )

  if (status === "sent" && final)
    return (
      <Shell title={final.subject || "Email"}>
        <p className="mb-3 wrap-anywhere text-muted-foreground">
          To {[...final.to, ...final.cc].join(", ")}
        </p>
        <p className="mb-4 max-h-80 overflow-y-auto wrap-anywhere whitespace-pre-wrap">
          {final.body}
        </p>
        <Outcome>You sent this.</Outcome>
      </Shell>
    )

  const submit = (action: "send" | "save", confirmed = "") =>
    run(action, async () => {
      const result = await act<{ confirm?: string }>(message, card, action, {
        to,
        cc,
        subject,
        body,
        confirmed,
      })
      if (result) setConfirm(result.confirm ?? "")
    })
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value)
    setConfirm("")
  }
  const query = Object.entries({ cc, subject, body })
    .filter(([, value]) => value)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&")
  const mail = `mailto:${to
    .split(/[,;]/)
    .map((a) => encodeURIComponent(a.trim()))
    .join(",")}?${query}`

  return (
    <Shell title="Email draft">
      <fieldset disabled={!!busy} className="space-y-2">
        {(
          [
            ["To", to, edit(setTo), "name@example.com"],
            ["Cc", cc, edit(setCc), ""],
            ["Subject", subject, edit(setSubject), ""],
          ] as const
        ).map(([label, value, set, hint]) => (
          <div key={label} className="flex items-center gap-2">
            <label
              htmlFor={`${id}-${label}`}
              className="w-14 shrink-0 text-muted-foreground"
            >
              {label}
            </label>
            <Input
              id={`${id}-${label}`}
              value={value}
              placeholder={hint}
              onChange={(e) => set(e.target.value)}
            />
          </div>
        ))}
        <Textarea
          aria-label="Text of the email"
          className="max-h-96 min-h-40"
          value={body}
          onChange={(e) => edit(setBody)(e.target.value)}
        />
      </fieldset>
      {confirm && (
        <div
          role="alert"
          className="mt-3 space-y-3 rounded-2xl bg-attention/10 p-3"
        >
          <p className="font-medium">Gmail shows this a little differently</p>
          <p className="max-h-60 overflow-y-auto wrap-anywhere whitespace-pre-wrap text-muted-foreground">
            {confirm}
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => submit("send", confirm)}>
              Send it like this
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirm("")}>
              Go back
            </Button>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {gmail ? (
          <>
            {!confirm && (
              <Button
                size="sm"
                disabled={!!busy || !to.trim()}
                onClick={() => submit("send")}
              >
                <SendIcon />
                {busy === "send" ? "Sending" : "Send"}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={!!busy}
              onClick={() => submit("save")}
            >
              {busy === "save" ? "Saving" : "Save draft"}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            nativeButton={false}
            render={<a href={mail} target="_blank" rel="noreferrer" />}
          >
            <MailIcon />
            Open in mail app
          </Button>
        )}
        <CopyButton text={body} />
      </div>
      {status === "saved" ? (
        <div className="mt-3">
          <Outcome>Saved in your Gmail drafts.</Outcome>
        </div>
      ) : (
        !gmail && (
          <p className="mt-3 text-xs text-muted-foreground">
            Connect Gmail under Connectors to send from here.
          </p>
        )
      )}
    </Shell>
  )
}
