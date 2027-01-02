import type { Element, ElementContent, Root } from "hast"
import { isValidElement, memo, useState } from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"

import { Diagram, PageFrame } from "@/components/sandbox"
import { Button } from "@/components/ui/button"

function Block({ children }: { children?: React.ReactNode }) {
  const props = isValidElement<{ className?: string; children?: unknown }>(
    children
  )
    ? children.props
    : {}
  const language = props.className?.match(/language-(\w+)/)?.[1]
  const code = String(props.children ?? "")
  if (language === "mermaid") return <Diagram code={code} />
  if (language === "html" || language === "svg")
    return <Previewable code={code}>{children}</Previewable>
  return <pre>{children}</pre>
}

function Previewable(props: { code: string; children: React.ReactNode }) {
  const [shown, setShown] = useState(false)
  return (
    <div>
      {shown ? (
        <PageFrame
          html={props.code}
          title="Preview"
          className="h-96 rounded-xl border"
        />
      ) : (
        <pre>{props.children}</pre>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="mt-1 text-muted-foreground"
        onClick={() => setShown(!shown)}
      >
        {shown ? "Show source" : "Preview"}
      </Button>
    </div>
  )
}

const components: Components = {
  pre: ({ children }) => <Block>{children}</Block>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
  // A bot that read a hostile page could be talked into an image URL that carries data out, and an image loads
  // without a click. So images are links.
  img: ({ src, alt }) => (
    <a
      href={typeof src === "string" ? src : undefined}
      target="_blank"
      rel="noreferrer noopener"
    >
      {alt || "Image"}
    </a>
  ),
}

/** Put each word in its own element, so that words fade in as they are added. Code is read back as text, so not there. */
function fadeWords() {
  const walk = (node: Root | Element) => {
    node.children = (node.children as ElementContent[]).flatMap(
      (child): ElementContent[] => {
        if (child.type === "element" && !/^(pre|code)$/.test(child.tagName))
          walk(child)
        if (child.type !== "text" || !child.value.trim()) return [child]
        return child.value
          .split(/(\s+)/)
          .filter(Boolean)
          .map((value) =>
            value.trim()
              ? {
                  type: "element",
                  tagName: "span",
                  properties: { className: ["word-in"] },
                  children: [{ type: "text", value }],
                }
              : { type: "text", value }
          )
      }
    )
  }
  return walk
}

const PLAIN: [] = []
const FADE = [fadeWords]

export const Markdown = memo(function Markdown({
  text,
  fade,
}: {
  text: string
  /** For text that is being written while you watch. */
  fade?: boolean
}) {
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={fade ? FADE : PLAIN}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
