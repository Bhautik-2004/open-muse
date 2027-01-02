import { BotFace, MUSE } from "@/components/bot-face"
import { cn } from "@/lib/utils"

/** The panel a view is drawn on. It fills the screen on phones and floats on the canvas otherwise. */
export function Surface({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sidebar md:rounded-4xl",
        className
      )}
      {...props}
    />
  )
}

/** Rows that belong together, on one card. */
export const LIST = "divide-y rounded-2xl bg-card px-4 empty:hidden"

export function ViewHeader({
  title,
  menu,
  children,
}: {
  title: string
  menu: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <header className="mx-auto flex h-14 w-full max-w-3xl shrink-0 items-center gap-2 px-3 md:px-6">
      {menu}
      <h1 className="min-w-0 flex-1 truncate text-base font-semibold">
        {title}
      </h1>
      {children}
    </header>
  )
}

export function ViewBody({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-3 pt-2 pb-8 md:px-6">
        {children}
      </div>
    </div>
  )
}

export function Empty({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <div className="py-14 text-center">
      <BotFace
        seed={title}
        color="mono"
        mood="asleep"
        className="mb-4 size-16"
        style={MUSE}
      />
      <p className="text-base font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-balance text-muted-foreground">
        {children}
      </p>
    </div>
  )
}

export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string
  hint?: React.ReactNode
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
