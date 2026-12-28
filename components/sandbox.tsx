"use client"

import { useTheme } from "next-themes"
import { useEffect, useRef, useState } from "react"

import { cn } from "@/lib/utils"

/**
 * Things a bot made that need a browser to show. They run in a frame with an origin of its own, so they cannot read
 * this app, its session or its API. The policy keeps them off the network, apart from the usual script and font CDNs.
 */
const CDNS =
  "https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com https://cdn.tailwindcss.com"
const PAGE_POLICY = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' blob: ${CDNS}`,
  `style-src 'unsafe-inline' ${CDNS} https://fonts.googleapis.com`,
  `font-src data: ${CDNS} https://fonts.gstatic.com`,
  "img-src data: blob:",
  "media-src data: blob:",
  "worker-src blob:",
].join("; ")

const withPolicy = (policy: string, html: string) =>
  `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${html}`

export function PageFrame(props: {
  html: string
  title: string
  className?: string
}) {
  return (
    <iframe
      title={props.title}
      sandbox="allow-scripts"
      srcDoc={withPolicy(PAGE_POLICY, props.html)}
      className={cn("w-full bg-white", props.className)}
    />
  )
}

function diagramPage(code: string, dark: boolean): string {
  const library = `${window.location.origin}/vendor/mermaid.min.js`
  // Diagrams can name image URLs, and in a chat they draw without a click, so here nothing may load at all.
  const policy = `default-src 'none'; script-src 'unsafe-inline' ${library}; style-src 'unsafe-inline'; img-src data:; font-src data:`
  const literal = JSON.stringify(code).replaceAll("<", "\\u003c")
  return withPolicy(
    policy,
    `<style>body{margin:0;font-family:system-ui,sans-serif}svg{display:block;margin:auto;max-width:100%;height:auto}</style>
<div id="out"></div>
<script src="${library}"></script>
<script>
const send = (data) => parent.postMessage({ diagram: true, ...data }, "*")
const out = document.getElementById("out")
mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "${dark ? "dark" : "neutral"}", fontFamily: "system-ui, sans-serif" })
mermaid.render("diagram", ${literal}).then(({ svg }) => {
  out.innerHTML = svg
  const measure = () => send({ height: Math.ceil(out.getBoundingClientRect().height) })
  measure() // observers are paused while the frame has no height
  new ResizeObserver(measure).observe(out)
}).catch((error) => send({ error: String(error && error.message || error) }))
</script>`
  )
}

/** A Mermaid diagram. Shows its source until it draws, or if it cannot. */
export function Diagram({ code }: { code: string }) {
  const { resolvedTheme } = useTheme()
  const frame = useRef<HTMLIFrameElement>(null)
  const [page, setPage] = useState("")
  const [height, setHeight] = useState(0)
  const [error, setError] = useState("")

  useEffect(() => {
    // While a reply streams in, the code changes with every word. Draw once it settles.
    const timer = setTimeout(() => {
      setError("")
      setPage(diagramPage(code, resolvedTheme === "dark"))
    }, 300)
    return () => clearTimeout(timer)
  }, [code, resolvedTheme])

  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || !event.data?.diagram)
        return
      if (event.data.error) {
        setHeight(0)
        setError(String(event.data.error).slice(0, 300))
      } else setHeight(Math.min(Number(event.data.height) || 0, 4000))
    }
    window.addEventListener("message", receive)
    return () => window.removeEventListener("message", receive)
  }, [])

  return (
    <div>
      {page && (
        <iframe
          ref={frame}
          title="Diagram"
          sandbox="allow-scripts"
          srcDoc={page}
          style={{ height, colorScheme: "normal" }}
          className={cn("w-full", !height && "invisible")}
        />
      )}
      {!height && (
        <pre>
          <code>{code}</code>
        </pre>
      )}
      {error && (
        <p className="mt-1 text-xs text-muted-foreground">
          This diagram could not be drawn: {error}
        </p>
      )}
    </div>
  )
}
