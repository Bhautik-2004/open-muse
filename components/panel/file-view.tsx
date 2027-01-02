"use client"

import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  XIcon,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { Markdown } from "@/components/chat/markdown"
import { Diagram, PageFrame } from "@/components/sandbox"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ApiError, fileUrl } from "@/lib/api"
import { fileKind, parseTable, type FileKind } from "@/lib/files"
import { bytes } from "@/lib/format"

const TEXT_LIMIT = 500_000
const ROW_LIMIT = 500
/** These have a rendered form as well as their source. */
const RENDERED: FileKind[] = ["markdown", "table", "html", "mermaid"]
const MIME: Partial<Record<FileKind, string>> = {
  pdf: "application/pdf",
  svg: "image/svg+xml",
}

type Loaded = { size: number; text?: string; url?: string }

async function load(path: string, kind: FileKind): Promise<Loaded> {
  const response = await fetch(fileUrl(path))
  if (!response.ok)
    throw new ApiError(
      response.status,
      response.status === 404
        ? "This file is no longer there. It may have been moved or deleted."
        : "This file could not be opened."
    )
  const blob = await response.blob()
  // The type is fixed here, not taken from the file, so nothing a bot wrote can run as a page on this origin.
  if (kind === "image" || MIME[kind])
    return {
      size: blob.size,
      url: URL.createObjectURL(
        new Blob([blob], { type: MIME[kind] ?? blob.type })
      ),
    }
  const text = await blob.slice(0, TEXT_LIMIT).text()
  return { size: blob.size, text: text.includes("\0") ? undefined : text }
}

/** A file opened beside the chat. */
export function FileView(props: {
  path: string
  /** Changes when the file may have been rewritten. */
  version: unknown
  onBack?: () => void
  onClose: () => void
}) {
  const { path, version, onBack, onClose } = props
  const name = path.split("/").at(-1) ?? path
  const kind = fileKind(name)
  const [file, setFile] = useState<Loaded | null>(null)
  const [error, setError] = useState("")
  const [source, setSource] = useState(false)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLElement>(null)

  useEffect(() => root.current?.focus(), [])

  useEffect(() => {
    let current = true
    let url: string | undefined
    load(path, kind).then(
      (loaded) => {
        url = loaded.url
        if (!current) return url && URL.revokeObjectURL(url)
        setFile(loaded)
        setError("")
      },
      (e: Error) => current && setError(e.message)
    )
    return () => {
      current = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [path, kind, version])

  async function copy() {
    await navigator.clipboard.writeText(file?.text ?? "")
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <section
      ref={root}
      tabIndex={-1}
      aria-label={name}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className="panel-in flex min-w-0 flex-col overflow-hidden bg-sidebar outline-none max-xl:absolute max-xl:inset-0 max-xl:z-20 md:rounded-4xl xl:w-[46%] xl:max-w-4xl"
    >
      <header className="flex h-14 shrink-0 items-center gap-1 px-3">
        {onBack && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label="Back to files"
          >
            <ArrowLeftIcon />
          </Button>
        )}
        <div className="min-w-0 flex-1 px-1">
          <h2 className="truncate text-sm leading-tight font-semibold">
            {name}
          </h2>
          {file && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {bytes(file.size)}
            </p>
          )}
        </div>
        {RENDERED.includes(kind) && (
          <Tabs
            value={source ? "source" : "preview"}
            onValueChange={(v) => setSource(v === "source")}
          >
            <TabsList>
              <TabsTrigger value="preview">Preview</TabsTrigger>
              <TabsTrigger value="source">Source</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {/* The clipboard only exists on localhost and HTTPS. */}
        {file?.text && globalThis.navigator?.clipboard && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void copy()}
            aria-label={copied ? "Copied" : "Copy"}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Download ${name}`}
          nativeButton={false}
          render={<a href={fileUrl(path, true)} download={name} />}
        >
          <DownloadIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close panel"
        >
          <XIcon />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {error ? (
          <Note>{error}</Note>
        ) : !file ? (
          <Note>Opening…</Note>
        ) : (
          <Body file={file} kind={source ? "text" : kind} name={name} />
        )}
      </div>
    </section>
  )
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-6 py-12 text-center text-sm text-muted-foreground">
      {children}
    </p>
  )
}

function Body(props: { file: Loaded; kind: FileKind; name: string }) {
  const { file, kind, name } = props
  if (file.url)
    return kind === "pdf" ? (
      <iframe src={file.url} title={name} className="size-full" />
    ) : (
      // eslint-disable-next-line @next/next/no-img-element -- a local blob
      <img src={file.url} alt={name} className="mx-auto max-w-full p-4" />
    )
  if (file.text === undefined)
    return <Note>There is no preview for this kind of file. Download it.</Note>
  if (!file.text.trim()) return <Note>This file is empty.</Note>
  return (
    <>
      {file.size > TEXT_LIMIT && (
        <p className="border-b px-4 py-2 text-xs text-muted-foreground">
          Showing the first {bytes(TEXT_LIMIT)}. Download it to see the rest.
        </p>
      )}
      {kind === "markdown" ? (
        <div className="mx-auto max-w-3xl px-6 py-5 text-sm leading-relaxed">
          <Markdown text={file.text} />
        </div>
      ) : kind === "table" ? (
        <Table text={file.text} tabs={/\.tsv$/i.test(name)} />
      ) : kind === "html" ? (
        <PageFrame html={file.text} title={name} className="block h-full" />
      ) : kind === "mermaid" ? (
        <div className="prose-chat p-6">
          <Diagram code={file.text} />
        </div>
      ) : (
        <pre className="p-4 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {file.text}
        </pre>
      )}
    </>
  )
}

function Table({ text, tabs }: { text: string; tabs: boolean }) {
  const rows = useMemo(() => parseTable(text, tabs ? "\t" : ","), [text, tabs])
  const [head = [], ...body] = rows
  return (
    <>
      <table className="w-full border-collapse text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {head.map((cell, i) => (
              <th key={i} className="px-3 py-2 text-left font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.slice(0, ROW_LIMIT).map((row, i) => (
            <tr key={i} className="border-b">
              {row.map((cell, j) => (
                <td key={j} className="max-w-80 px-3 py-1.5 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {body.length > ROW_LIMIT && (
        <Note>
          Showing {ROW_LIMIT} of {body.length} rows. Download it to see the
          rest.
        </Note>
      )}
    </>
  )
}
