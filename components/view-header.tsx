import { BotFace } from "@/components/bot-face"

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
    <header className="flex h-16 shrink-0 items-center gap-2 px-3 md:px-6">
      {menu}
      <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold tracking-tight">
        {title}
      </h1>
      {children}
    </header>
  )
}

export function ViewBody({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="w-full max-w-3xl p-4 md:p-6">{children}</div>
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
        style={
          {
            "--bot": "var(--primary)",
            "--bot-ink": "var(--primary-foreground)",
          } as React.CSSProperties
        }
      />
      <p className="font-heading text-lg font-semibold">{title}</p>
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
