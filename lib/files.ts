import { createContext } from "react"

export type FileKind =
  | "markdown"
  | "table"
  | "html"
  | "mermaid"
  | "image"
  | "svg"
  | "pdf"
  | "binary"
  | "text"

const KINDS: [RegExp, FileKind, string][] = [
  [/\.(md|markdown)$/i, "markdown", "Document"],
  [/\.(csv|tsv)$/i, "table", "Table"],
  [/\.html?$/i, "html", "Web page"],
  [/\.(mmd|mermaid)$/i, "mermaid", "Diagram"],
  [/\.(png|jpe?g|gif|webp)$/i, "image", "Image"],
  [/\.svg$/i, "svg", "Image"],
  [/\.pdf$/i, "pdf", "PDF"],
  [
    /\.(zip|gz|tar|7z|docx?|xlsx?|pptx?|mp[34]|mov|webm|wav|exe|bin|sqlite|db|parquet|woff2?|ttf)$/i,
    "binary",
    "File",
  ],
]

const match = (name: string) => KINDS.find(([pattern]) => pattern.test(name))

export const fileKind = (name: string): FileKind => match(name)?.[1] ?? "text"

/** "Document · MD" */
export function fileLabel(name: string): string {
  const extension = name.includes(".") ? name.split(".").at(-1) : ""
  const label = match(name)?.[2] ?? "Text"
  return extension && extension.toUpperCase() !== label
    ? `${label} · ${extension.toUpperCase()}`
    : label
}

/** CSV with quoted fields, which may hold separators, line breaks and doubled quotes. */
export function parseTable(text: string, separator: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  const endRow = () => {
    row.push(cell)
    if (row.length > 1 || row[0]) rows.push(row)
    row = []
    cell = ""
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === separator) {
      row.push(cell)
      cell = ""
    } else if (c === "\n") endRow()
    else if (c !== "\r") cell += c
  }
  endRow()
  return rows
}

/** Opens a file beside the chat. */
export const OpenFile = createContext<(path: string) => void>(() => {})
