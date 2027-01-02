"use client"

import { useState } from "react"

import { BotFace } from "@/components/bot-face"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"

export function AuthScreen({ mode }: { mode: "setup" | "login" | "offline" }) {
  const checkAuth = useStore((s) => s.checkAuth)
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      await api(`/auth/${mode}`, "POST", { password })
      if (mode === "setup") {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
        await attempt(api("/settings", "PATCH", { timezone }))
      }
      await checkAuth()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-svh place-items-center bg-sidebar p-6">
      <div className="w-full max-w-sm">
        {/* They look away while you type your password. */}
        <div className="flex justify-center gap-2">
          {[
            { seed: "miles", color: "coral", size: "size-20" },
            { seed: "ada", color: "teal", size: "size-24" },
            { seed: "linus", color: "amber", size: "size-20" },
          ].map((bot, i) => (
            <BotFace
              key={bot.seed}
              seed={bot.seed}
              color={bot.color}
              mood={password || mode === "offline" ? "asleep" : "idle"}
              gaze
              className={`${bot.size} -mb-4 self-end`}
              style={{ "--enter": `${i * 90}ms` } as React.CSSProperties}
            />
          ))}
        </div>
        <div className="relative rounded-4xl bg-card p-6 shadow-float">
          {mode === "offline" ? (
            <>
              <h1 className="text-lg font-semibold tracking-tight">
                The server is not answering
              </h1>
              <p className="mt-1 mb-5 text-sm text-muted-foreground">
                Check that it is running, then try again.
              </p>
              <Button
                size="lg"
                className="w-full"
                onClick={() => void checkAuth()}
              >
                Try again
              </Button>
            </>
          ) : (
            <form onSubmit={submit}>
              <h1 className="text-lg font-semibold tracking-tight">
                {mode === "setup" ? "Set a password" : "Welcome back"}
              </h1>
              <p className="mt-1 mb-5 text-sm text-muted-foreground">
                {mode === "setup"
                  ? "It protects your bots, their computer and your saved keys. There is no way to recover it by email."
                  : "Your bots kept working while you were away."}
              </p>
              <Label htmlFor="password" className="mb-1.5">
                Password
              </Label>
              <Input
                id="password"
                type="password"
                autoFocus
                autoComplete={
                  mode === "setup" ? "new-password" : "current-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={!!error}
                aria-describedby="password-error"
              />
              <p
                id="password-error"
                role="alert"
                className="mt-1.5 min-h-5 text-sm text-destructive"
              >
                {error}
              </p>
              <Button
                type="submit"
                size="lg"
                className="mt-2 w-full"
                disabled={busy || !password}
              >
                {mode === "setup" ? "Set password" : "Sign in"}
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
