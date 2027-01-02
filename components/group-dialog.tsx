"use client"

import { useState } from "react"

import { BotFace } from "@/components/bot-face"
import { startChat } from "@/components/sidebar"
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
import type { Conversation } from "@/lib/types"

const MAX = 6

export function GroupDialog(props: {
  /** The group to change. Without one it makes a new group. */
  group?: Conversation
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <Form group={props.group} onDone={() => props.onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function Form({ group, onDone }: { group?: Conversation; onDone: () => void }) {
  const bots = useStore((s) => s.bots)
  const [title, setTitle] = useState(group?.title ?? "")
  const [chosen, setChosen] = useState(() =>
    bots
      .map((b) => b.id)
      .filter((id) => group?.bot_ids.includes(id))
      .sort((a, b) => group!.bot_ids.indexOf(a) - group!.bot_ids.indexOf(b))
  )

  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!group) {
          onDone()
          return startChat(chosen, title.trim())
        }
        const same = chosen.join() === group.bot_ids.join()
        const body = {
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(same ? {} : { bot_ids: chosen }),
        }
        if (
          await attempt(
            api(`/conversations/${group.id}`, "PATCH", body).then(() => true)
          )
        )
          onDone()
      }}
    >
      <DialogHeader>
        <DialogTitle>{group ? "Edit group" : "New group"}</DialogTitle>
        <DialogDescription>
          Two to six bots in one chat. The first you pick leads: it answers when
          nobody is mentioned.
          {group && " Someone new can read everything said so far."}
        </DialogDescription>
      </DialogHeader>
      <Field label="Name" htmlFor="group-name">
        <Input
          id="group-name"
          maxLength={100}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Launch team"
        />
      </Field>
      <ul className="max-h-72 space-y-0.5 overflow-y-auto">
        {bots.map((bot) => {
          const at = chosen.indexOf(bot.id)
          return (
            <li key={bot.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-sm hover:bg-accent">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={at >= 0}
                  disabled={at < 0 && chosen.length >= MAX}
                  onChange={() =>
                    setChosen(
                      at >= 0
                        ? chosen.filter((c) => c !== bot.id)
                        : [...chosen, bot.id]
                    )
                  }
                />
                <BotFace seed={bot.slug} color={bot.color} shape={bot.shape} />
                <span className="min-w-0 flex-1 truncate">
                  {bot.name}{" "}
                  <span className="text-muted-foreground">{bot.role}</span>
                </span>
                {at === 0 && (
                  <span className="text-xs text-muted-foreground">Leads</span>
                )}
              </label>
            </li>
          )
        })}
      </ul>
      <DialogFooter>
        <Button type="submit" disabled={chosen.length < 2}>
          {group ? "Save" : "Create group"}
        </Button>
      </DialogFooter>
    </form>
  )
}
