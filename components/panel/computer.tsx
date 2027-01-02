"use client"

import type RFB from "@novnc/novnc"
import {
  ClipboardCopyIcon,
  ClipboardPasteIcon,
  EllipsisIcon,
  HandIcon,
  KeyboardIcon,
  Maximize2Icon,
  Minimize2Icon,
  RotateCwIcon,
  AppWindowIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Approval } from "@/lib/types"
import { cn } from "@/lib/utils"

type Status = "connecting" | "live" | "lost"

/** Without Docker the bots' browser is already a window on this desktop, so there is nothing to stream. */
export function Computer({
  takeover,
  recording,
}: {
  takeover?: Approval
  /** Control is given back by ending the recording. */
  recording?: boolean
}) {
  const local = useStore((s) => s.local)
  return local ? (
    <LocalComputer takeover={takeover} />
  ) : (
    <Desktop takeover={takeover} recording={recording} />
  )
}

const setControl = (next: boolean) =>
  attempt(api("/computer/control", "POST", { held: next }))
const finish = (takeover: Approval) =>
  attempt(api(`/approvals/${takeover.id}`, "POST", { approved: true }))

/** Brings the browser back when its window was closed or lost. */
async function showBrowser(restart = false) {
  const done = attempt(
    api("/computer/show", "POST", { restart }).then(() => true)
  )
  if (restart)
    toast.promise(done, {
      loading: "Restarting the browser…",
      success: (ok) => (ok ? "The browser is back." : "It did not restart."),
    })
  await done
}

function LocalComputer({ takeover }: { takeover?: Approval }) {
  const held = useStore((s) => s.control)
  return (
    <div className="space-y-3 rounded-2xl bg-sidebar p-3 text-sm max-xl:mx-3">
      <p className="font-medium">Bots use this computer</p>
      <p className="max-w-prose text-muted-foreground">
        Open Muse is running without Docker. When a bot browses, a separate
        browser window opens on your desktop, and commands you approve run as
        you.{" "}
        {held && "You have control, so bots wait before using the browser."}
      </p>
      <div className="flex flex-wrap gap-2">
        {held ? (
          <Button
            onClick={() => (takeover ? finish(takeover) : setControl(false))}
          >
            {takeover ? "I’m done, continue" : "Give back control"}
          </Button>
        ) : (
          <Button variant="outline" onClick={() => setControl(true)}>
            Take control
          </Button>
        )}
        <Button variant="ghost" onClick={() => showBrowser()}>
          Show the browser
        </Button>
      </div>
    </div>
  )
}

const KEYS = {
  Tab: 0xff09,
  Enter: 0xff0d,
  Backspace: 0xff08,
  Esc: 0xff1b,
} as const
const CONTROL = 0xffe3
const ZOOMS = [1, 1.5, 2, 3]

