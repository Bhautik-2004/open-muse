"use client"

import { XIcon } from "lucide-react"

import { About } from "@/components/panel/about"
import { Computer } from "@/components/panel/computer"
import { Files } from "@/components/panel/files"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import type { Approval, Bot } from "@/lib/types"

export type PanelTab = "computer" | "files" | "about"

export function Panel(props: {
  tab: PanelTab
  /** Slides in, because the user just opened it. */
  moved: boolean
  onTab: (tab: PanelTab) => void
  onClose: () => void
  bots: Bot[]
  approvals: Approval[]
  onEdit: () => void
}) {
  return (
    <Tabs
      value={props.tab}
      onValueChange={(v) => props.onTab(v as PanelTab)}
      className={cn(
        "flex min-w-0 flex-col gap-0 max-xl:absolute max-xl:inset-0 max-xl:z-20 max-xl:bg-background",
        props.moved && "panel-in",
        props.tab === "computer" ? "xl:w-[46%] xl:max-w-4xl" : "xl:w-85"
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-2 max-xl:px-3">
        <TabsList className="min-w-0 flex-1 max-xl:max-w-85">
          <TabsTrigger value="about">Profile</TabsTrigger>
          <TabsTrigger value="computer">Computer</TabsTrigger>
          <TabsTrigger value="files">Files</TabsTrigger>
        </TabsList>
        <Button
          variant="secondary"
          size="icon-sm"
          className="ml-auto text-muted-foreground"
          onClick={props.onClose}
          aria-label="Close panel"
        >
          <XIcon />
        </Button>
      </div>
      <TabsContent value="computer" className="flex min-h-0 flex-1 flex-col">
        <Computer
          takeover={props.approvals.find((a) => a.kind === "takeover")}
        />
      </TabsContent>
      <TabsContent
        value="files"
        className="min-h-0 flex-1 overflow-y-auto max-xl:px-3"
      >
        <Files home={props.bots.length === 1 ? props.bots[0].slug : ""} />
      </TabsContent>
      <TabsContent
        value="about"
        className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-4 max-xl:px-3"
      >
        {props.bots.map((bot) => (
          <About
            key={bot.id}
            bot={bot}
            onEdit={props.bots.length === 1 ? props.onEdit : undefined}
          />
        ))}
      </TabsContent>
    </Tabs>
  )
}
