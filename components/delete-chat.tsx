"use client"

import { ConfirmDelete } from "@/components/confirm-delete"
import { go, useRoute } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Conversation } from "@/lib/types"

export function DeleteChat(props: {
  chat: Conversation
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { chat } = props
  const { view, id } = useRoute()
  const conversations = useStore((s) => s.conversations)

  async function remove() {
    const done = await attempt(
      api(`/conversations/${chat.id}`, "DELETE").then(() => true)
    )
    if (!done || view !== "c" || id !== chat.id) return
    // Stay with the same bot if it has another chat.
    const next = conversations.find(
      (c) =>
        c.id !== chat.id &&
        chat.kind === "dm" &&
        c.kind === "dm" &&
        c.bot_ids[0] === chat.bot_ids[0]
    )
    go(next ? `c/${next.id}` : "")
  }

  return (
    <ConfirmDelete
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Delete this chat?"
      description={`“${chat.title}” is deleted for good, and stops if a bot is working in it. Files and memories stay.`}
      onConfirm={remove}
    />
  )
}
