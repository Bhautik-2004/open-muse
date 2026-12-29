const RICH = /^(#{1,6} |[-*+] |\d+[.)] |>|\||```|~~~|\s{2,}\S|(-{3,}|\*{3,})$)/m
const LONG = 420
const MOST = 6

/**
 * Split a reply into the bubbles it is shown as, one thought each. Anything written as a document, with headings,
 * tables, or many or long paragraphs, stays in one piece.
 */
export function bubbles(text: string): string[] {
  const whole = text.trim()
  if (!whole) return []
  if (/^(#{1,6} |\|)/m.test(whole)) return [whole]
  const blocks: string[] = []
  let fence = false
  let start = true
  for (const line of whole.split("\n")) {
    if (!fence && !line.trim()) {
      start = true
      continue
    }
    if (start) blocks.push(line)
    else blocks[blocks.length - 1] += `\n${line}`
    start = false
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    // Blank lines inside a fence belong to it, so nothing splits until it closes.
  }
  if (/^\s*(```|~~~)/m.test(whole)) return fenced(whole)
  if (blocks.length > MOST || blocks.some((b) => b.length > LONG))
    return [whole]
  const out: string[] = []
  let joins = false
  for (const block of blocks) {
    const rich = RICH.test(block)
    // A list stays with the line that introduces it, and with the rest of the list.
    if (out.length && rich && joins) out[out.length - 1] += `\n\n${block}`
    else out.push(block)
    joins = rich || /:\**$/.test(block)
  }
  return out
}

/** Text with a code block: only the plain opening line stands apart. */
function fenced(text: string): string[] {
  const at = text.indexOf("\n\n")
  const first = at < 0 ? "" : text.slice(0, at)
  if (!first || first.length > LONG || RICH.test(first) || /:\**$/.test(first))
    return [text]
  return [first, text.slice(at).trim()]
}
