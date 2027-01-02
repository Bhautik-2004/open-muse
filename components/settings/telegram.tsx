"use client"

import { useState } from "react"

import { Section } from "@/components/settings/section"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"

const LINK =
  "font-medium text-foreground underline underline-offset-2 hover:no-underline"

export function TelegramSection() {
  const telegram = useStore((s) => s.telegram)
  const [token, setToken] = useState("")
  const [busy, setBusy] = useState(false)

  async function act(path: string, method: string, body?: unknown) {
    setBusy(true)
    const done = await attempt(api(path, method, body).then(() => true))
    if (done) {
      setToken("")
      await useStore
        .getState()
        .refresh()
        .catch(() => {})
    }
    setBusy(false)
  }

  return (
    <Section
      title="Telegram"
      text="Write to your bots from your phone, get their answers, and allow or deny what they ask. Works at home without a public address. What goes through it can be read by Telegram."
    >
      <div className="rounded-2xl bg-card p-4 text-sm">
        {telegram.status === "off" ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void act("/telegram", "POST", { token })
            }}
          >
            <Field
              label="Bot token"
              htmlFor="telegram-token"
              hint={
                <>
                  In Telegram, open{" "}
                  <a
                    className={LINK}
                    href="https://t.me/BotFather"
                    target="_blank"
                    rel="noreferrer"
                  >
                    @BotFather
                  </a>
                  , send /newbot, and paste the token it gives you.
                </>
              }
            >
              <Input
                id="telegram-token"
                type="password"
                autoComplete="off"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <div>
              <Button type="submit" variant="outline" disabled={busy}>
                {busy ? "Connecting…" : "Connect"}
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-3">
            {telegram.error && (
              <p role="alert" className="text-destructive">
                {telegram.error}
              </p>
            )}
            {telegram.status === "connected" ? (
              <p>
                Connected to {telegram.owner} through{" "}
                <a
                  className={LINK}
                  href={`https://t.me/${telegram.username}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  @{telegram.username}
                </a>
                . Nobody else who writes to it is heard.
              </p>
            ) : telegram.link ? (
              <p>
                Now open{" "}
                <a
                  className={LINK}
                  href={telegram.link}
                  target="_blank"
                  rel="noreferrer"
                >
                  this link
                </a>{" "}
                in Telegram and press Start. Whoever does that first is the one
                your bots listen to, so keep it to yourself. It works for 15
                minutes.
              </p>
            ) : (
              <p>The link ran out before it was opened.</p>
            )}
            <div className="flex gap-2">
              {telegram.status === "pairing" && !telegram.link && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act("/telegram/link", "POST")}
                >
                  New link
                </Button>
              )}
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void act("/telegram", "DELETE")}
              >
                Disconnect
              </Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  )
}
