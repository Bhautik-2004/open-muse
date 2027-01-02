"use client"

import type RFB from "@novnc/novnc"
import { ClipboardPasteIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { api, attempt } from "@/lib/api"
import { useStore } from "@/lib/store"
import type { Approval } from "@/lib/types"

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
    </div>
  )
}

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
  const screen = useRef<HTMLDivElement>(null)
  const rfb = useRef<RFB | null>(null)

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

  async function paste() {
    try {
      rfb.current?.clipboardPasteFrom(await navigator.clipboard.readText())
      rfb.current?.focus()
      toast.success("Copied to the computer. Press Ctrl+V there to paste.")
    } catch {
      toast.error("The browser did not allow reading your clipboard.")
    }
  }

  return (
    <>
      <div className="flex min-h-12 flex-wrap items-center gap-2 pb-2 text-sm max-xl:px-3">
        <span className="min-w-0 flex-1 text-muted-foreground">
          {status !== "live"
            ? "Not connected"
            : held
              ? "You have control. Bots wait before using the browser."
              : "Watching live"}
        </span>
        {status === "live" && held && (
          <>
            <Button
              variant="ghost"
              size="icon"
              onClick={paste}
              aria-label="Send clipboard to the computer"
            >
              <ClipboardPasteIcon />
            </Button>
            {takeover ? (
              <Button
                onClick={() =>
                  attempt(
                    api(`/approvals/${takeover.id}`, "POST", { approved: true })
                  )
                }
              >
                I’m done, continue
              </Button>
            ) : (
              !recording && (
                <Button onClick={() => setControl(false)}>
                  Give back control
                </Button>
              )
            )}
          </>
        )}
        {!held && status === "live" && (
          <Button variant="outline" onClick={() => setControl(true)}>
            Take control
          </Button>
        )}
      </div>
      <div className="relative min-h-0 flex-1 max-xl:mx-3">
        {/* The desktop is 1280x800; noVNC scales it into this box. */}
        <div className="relative aspect-[1280/800] max-h-full w-full overflow-hidden rounded-2xl bg-sidebar">
          <div ref={screen} className="absolute inset-0" />
        </div>
        {status !== "live" && (
          <p className="absolute inset-x-0 top-0 grid aspect-[1280/800] max-h-full place-items-center px-6 text-center text-sm text-muted-foreground">
            {status === "connecting"
              ? "Connecting to the computer…"
              : "The computer is offline. Trying again…"}
          </p>
        )}
      </div>
    </>
  )
}
