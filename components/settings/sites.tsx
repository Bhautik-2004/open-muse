"use client"

import { PlusIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Section } from "@/components/settings/section"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Field } from "@/components/view-header"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Settings } from "@/lib/types"

export function Sites() {
  const { sites, blocked_sites, closed_network } = useStore((s) => s.settings)
  const [only, setOnly] = useState(sites.only)
  const [text, setText] = useState(sites.hosts.join("\n"))

  async function save(next: { only: boolean; text: string }) {
    const body = {
      sites: { only: next.only, hosts: next.text.split(/[\s,]+/) },
    }
    const saved = await attempt(api<Settings>("/settings", "PATCH", body))
    if (!saved) return
    setOnly(saved.sites.only)
    setText(saved.sites.hosts.join("\n"))
    toast.success(
      saved.sites.only
        ? `Bots can reach ${saved.sites.hosts.length} ${saved.sites.hosts.length === 1 ? "site" : "sites"}.`
        : "Bots can reach every site."
    )
  }

  return (
    <Section
      title="Allowed sites"
      text={
        closed_network
          ? "The computer’s network is closed, so this list holds for everything on it: the browser, the shell, and programs bots install."
          : "This list holds for the browser and for reading pages. Commands in the shell can still reach other sites. To close that too, start Open Muse with docker-compose.locked.yml."
      }
    >
      <form
        className="grid gap-4 rounded-2xl bg-card p-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save({ only, text })
        }}
      >
        <label className="flex items-center justify-between gap-4 text-sm">
          <span>
            Only let bots reach the sites below
            <span className="block text-xs text-muted-foreground">
              Applies to you as well while you have control of the browser.
            </span>
          </span>
          <Switch checked={only} onCheckedChange={setOnly} />
        </label>
        {only && (
          <Field
            label="Sites"
            htmlFor="sites"
            hint="One per line. example.com includes its subdomains. Pages often load pictures and scripts from other addresses; what was missing shows up here."
          >
            <Textarea
              id="sites"
              rows={5}
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"example.com\nwikipedia.org"}
              className="max-h-60 font-mono text-xs"
            />
          </Field>
        )}
        {only && !!blocked_sites.length && (
          <div className="text-sm">
            <p className="mb-2 text-xs text-muted-foreground">
              Blocked lately. Add one if you trust it:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {blocked_sites.map((host) => (
                <Button
                  key={host}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="max-w-full font-mono text-xs"
                  aria-label={`Allow ${host}`}
                  onClick={() => void save({ only, text: `${text}\n${host}` })}
                >
                  <PlusIcon /> <span className="truncate">{host}</span>
                </Button>
              ))}
            </div>
          </div>
        )}
        <div>
          <Button type="submit" variant="outline">
            Save
          </Button>
        </div>
      </form>
    </Section>
  )
}
