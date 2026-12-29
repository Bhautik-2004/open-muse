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
import { useStore } from "@/lib/store"

const MAX = 6

export function GroupDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <Form onDone={() => props.onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function Form({ onDone }: { onDone: () => void }) {
  const bots = useStore((s) => s.bots)
  const [title, setTitle] = useState("")
  const [chosen, setChosen] = useState<string[]>([])

  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault()
        onDone()
        await startChat(chosen, title.trim())
      }}
    >
      <DialogHeader>
        <DialogTitle>New group</DialogTitle>
        <DialogDescription>
          Two to six bots in one chat. The first you pick leads: it answers when
          nobody is mentioned.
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
              <label className="flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1.5 text-sm hover:bg-muted">
                <input
                  type="checkbox"
                  className="accent-foreground"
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
          Create group
        </Button>
      </DialogFooter>
    </form>
  )
}
