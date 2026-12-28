"use client"

import { XIcon } from "lucide-react"

import { About } from "@/components/panel/about"
import { Computer } from "@/components/panel/computer"
import { Files } from "@/components/panel/files"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { Approval, Bot } from "@/lib/types"

export type PanelTab = "computer" | "files" | "about"

export function Panel(props: {
  tab: PanelTab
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
      className="panel-in flex min-w-0 flex-col gap-0 max-lg:absolute max-lg:inset-0 lg:w-[46%] lg:max-w-4xl lg:border-l"
    >
      <div className="flex h-16 shrink-0 items-center gap-2 border-b px-3">
        <TabsList>
          <TabsTrigger value="computer">Computer</TabsTrigger>
          <TabsTrigger value="files">Files</TabsTrigger>
          <TabsTrigger value="about">Memory</TabsTrigger>
        </TabsList>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon"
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
      <TabsContent value="files" className="min-h-0 flex-1 overflow-y-auto">
        <Files home={props.bots.length === 1 ? props.bots[0].slug : ""} />
      </TabsContent>
      <TabsContent value="about" className="min-h-0 flex-1 overflow-y-auto">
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
