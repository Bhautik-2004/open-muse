"use client"

import { PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"

import { TeachDialog } from "@/components/teach-dialog"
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
import { Textarea } from "@/components/ui/textarea"
import { Field, LIST, ViewBody, ViewHeader } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { PRESETS } from "@/lib/skills"
import { useStore } from "@/lib/store"
import type { Skill } from "@/lib/types"
import { cn } from "@/lib/utils"

type Draft = Omit<Skill, "id"> & { id?: string }

export function SkillsView({ menu }: { menu: React.ReactNode }) {
  const skills = useStore((s) => s.skills)
  const [editing, setEditing] = useState<Draft | null>(null)
  const [adding, setAdding] = useState("")
  const [teaching, setTeaching] = useState(false)
  const hasBots = useStore((s) => s.bots.length > 0)
  const shelf = PRESETS.map(({ group, skills: presets }) => ({
    group,
    presets: presets.filter((p) => !skills.some((s) => s.name === p.name)),
  })).filter(({ presets }) => presets.length)

  async function add(preset: Draft) {
    setAdding(preset.name)
    await attempt(api("/skills", "POST", preset))
    setAdding("")
  }
  return (
    <>
      <ViewHeader title="Skills" menu={menu}>
        <Button
          variant="outline"
          disabled={!hasBots}
          onClick={() => setTeaching(true)}
        >
          Show a bot how
        </Button>
        <Button
          onClick={() => setEditing({ name: "", description: "", body: "" })}
        >
          New skill
        </Button>
      </ViewHeader>
      <ViewBody>
        <p className="max-w-prose text-sm text-muted-foreground">
          A skill is a written process any bot can follow. After a task goes
          well, tell the bot to save it as a skill and review what it wrote. Or
          show a bot once how you do it.
        </p>
        <ul className={cn(LIST, "mt-4")}>
          {skills.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="w-full rounded-lg py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setEditing(s)}
              >
                <span className="block text-sm font-medium hover:underline">
                  {s.name}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {s.description}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!!shelf.length && (
          <section className="mt-10">
            <h2 className="text-base font-semibold">Ready-made skills</h2>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Open one to read or change it first. Add the ones you will use:
              bots look through your whole list each time.
            </p>
            {shelf.map(({ group, presets }) => (
              <div key={group} className="mt-6">
                <h3 className="text-sm font-medium text-muted-foreground">
                  {group}
                </h3>
                <ul className={cn(LIST, "mt-2")}>
                  {presets.map((p) => (
                    <li key={p.name} className="flex items-center gap-3">
                      <button
                        type="button"
                        className="min-w-0 flex-1 rounded-lg py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => setEditing(p)}
                      >
                        <span className="block text-sm font-medium hover:underline">
                          {p.name}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {p.description}
                        </span>
                      </button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={adding === p.name}
                        aria-label={`Add ${p.name}`}
                        onClick={() => add(p)}
                      >
                        <PlusIcon /> Add
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}
      </ViewBody>
      <TeachDialog open={teaching} onOpenChange={setTeaching} />
      <Dialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
          {editing && <Form skill={editing} onDone={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

function Form({ skill, onDone }: { skill: Draft; onDone: () => void }) {
  const [draft, setDraft] = useState(skill)
  async function save(event: React.FormEvent) {
    event.preventDefault()
    const path = skill.id ? `/skills/${skill.id}` : "/skills"
    if (
      await attempt(
        api(path, skill.id ? "PUT" : "POST", draft).then(() => true)
      )
    )
      onDone()
  }
  return (
    <form onSubmit={save} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>
          {skill.id ? "Edit skill" : skill.name ? "Add skill" : "New skill"}
        </DialogTitle>
        <DialogDescription>
          Bots see the name and description, and load the instructions when they
          apply.
        </DialogDescription>
      </DialogHeader>
      <Field label="Name" htmlFor="skill-name">
        <Input
          id="skill-name"
          required
          maxLength={60}
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          placeholder="weekly-report"
        />
      </Field>
      <Field label="When to use it" htmlFor="skill-description">
        <Input
          id="skill-description"
          required
          maxLength={500}
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          placeholder="Writing the Friday status report"
        />
      </Field>
      <Field
        label="Instructions"
        htmlFor="skill-body"
        hint="Markdown. Steps, decision rules, and what good looks like."
      >
        <Textarea
          id="skill-body"
          required
          rows={14}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          className="max-h-[45vh] font-mono text-xs"
        />
      </Field>
      <DialogFooter>
        {skill.id && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            onClick={async () => {
              await attempt(api(`/skills/${skill.id}`, "DELETE"))
              onDone()
            }}
          >
            <Trash2Icon /> Delete
          </Button>
        )}
        <Button type="submit">
          {skill.id ? "Save" : skill.name ? "Add skill" : "Create skill"}
        </Button>
      </DialogFooter>
    </form>
  )
}
