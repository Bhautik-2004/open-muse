"use client"

import { useState } from "react"
import { toast } from "sonner"

import { BotFace } from "@/components/bot-face"
import { Section } from "@/components/settings/section"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, LIST } from "@/components/view-header"
import { useFetch } from "@/hooks/use-fetch"
import { api, attempt } from "@/lib/api"
import { compact } from "@/lib/format"
import { useStore } from "@/lib/store"
import { cn } from "@/lib/utils"

type Amount = { input: number; output: number }
type Report = {
  today: number
  limit: number
  days: (Amount & { day: string })[]
  bots: (Amount & { bot_id: string; today: number })[]
}

export function Usage() {
  const { data, reload } = useFetch<Report>("/spending")
  const bots = useStore((s) => s.bots)
  const saved = useStore((s) => s.settings.daily_tokens)
  const [limit, setLimit] = useState(saved ? String(saved) : "")
  const month = data?.days.reduce((n, d) => n + d.input + d.output, 0) ?? 0

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const body = { daily_tokens: Number(limit) || 0 }
    if (await attempt(api("/settings", "PATCH", body).then(() => true))) {
      toast.success(
        body.daily_tokens ? "Bots pause at this limit." : "No limit"
      )
      reload()
    }
  }

  return (
    <Section
      title="Usage"
      text="What models read and wrote, in tokens. What that costs depends on the model and your plan, so check the provider’s own bill for money."
    >
      {data && (
        <>
          <p className="mb-3 text-sm">
            <span className="font-medium tabular-nums">
              {compact(data.today)}
            </span>{" "}
            <span className="text-muted-foreground">
              {data.limit
                ? `of ${compact(data.limit)} tokens today`
                : "tokens today, with no limit"}
              , {compact(month)} in the last 30 days
            </span>
          </p>
          <ul className={cn(LIST, "mb-3")}>
            {data.bots.map((row) => {
              const bot = bots.find((b) => b.id === row.bot_id)
              return (
                <li
                  key={row.bot_id}
                  className="flex min-h-12 items-center gap-3 py-2 text-sm"
                >
                  <BotFace
                    seed={bot?.slug ?? "gone"}
                    color={bot?.color ?? "teal"}
                    shape={bot?.shape}
                    className="size-6"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {bot?.name ?? "Removed bot"}
                  </span>
                  <span className="text-right text-xs text-muted-foreground tabular-nums">
                    <span className="block">{compact(row.today)} today</span>
                    <span className="block">
                      {compact(row.input + row.output)} in 30 days
                    </span>
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <form
        onSubmit={save}
        className="grid items-end gap-3 rounded-2xl bg-card p-4 sm:grid-cols-[1fr_auto]"
      >
        <Field
          label="Daily limit for all bots, in tokens"
          htmlFor="daily-tokens"
          hint="Leave empty for no limit. At the limit, chats, routines and check-ins pause until midnight. The last answer can go over it: Claude Code and Codex only report what they used when they finish."
        >
          <Input
            id="daily-tokens"
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder="2000000"
          />
        </Field>
        <Button
          type="submit"
          variant="outline"
          className="sm:mt-6.5 sm:mb-auto"
        >
          Save
        </Button>
      </form>
    </Section>
  )
}