/** The bots' live desktop. View-only until the user takes control, which also pauses browser use by bots. */
function Desktop({
  takeover,
  recording,
}: {
  takeover?: Approval
  recording?: boolean
}) {
  const held = useStore((s) => s.control)
  const [status, setStatus] = useState<Status>("connecting")
  const [round, setRound] = useState(0)
  const [large, setLarge] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [typing, setTyping] = useState(false)
  /** On touch screens, whether a finger moves the enlarged picture instead of the mouse. */
  const [moving, setMoving] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const rfb = useRef<RFB | null>(null)
  const live = status === "live"
  const control = live && held

  useEffect(() => {
    let gone = false
    let retry: ReturnType<typeof setTimeout> | undefined
    void import("@novnc/novnc").then(({ default: Client }) => {
      if (gone || !screen.current) return
      const scheme = window.location.protocol === "https:" ? "wss" : "ws"
      const client = new Client(
        screen.current,
        `${scheme}://${window.location.host}/api/computer/vnc`,
        { shared: true }
      )
      client.scaleViewport = true
      client.background = "transparent"
      client.viewOnly = !useStore.getState().control
      client.addEventListener("connect", () => setStatus("live"))
      client.addEventListener("disconnect", () => {
        rfb.current = null
        if (gone) return
        setStatus("lost")
        retry = setTimeout(() => setRound((r) => r + 1), 3000)
      })
      rfb.current = client
    })
    return () => {
      gone = true
      clearTimeout(retry)
      rfb.current?.disconnect()
      rfb.current = null
    }
  }, [round])

  useEffect(() => {
    if (!rfb.current) return
    rfb.current.viewOnly = !held
    if (held) rfb.current.focus()
  }, [held, status])

  useEffect(() => {
    if (!large) return
    // While you have control, Escape belongs to the computer.
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && !useStore.getState().control && setLarge(false)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [large])

  // Zoomed in, the picture slides while the mouse is near an edge. Elsewhere it stays still, so
  // that small buttons really are easier to hit.
  useEffect(() => {
    const view = box.current
    if (zoom === 1 || !view) return
    let frame = 0
    let speed = [0, 0]
    const slide = () => {
      view.scrollBy({ left: speed[0], top: speed[1], behavior: "instant" })
      frame = speed[0] || speed[1] ? requestAnimationFrame(slide) : 0
    }
    const stop = () => {
      speed = [0, 0]
    }
    const onMove = (e: PointerEvent) => {
      const at = view.getBoundingClientRect()
      const near = (v: number, size: number) => {
        const edge = Math.min(64, size * 0.15)
        if (v < 0 || v > size) return 0
        if (v < edge) return -Math.ceil(((edge - v) / edge) * 14)
        return v > size - edge ? Math.ceil(((v - size + edge) / edge) * 14) : 0
      }
      const inside =
        e.pointerType === "mouse" &&
        e.clientX >= at.left &&
        e.clientX <= at.right &&
        e.clientY >= at.top &&
        e.clientY <= at.bottom
      speed = inside
        ? [
            near(e.clientX - at.left, at.width),
            near(e.clientY - at.top, at.height),
          ]
        : [0, 0]
      if (!frame && (speed[0] || speed[1])) frame = requestAnimationFrame(slide)
    }
    // On the window in the capture phase, because noVNC keeps mouse events to itself.
    window.addEventListener("pointermove", onMove, true)
    document.documentElement.addEventListener("pointerleave", stop)
    window.addEventListener("blur", stop)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", onMove, true)
      document.documentElement.removeEventListener("pointerleave", stop)
      window.removeEventListener("blur", stop)
    }
  }, [zoom])

  function press(key: number, withControl = false) {
    const client = rfb.current
    if (!client) return
    if (withControl) client.sendKey(CONTROL, "ControlLeft", true)
    client.sendKey(key, null)
    if (withControl) client.sendKey(CONTROL, "ControlLeft", false)
  }

  /** Through the computer's clipboard, which takes any language. Typing it key by key would not. */
  async function send(text: string) {
    const ready = await attempt(
      api("/computer/clipboard", "POST", { text }).then(() => true)
    )
    if (ready) press("v".charCodeAt(0), true)
    return !!ready
  }

  async function paste() {
    // Only there on localhost and HTTPS.
    const text = await navigator.clipboard?.readText().catch(() => null)
    if (text) {
      await send(text)
      rfb.current?.focus()
    } else if (text === "") toast.info("Your clipboard has no text.")
    else {
      setTyping(true)
      toast.info(
        "Your browser keeps its clipboard private. Paste here instead."
      )
    }
  }

  async function copy() {
    const got = await attempt(
      api<{ text: string }>("/computer/clipboard", "GET")
    )
    if (!got) return
    if (!got.text) return void toast.info("Mark some text there first.")
    try {
      await navigator.clipboard.writeText(got.text)
      toast.success("Copied to your clipboard.")
    } catch {
      toast(got.text.slice(0, 2000), { duration: 20_000 })
    }
  }

  const step = (by: number) => setZoom(ZOOMS[ZOOMS.indexOf(zoom) + by] ?? zoom)
  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col",
        large && "fixed inset-0 z-40 bg-background p-2 sm:p-3"
      )}
      {...(large && { role: "dialog", "aria-label": "The computer, enlarged" })}
    >
      <div
        className={cn(
          "flex min-h-12 flex-wrap items-center gap-x-1 gap-y-2 pb-2 text-sm",
          !large && "max-xl:px-3"
        )}
      >
        <span className="min-w-40 flex-1 text-muted-foreground">
          {!live
            ? "Not connected"
            : held
              ? large && takeover
                ? takeover.title
                : "You have control. Bots wait before using the browser."
              : "Watching live"}
        </span>
        {control && (
          <>
            <Tool label="Paste your clipboard there" onClick={paste}>
              <ClipboardPasteIcon />
            </Tool>
            <Tool
              label="Type or paste text"
              pressed={typing}
              onClick={() => setTyping(!typing)}
            >
              <KeyboardIcon />
            </Tool>
          </>
        )}
        {live && zoom > 1 && (
          <Tool label="Zoom out" onClick={() => step(-1)}>
            <ZoomOutIcon />
          </Tool>
        )}
        {live && (
          <Tool
            label="Zoom in"
            disabled={zoom === ZOOMS.at(-1)}
            onClick={() => step(1)}
          >
            <ZoomInIcon />
          </Tool>
        )}
        {control && zoom > 1 && (
          <Tool
            label="Move the picture with a finger"
            pressed={moving}
            className="pointer-fine:hidden"
            onClick={() => setMoving(!moving)}
          >
            <HandIcon />
          </Tool>
        )}
        {!recording && (
          <Tool
            label={large ? "Make smaller" : "Fill the window"}
            onClick={() => setLarge(!large)}
          >
            {large ? <Minimize2Icon /> : <Maximize2Icon />}
          </Tool>
        )}
        {live && (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="More for the computer"
                />
              }
            >
              <EllipsisIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem onClick={() => showBrowser()}>
                <AppWindowIcon /> Bring the browser back
              </DropdownMenuItem>
              {control && (
                <DropdownMenuItem onClick={copy}>
                  <ClipboardCopyIcon /> Copy the marked text
                </DropdownMenuItem>
              )}
              {!recording && (
                <DropdownMenuItem
                  disabled={!held}
                  onClick={() => showBrowser(true)}
                >
                  <RotateCwIcon />
                  <span>
                    Restart the browser
                    <span className="block text-xs text-muted-foreground">
                      {held
                        ? "Closes its tabs. Sign-ins stay."
                        : "Take control first."}
                    </span>
                  </span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {control &&
          (takeover ? (
            <Button onClick={() => finish(takeover)}>I’m done, continue</Button>
          ) : (
            !recording && (
              <Button onClick={() => setControl(false)}>
                Give back control
              </Button>
            )
          ))}
        {!held && live && (
          <Button variant="outline" onClick={() => setControl(true)}>
            Take control
          </Button>
        )}
      </div>
      {typing && control && (
        <TypeBar large={large} onSend={send} onKey={press} />
      )}
      <div className={cn("relative min-h-0 flex-1", !large && "max-xl:mx-3")}>
        {/* The desktop is 1280x800; noVNC scales it into this box. */}
        <div
          ref={box}
          className={cn(
            "[container-type:size] relative flex w-full overflow-auto rounded-2xl bg-sidebar",
            large ? "h-full" : "aspect-[1280/800] max-h-full",
            zoom > 1 && "pointer-fine:[scrollbar-width:none]"
          )}
        >
          <div
            ref={screen}
            className={cn(
              "m-auto aspect-[1280/800] shrink-0",
              (!held || moving) && "pointer-events-none"
            )}
            style={{ width: `calc(${zoom} * min(100cqw, 160cqh))` }}
          />
        </div>
        {live && !held && (
          <button
            type="button"
            aria-label="Take control"
            onClick={() => setControl(true)}
            className={cn(
              "group/take absolute inset-x-0 top-0 grid cursor-pointer place-items-center rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              large ? "h-full" : "aspect-[1280/800] max-h-full",
              // A finger must still be able to move the enlarged picture.
              zoom > 1 && "pointer-coarse:hidden"
            )}
          >
            <span className="rounded-full bg-popover px-4 py-2 text-sm font-medium text-popover-foreground opacity-0 shadow-float transition-opacity group-hover/take:opacity-100 group-focus-visible/take:opacity-100">
              Click to take control
            </span>
          </button>
        )}
        {!live && (
          <p
            className={cn(
              "absolute inset-x-0 top-0 grid place-items-center px-6 text-center text-sm text-muted-foreground",
              large ? "h-full" : "aspect-[1280/800] max-h-full"
            )}
          >
            {status === "connecting"
              ? "Connecting to the computer…"
              : "The computer is offline. Trying again…"}
          </p>
        )}
      </div>
    </div>
  )
}

function Tool({
  label,
  pressed,
  className,
  ...props
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  className?: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cn("aria-pressed:bg-accent", className)}
      {...props}
    />
  )
}

/** For phones, which have no keyboard for the picture, and for browsers that keep their clipboard to themselves. */
function TypeBar(props: {
  large: boolean
  onSend: (text: string) => Promise<boolean>
  onKey: (key: number) => void
}) {
  const [text, setText] = useState("")
  const [sending, setSending] = useState(false)
  return (
    <form
      className={cn(
        "flex flex-wrap items-center gap-2 pb-2",
        !props.large && "max-xl:px-3"
      )}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!text) return
        setSending(true)
        if (await props.onSend(text)) setText("")
        setSending(false)
      }}
    >
      <Input
        autoFocus
        aria-label="Text for the computer"
        placeholder="Click a field below, then write here"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-w-48 flex-1"
      />
      <Button type="submit" disabled={!text || sending}>
        Send
      </Button>
      <div className="flex gap-1">
        {Object.entries(KEYS).map(([name, key]) => (
          <Button
            key={name}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => props.onKey(key)}
          >
            {name}
          </Button>
        ))}
      </div>
    </form>
  )
}
