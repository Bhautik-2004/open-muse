"use client"

import { XIcon } from "lucide-react"
import { useState } from "react"

import { Computer } from "@/components/panel/computer"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Field } from "@/components/view-header"
import { go } from "@/hooks/use-route"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Conversation } from "@/lib/types"

/** Show a bot once how something is done in the browser. It turns what it saw into a skill you review. */
export function TeachDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [recording, setRecording] = useState(false)

  function close(open: boolean) {
    if (!open && recording) {
      // Leaving in the middle throws the recording away and gives the browser back.
      void attempt(api("/computer/record/stop", "POST"))
      setRecording(false)
    }
    props.onOpenChange(open)
  }

  return (
    <Dialog open={props.open} onOpenChange={close}>
      <DialogContent
        className={
          recording
            ? "max-h-[98svh] overflow-y-auto sm:max-w-[min(97vw,calc((98svh-13rem)*1.6))]"
            : "max-h-[92svh] overflow-y-auto sm:max-w-lg"
        }
      >
        <Steps
          recording={recording}
          onRecording={setRecording}
          onDone={() => props.onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function Steps(props: {
  recording: boolean
  onRecording: (recording: boolean) => void
  onDone: () => void
}) {
  const { recording, onRecording } = props
  const bots = useStore((s) => s.bots)
  const local = useStore((s) => s.local)
  const people = bots.map((b) => ({ value: b.id, label: b.name }))
  const [botId, setBotId] = useState(bots[0]?.id ?? "")
  const [task, setTask] = useState("")
  const [notes, setNotes] = useState("")
  const [steps, setSteps] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const name = bots.find((b) => b.id === botId)?.name

  async function run<T>(action: Promise<T>) {
    setBusy(true)
    const result = await attempt(action)
    setBusy(false)
    return result
  }

  async function start(event: React.FormEvent) {
    event.preventDefault()
    const body = { bot_id: botId }
    if (await run(api("/computer/record", "POST", body).then(() => true)))
      onRecording(true)
  }

  async function stop() {
    const seen = await run(api<string[]>("/computer/record/stop", "POST"))
    onRecording(false)
    if (seen) setSteps(seen)
  }

  async function teach() {
    const body = { bot_id: botId, task, notes, steps }
    const chat = await run(api<Conversation>("/skills/teach", "POST", body))
    if (!chat) return
    await useStore.getState().refresh()
    props.onDone()
    go(`c/${chat.id}`)
  }

  if (recording)
    return (
      <>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-destructive motion-safe:animate-pulse" />
            Recording: {task}
          </DialogTitle>
          <DialogDescription>
            {local
              ? "Do it once in the browser window that opened on your desktop."
              : "Do it once in the browser below."}{" "}
            Clicks, choices and what you type are noted. Passwords are not.
          </DialogDescription>
        </DialogHeader>
        {!local && (
          <div className="-mx-4 flex min-w-0 flex-col">
            <Computer recording />
          </div>
        )}
        <DialogFooter>
          <Button onClick={stop} disabled={busy}>
            I’m done
          </Button>
        </DialogFooter>
      </>
    )

  if (steps)
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            {steps.length ? "This is what was noted" : "Nothing was noted"}
          </DialogTitle>
          <DialogDescription>
            {steps.length
              ? `Take out anything ${name} should not read. It writes a skill from the rest, and you review that before it is saved.`
              : "Only what happens in the browser counts. Try again, and do the steps there."}
          </DialogDescription>
        </DialogHeader>
        {!!steps.length && (
          <>
            <ol className="max-h-[40svh] divide-y overflow-y-auto rounded-2xl bg-muted px-3 text-sm">
              {steps.map((step, i) => (
                <li
                  key={`${i}-${step}`}
                  className="flex items-start gap-2 py-2"
                >
                  <span className="w-5 shrink-0 text-right text-muted-foreground tabular-nums">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 wrap-anywhere">{step}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove step ${i + 1}`}
                    onClick={() => setSteps(steps.filter((_, at) => at !== i))}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ol>
            <Field
              label="What matters"
              htmlFor="teach-notes"
              hint="Optional. What the clicks do not show: why, what changes each time, when to stop and ask."
            >
              <Textarea
                id="teach-notes"
                rows={3}
                maxLength={5000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setSteps(null)}>
            Start over
          </Button>
          {!!steps.length && (
            <Button onClick={teach} disabled={busy}>
              Let {name} write the skill
            </Button>
          )}
        </DialogFooter>
      </>
    )

  return (
    <form onSubmit={start} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Show a bot how</DialogTitle>
        <DialogDescription>
          Do a task once in the bots’ browser. A bot watches, and writes it down
          as a skill they can all follow.
        </DialogDescription>
      </DialogHeader>
      <Field label="What will you show?" htmlFor="teach-task">
        <Input
          id="teach-task"
          required
          maxLength={200}
          value={task}
          onChange={(e) => setTask(e.target.value)}
          placeholder="Export last month’s sales report"
        />
      </Field>
      <Field label="Who learns it">
        <Select
          items={people}
          value={botId}
          onValueChange={(v) => setBotId(String(v))}
        >
          <SelectTrigger className="w-full" aria-label="Who learns it">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {people.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <DialogFooter>
        <Button type="submit" disabled={busy || !task.trim() || !botId}>
          {busy ? "Opening the browser…" : "Start recording"}
        </Button>
      </DialogFooter>
    </form>
  )
}
