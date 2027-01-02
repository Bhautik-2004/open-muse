"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { api, attempt } from "@/lib/api"
import type { Conversation } from "@/lib/types"

export function RenameChat(props: {
  chat: Conversation
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <Form chat={props.chat} onDone={() => props.onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function Form({ chat, onDone }: { chat: Conversation; onDone: () => void }) {
  const [title, setTitle] = useState(chat.title)
  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault()
        const body = { title: title.trim() }
        if (
          await attempt(
            api(`/conversations/${chat.id}`, "PATCH", body).then(() => true)
          )
        )
          onDone()
      }}
    >
      <DialogHeader>
        <DialogTitle>Rename chat</DialogTitle>
      </DialogHeader>
      <Input
        aria-label="Name"
        required
        maxLength={100}
        value={title}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTitle(e.target.value)}
      />
      <DialogFooter>
        <Button type="submit" disabled={!title.trim()}>
          Save
        </Button>
      </DialogFooter>
    </form>
  )
}
