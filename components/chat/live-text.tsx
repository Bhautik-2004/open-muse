import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { Markdown } from "@/components/chat/markdown"

/** Characters a second when nearly caught up, and the share of what is left that is shown each second beyond that. */
const SLOWEST = 90
const CATCH_UP = 2.5

/**
 * A reply that writes itself out. Text arrives in uneven chunks, or all at once from some engines, so it is shown at
 * a pace of its own that speeds up when there is a lot waiting.
 */
export function LiveText({
  text,
  start,
  live,
  onGrow,
}: {
  text: string
  /** How many characters were already there when the chat was opened. */
  start: number
  /** Whether more may still come. */
  live: boolean
  onGrow: () => void
}) {
  const at = useRef(start)
  const [shown, setShown] = useState(() => presentable(text.slice(0, start)))

  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    let frame = 0
    let before: number | undefined
    const step = (now: number) => {
      const seconds = before === undefined ? 0.016 : (now - before) / 1000
      before = now
      const speed = Math.max(SLOWEST, (text.length - at.current) * CATCH_UP)
      at.current = still
        ? text.length
        : Math.min(text.length, at.current + speed * seconds)
      const caughtUp = at.current >= text.length
      setShown(
        caughtUp && !live
          ? text
          : presentable(text.slice(0, Math.floor(at.current)))
      )
      if (!caughtUp) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [text, live])

  useLayoutEffect(onGrow, [shown, onGrow])

  if (!shown.trim()) return null
  return (
    <div className="message-in max-w-full rounded-3xl bg-muted p-3 sm:max-w-130">
      <Markdown text={shown} fade />
    </div>
  )
}

/** The start of a text without half a word, half a link or an unclosed mark at its end. */
function presentable(text: string): string {
  // Without spaces, as in Chinese or a long address, there is no word to wait for.
  let out = text.replace(/(^|\s)\S{1,24}$/, "$1")
  // Inside a code block every character stands for itself.
  if ((out.match(/^\s*(```|~~~)/gm)?.length ?? 0) % 2) return out
  out = out.replace(/!?\[[^\]\n]{0,200}(\]\([^)\n]*)?$/, "").trimEnd()
  const paragraph = out.slice(out.lastIndexOf("\n\n") + 1)
  for (const mark of ["`", "**"])
    if (paragraph.split(mark).length % 2 === 0)
      return out.endsWith(mark) ? out.slice(0, -mark.length) : out + mark
  return out
}
