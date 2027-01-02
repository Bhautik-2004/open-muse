"use client"

import { CheckIcon, CopyIcon } from "lucide-react"
import { useCallback, useState } from "react"

import { Button } from "@/components/ui/button"
import { api, attempt } from "@/lib/api"
import type { CardPart } from "@/lib/types"
import { cn } from "@/lib/utils"

export type CardProps<Kind extends CardPart["kind"]> = {
  card: Extract<CardPart, { kind: Kind }>
  /** The id of the message it is in. */
  message: string
}

export function Shell({
  title,
  wide = false,
  actions,
  children,
}: {
  title: string
  wide?: boolean
  actions?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section
      aria-label={title || undefined}
      className={cn(
        "w-full rounded-3xl bg-card p-4 text-sm",
        wide ? "sm:max-w-180" : "sm:max-w-130"
      )}
    >
      {(title || actions) && (
        <div className="mb-3 flex min-h-6 items-start gap-2">
          <h3 className="min-w-0 flex-1 font-medium wrap-anywhere">{title}</h3>
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

/** Tells the server what was done on a card. Undefined when that failed, which is shown to the user. */
export function act<T = object>(
  message: string,
  card: CardPart,
  action: string,
  more: object = {}
): Promise<T | undefined> {
  return attempt(
    api<T>(`/messages/${message}/cards/${card.id}`, "POST", { action, ...more })
  )
}

/** One action at a time, so that a double click does not do it twice. */
export function useBusy() {
  const [busy, setBusy] = useState("")
  async function run(name: string, action: () => Promise<unknown>) {
    if (busy) return
    setBusy(name)
    try {
      await action()
    } finally {
      setBusy("")
    }
  }
  return [busy, run] as const
}

export function useWidth() {
  const [width, setWidth] = useState(0)
  const measure = useCallback((node: HTMLElement | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width))
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [width, measure] as const
}

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={async () => {
        const done = await attempt(
          navigator.clipboard.writeText(text).then(() => true)
        )
        if (!done) return
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? "Copied" : "Copy"}
    </Button>
  )
}

/** What became of a card, once it is settled. */
export function Outcome({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="status"
      className="flex items-center gap-1.5 text-muted-foreground"
    >
      <CheckIcon className="size-3.5 shrink-0 text-good" aria-hidden />
      {children}
    </p>
  )
}
