"use client"

import {
  BoxIcon,
  BugIcon,
  CircleDotIcon,
  CreditCardIcon,
  DatabaseIcon,
  FileTextIcon,
  HardDriveIcon,
  type LucideIcon,
  PaletteIcon,
  PlugIcon,
  ReceiptIcon,
  RocketIcon,
  SquareCheckBigIcon,
  TriangleIcon,
  ZapIcon,
} from "lucide-react"
import { useState } from "react"

import { useService } from "@/components/chat/card-service"
import { Outcome, Shell, type CardProps } from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { imageUrl } from "@/lib/api"
import type { ServiceItem } from "@/lib/types"
import { cn } from "@/lib/utils"

const ICONS: Record<string, LucideIcon> = {
  "mcp.linear.app": CircleDotIcon,
  "mcp.atlassian.com": SquareCheckBigIcon,
  "mcp.notion.com": FileTextIcon,
  "drivemcp.googleapis.com": HardDriveIcon,
  "mcp.canva.com": PaletteIcon,
  "mcp.vercel.com": TriangleIcon,
  "mcp.netlify.com": RocketIcon,
  "mcp.supabase.com": DatabaseIcon,
  "mcp.sentry.dev": BugIcon,
  "mcp.stripe.com": CreditCardIcon,
  "mcp.paypal.com": ReceiptIcon,
  "huggingface.co": BoxIcon,
  "mcp.zapier.com": ZapIcon,
}

const MOODS = {
  good: "bg-good/12 text-good",
  bad: "bg-destructive/10 text-destructive",
  busy: "bg-attention/12 text-attention",
  quiet: "bg-muted text-muted-foreground",
}

/** One or more things from any connected service, with buttons that act there. */
export function ItemsCard({ card, message }: CardProps<"items">) {
  const { busy, send, question } = useService(message, card, card.service)
  /** The button that waits for a yes: which item, and which of its buttons. */
  const [asking, setAsking] = useState<[number, number] | null>(null)
  const { items } = card
  const Icon = ICONS[card.host] ?? PlugIcon
  const pictures = items.length > 1 && items.every((i) => i.image)

  const press = (at: number, index: number) =>
    send(
      "press",
      { item: String(at), index },
      () => setAsking(null),
      `${at}-${index}`
    )

  return (
    <Shell title="">
      <div className="mb-3 flex items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted">
          <Icon aria-hidden className="size-3.5" />
        </span>
        <h3 className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">{card.service}</span>
          {card.title && <span className="font-medium"> · {card.title}</span>}
        </h3>
      </div>
      <ul
        className={pictures ? "grid grid-cols-2 gap-x-3 gap-y-4" : "divide-y"}
      >
        {items.map((item, at) => {
          const pressed = card.state.pressed[at]
          const button = asking?.[0] === at ? item.buttons[asking[1]] : null
          return (
            <li
              key={at}
              className={cn(
                "min-w-0",
                !pictures && "py-3 first:pt-0 last:pb-0"
              )}
            >
              <Item item={item} then={pressed?.then} />
              {button && !pressed ? (
                <div className="mt-3 space-y-3 rounded-2xl bg-attention/10 p-3">
                  <p className="font-medium">
                    {button.label}? This is sent to {card.service}:
                  </p>
                  <dl className="max-h-60 space-y-1.5 overflow-y-auto">
                    <Sent name="Action" value={button.tool} />
                    {Object.entries(button.args).map(([name, value]) => (
                      <Sent key={name} name={name} value={value} />
                    ))}
                  </dl>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={!!busy}
                      onClick={() => press(at, asking![1])}
                    >
                      {button.label}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setAsking(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2 empty:hidden">
                  {pressed && <Outcome>{pressed.label}</Outcome>}
                  {item.buttons.map((b, index) =>
                    pressed && b.tool ? null : (
                      <Button
                        key={index}
                        size="sm"
                        variant={
                          index === 0 && items.length === 1
                            ? "default"
                            : "secondary"
                        }
                        disabled={!!busy}
                        onClick={() =>
                          b.asks ? setAsking([at, index]) : press(at, index)
                        }
                      >
                        {b.label}
                      </Button>
                    )
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {question}
    </Shell>
  )
}

function Sent({ name, value }: { name: string; value: unknown }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="font-mono text-xs wrap-anywhere whitespace-pre-wrap">
        {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
      </dd>
    </div>
  )
}

function Item({ item, then }: { item: ServiceItem; then?: string }) {
  const status = then || item.status
  return (
    <div>
      {item.image && (
        // eslint-disable-next-line @next/next/no-img-element -- private image behind the session cookie
        <img
          src={imageUrl(item.image)}
          alt=""
          className="mb-2 aspect-video w-full rounded-2xl bg-muted object-cover"
        />
      )}
      {item.amount && (
        <p className="text-2xl font-semibold tracking-tight">{item.amount}</p>
      )}
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 font-medium wrap-anywhere">
          {item.ref && (
            <span className="mr-1.5 font-normal text-muted-foreground">
              {item.ref}
            </span>
          )}
          {item.url ? (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
              className="underline-offset-3 hover:underline"
            >
              {item.title}
            </a>
          ) : (
            item.title
          )}
        </p>
        {status && (
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-xs leading-4 font-medium",
              MOODS[then ? "good" : item.mood]
            )}
          >
            {status}
          </span>
        )}
      </div>
      {item.text && (
        <p className="mt-1 max-h-60 overflow-y-auto wrap-anywhere whitespace-pre-wrap text-muted-foreground">
          {item.text}
        </p>
      )}
      {item.facts.length > 0 && (
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {item.facts.map((f, i) => (
            <div key={i} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{f.label}</dt>
              <dd className="wrap-anywhere">{f.value || "–"}</dd>
            </div>
          ))}
        </dl>
      )}
      {item.code && (
        <pre
          tabIndex={0}
          className="mt-3 max-h-60 overflow-auto rounded-2xl bg-muted p-3 font-mono text-xs leading-relaxed outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          {item.code}
        </pre>
      )}
    </div>
  )
}
