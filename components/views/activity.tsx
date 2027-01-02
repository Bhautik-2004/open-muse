"use client"

import { BotFace } from "@/components/bot-face"
import { Empty, LIST, ViewBody, ViewHeader } from "@/components/view-header"
import { useFetch } from "@/hooks/use-fetch"
import { dateTime } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Approval } from "@/lib/types"
import { cn } from "@/lib/utils"

const STATUS = {
  pending: "Waiting",
  approved: "Allowed",
  denied: "Denied",
  expired: "Expired",
}

export function ActivityView({ menu }: { menu: React.ReactNode }) {
  const pending = useStore((s) => s.approvals.length)
  return (
    <>
      <ViewHeader title="Approvals" menu={menu} />
      <ViewBody>
        <Log key={pending} />
      </ViewBody>
    </>
  )
}

function Log() {
  const { data, error } = useFetch<Approval[]>("/approvals")
  const bots = useStore((s) => s.bots)
  if (error) return <Empty title="Could not load the log">{error}</Empty>
  if (data?.length === 0)
    return (
      <Empty title="Nothing has needed you yet">
        Every decision you make about a bot’s actions is recorded here.
      </Empty>
    )
  return (
    <ul className={LIST}>
      {data?.map((a) => {
        const bot = bots.find((b) => b.id === a.bot_id)
        const extra =
          typeof a.detail.command === "string" ? a.detail.command : a.note
        return (
          <li key={a.id}>
            <a
              href={`#/c/${a.conversation_id}`}
              className="flex items-center gap-3 rounded-lg py-3 text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {bot && (
                <BotFace seed={bot.slug} color={bot.color} shape={bot.shape} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{a.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {dateTime(a.created)}
                  {extra && <span className="font-mono"> · {extra}</span>}
                </span>
              </span>
              <span
                className={cn(
                  "text-xs text-muted-foreground",
                  a.status === "pending" && "text-attention"
                )}
              >
                {a.kind === "takeover" && a.status === "approved"
                  ? "Done"
                  : STATUS[a.status]}
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
