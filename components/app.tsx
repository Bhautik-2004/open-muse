"use client"

import { MenuIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { AuthScreen } from "@/components/auth-screen"
import { Chat } from "@/components/chat/chat"
import { Rail, Sidebar } from "@/components/sidebar"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet"
import { ActivityView } from "@/components/views/activity"
import { ConnectorsView } from "@/components/views/connectors"
import { GoalsView } from "@/components/views/goals"
import { RoutinesView } from "@/components/views/routines"
import { SettingsView } from "@/components/views/settings"
import { SkillsView } from "@/components/views/skills"
import { Welcome } from "@/components/views/welcome"
import { useRoute } from "@/hooks/use-route"
import { useStore } from "@/lib/store"
import { cn } from "@/lib/utils"

export function App() {
  const auth = useStore((s) => s.auth)
  const checkAuth = useStore((s) => s.checkAuth)
  const connect = useStore((s) => s.connect)

  useEffect(() => {
    void checkAuth()
  }, [checkAuth])
  useEffect(() => (auth === "ready" ? connect() : undefined), [auth, connect])

  if (auth === "loading") return <div className="h-svh" />
  if (auth !== "ready") return <AuthScreen mode={auth} />
  return <Shell />
}

function Shell() {
  const { view, id } = useRoute()
  const [menu, setMenu] = useState(false)
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("sidebar") === "collapsed"
  )
  const live = useStore((s) => s.live)
  const waiting = useStore((s) => s.approvals.length)

  // Any navigation closes the mobile menu.
  useEffect(() => {
    const close = () => setMenu(false)
    window.addEventListener("hashchange", close)
    return () => window.removeEventListener("hashchange", close)
  }, [])

  useEffect(() => {
    localStorage.setItem("sidebar", collapsed ? "collapsed" : "open")
  }, [collapsed])
  useEffect(() => {
    const toggle = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
      if (e.key.toLowerCase() !== "b") return
      e.preventDefault()
      setCollapsed((c) => !c)
    }
    window.addEventListener("keydown", toggle)
    return () => window.removeEventListener("keydown", toggle)
  }, [])

  const menuButton = (
    <Button
      variant="ghost"
      size="icon"
      className="relative md:hidden"
      onClick={() => setMenu(true)}
      aria-label="Open menu"
    >
      <MenuIcon />
      {waiting > 0 && (
        <span className="absolute top-1 right-1 size-2 rounded-full bg-attention" />
      )}
    </Button>
  )

  return (
    <div className="flex h-svh overflow-hidden">
      <aside
        className={cn(
          "my-2 ml-2 hidden shrink-0 overflow-hidden rounded-3xl bg-sidebar ring-1 ring-border transition-[width] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none md:block",
          collapsed ? "w-16" : "w-70"
        )}
      >
        {collapsed ? (
          <Rail onExpand={() => setCollapsed(false)} />
        ) : (
          <div className="h-full w-70">
            <Sidebar onCollapse={() => setCollapsed(true)} />
          </div>
        )}
      </aside>
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent
          side="left"
          className="w-72 overflow-hidden rounded-r-3xl bg-sidebar p-0"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <Sidebar />
        </SheetContent>
      </Sheet>
      <main className="flex min-w-0 flex-1 flex-col">
        {!live && (
          <p
            role="status"
            className="border-b bg-muted px-4 py-1.5 text-center text-xs text-muted-foreground"
          >
            Connecting to the server…
          </p>
        )}
        {view === "c" && id ? (
          <Chat key={id} id={id} menu={menuButton} />
        ) : view === "goals" ? (
          <GoalsView menu={menuButton} />
        ) : view === "routines" ? (
          <RoutinesView menu={menuButton} />
        ) : view === "skills" ? (
          <SkillsView menu={menuButton} />
        ) : view === "connectors" ? (
          <ConnectorsView menu={menuButton} />
        ) : view === "activity" ? (
          <ActivityView menu={menuButton} />
        ) : view === "settings" ? (
          <SettingsView menu={menuButton} />
        ) : (
          <Welcome menu={menuButton} />
        )}
      </main>
    </div>
  )
}
