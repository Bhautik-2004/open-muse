"use client"

import { BotFace, COLORS, SHAPES } from "@/components/bot-face"
import { cn } from "@/lib/utils"

/** The shapes hang in a shallow arc under the face, lowest in the middle. */
const ARC = [0, 10, 15, 15, 10, 0]

/** A bot's face, and the bodies and colors it can have. */
export function AvatarPicker(props: {
  seed: string
  color: string
  /** "" for the body its name gives it. */
  shape: string
  onChange: (change: { color?: string; shape?: string }) => void
  className?: string
}) {
  const { seed, color, shape, onChange } = props
  return (
    <div className={cn("flex flex-col items-center", props.className)}>
      <BotFace
        seed={seed}
        color={color}
        shape={shape}
        gaze
        className="size-30"
      />
      <div
        role="group"
        aria-label="Shape"
        className="mt-3 flex w-full max-w-80 justify-between pb-4"
      >
        {SHAPES.map((option, i) => (
          <button
            key={option}
            type="button"
            aria-pressed={shape === option}
            aria-label={`Shape ${i + 1}`}
            onClick={() => onChange({ shape: shape === option ? "" : option })}
            style={{ translate: `0 ${ARC[i]}px` }}
            className="grid size-12 place-items-center rounded-2xl outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-sidebar aria-pressed:ring-1 aria-pressed:ring-foreground/15 aria-pressed:focus-visible:ring-2 aria-pressed:focus-visible:ring-ring"
          >
            <BotFace
              seed={seed}
              color={color}
              shape={option}
              className="block size-8"
            />
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label="Color"
        className="mt-4 flex gap-1.5 rounded-full border bg-card p-1.5 shadow-xs"
      >
        {COLORS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={color === option}
            aria-label={option}
            onClick={() => onChange({ color: option })}
            style={{ background: `var(--bot-${option})` }}
            className="size-6.5 rounded-full shadow-[inset_0_-3px_4px_rgb(0_0_0/0.12),inset_0_2px_3px_rgb(255_255_255/0.4)] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card aria-pressed:ring-2 aria-pressed:ring-foreground/70 aria-pressed:focus-visible:ring-ring"
          />
        ))}
      </div>
    </div>
  )
}
