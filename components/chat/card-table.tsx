"use client"

import {
  ArrowDownIcon,
  ArrowUpIcon,
  DownloadIcon,
  SearchIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { Shell, type CardProps } from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fileUrl } from "@/lib/api"
import { compareCells, numeric, toCsv } from "@/lib/cards"
import { parseTable } from "@/lib/files"
import type { Cell } from "@/lib/types"
import { cn } from "@/lib/utils"

const FIRST = 10
const MORE = 100
const SEARCH_FROM = 6
const FILE_LIMIT = 5000

/** The rows, from the message or from the file that a long table stays in. */
function useRows(card: CardProps<"table">["card"]) {
  const { path, separator = ",", columns } = card
  const [loaded, setLoaded] = useState<Cell[][] | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!path) return
    let gone = false
    fetch(fileUrl(path))
      .then(async (response) => {
        if (!response.ok) throw new Error()
        const text = (await response.text()).replace(/^\ufeff/, "")
        const rows = parseTable(text, separator)
          .filter((r) => r.some((c) => c.trim()))
          .slice(1)
          .map((r) => columns.map((_, i) => (r[i] ?? "").trim()))
        if (!gone) setLoaded(rows)
      })
      .catch(() => {
        if (!gone)
          setError(
            "The file of this table could not be opened. It may have been moved."
          )
      })
    return () => {
      gone = true
    }
  }, [path, separator, columns])
  return { rows: path ? loaded : card.rows, error }
}

export function TableCard({ card }: CardProps<"table">) {
  const { columns, marks } = card
  const { rows, error } = useRows(card)
  const [search, setSearch] = useState("")
  const [marked, setMarked] = useState(false)
  const [sort, setSort] = useState<{ column: number; down: boolean } | null>(
    null
  )
  const [limit, setLimit] = useState(FIRST)

  /** Why each cell is marked, by row and column. Column -1 is the whole row. */
  const why = useMemo(() => {
    const map = new Map<number, Map<number, string>>()
    for (const m of marks) {
      const row = map.get(m.row) ?? new Map<number, string>()
      row.set(m.column ? columns.indexOf(m.column) : -1, m.why)
      map.set(m.row, row)
    }
    return map
  }, [marks, columns])

  const numbers = useMemo(
    () =>
      columns.map((_, c) => {
        const filled = (rows ?? [])
          .slice(0, 200)
          .map((r) => r[c])
          .filter((v) => v !== "")
        const count = filled.filter((v) => numeric(v) !== null).length
        // The first column names the row, so it stays on the left.
        return c > 0 && count > 0 && count >= filled.length * 0.7
      }),
    [columns, rows]
  )

  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    let list = (rows ?? []).map((cells, i) => ({ cells, number: i + 1 }))
    if (marked) list = list.filter((r) => why.has(r.number))
    if (words.length)
      list = list.filter((r) => {
        const text = r.cells.join(" ").toLowerCase()
        return words.every((w) => text.includes(w))
      })
    if (sort)
      list.sort((a, b) =>
        compareCells(a.cells[sort.column], b.cells[sort.column], sort.down)
      )
    return list
  }, [rows, search, marked, sort, why])

  function download() {
    const blob = new Blob(
      [
        toCsv(
          columns,
          shown.map((r) => r.cells)
        ),
      ],
      {
        type: "text/csv",
      }
    )
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `${card.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "table"}.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const total = rows?.length ?? card.count ?? 0
  const top = shown.slice(0, Math.min(limit, FILE_LIMIT))
  return (
    <Shell
      title={card.title}
      wide
      actions={
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0 text-muted-foreground"
          aria-label="Download as CSV"
          title="Download as CSV"
          disabled={!shown.length}
          onClick={download}
        >
          <DownloadIcon />
        </Button>
      }
    >
      {(total >= SEARCH_FROM || why.size > 0) && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {total >= SEARCH_FROM && (
            <div className="relative min-w-40 flex-1">
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label="Search this table"
                placeholder="Search"
                className="pl-8"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setLimit(FIRST)
                }}
              />
            </div>
          )}
          {why.size > 0 && (
            <Button
              variant={marked ? "default" : "secondary"}
              aria-pressed={marked}
              onClick={() => setMarked(!marked)}
            >
              Only marked ({why.size})
            </Button>
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-muted-foreground">
          {error}
        </p>
      ) : !rows ? (
        <p className="text-muted-foreground">Loading {total} rows</p>
      ) : (
        <>
          <div
            role="region"
            aria-label={`${card.title}, table`}
            tabIndex={0}
            className="-mx-4 max-h-120 overflow-auto px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            <table className="w-full border-separate border-spacing-0 text-left">
              <thead>
                <tr>
                  {columns.map((name, i) => {
                    const by = sort?.column === i
                    const Arrow = by && sort.down ? ArrowDownIcon : ArrowUpIcon
                    return (
                      <th
                        key={i}
                        scope="col"
                        aria-sort={
                          by ? (sort.down ? "descending" : "ascending") : "none"
                        }
                        className="sticky top-0 border-b bg-card px-2 py-1 font-medium"
                      >
                        <button
                          type="button"
                          className={cn(
                            "group flex w-full items-center gap-1 rounded py-1 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30",
                            numbers[i] && "flex-row-reverse",
                            by && "text-foreground"
                          )}
                          onClick={() =>
                            setSort(
                              !by
                                ? { column: i, down: false }
                                : sort.down
                                  ? null
                                  : { column: i, down: true }
                            )
                          }
                        >
                          {name || `Column ${i + 1}`}
                          <Arrow
                            aria-hidden
                            className={cn(
                              "size-3 shrink-0",
                              !by &&
                                "opacity-0 group-hover:opacity-50 group-focus-visible:opacity-50"
                            )}
                          />
                        </button>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {top.map(({ cells, number }) => {
                  const reasons = why.get(number)
                  return (
                    <tr key={number}>
                      {cells.map((value, i) => {
                        const reason =
                          reasons?.get(i) ??
                          (i === 0 ? reasons?.get(-1) : undefined)
                        const here = reasons?.has(i) || reasons?.has(-1)
                        return (
                          <td
                            key={i}
                            className={cn(
                              "max-w-80 min-w-16 border-b border-border/60 px-2 py-2 align-top wrap-break-word",
                              numbers[i] && "text-right tabular-nums",
                              here && "bg-attention/10"
                            )}
                          >
                            {value === "" && here ? (
                              <span className="text-muted-foreground">
                                Empty
                              </span>
                            ) : (
                              String(value)
                            )}
                            {reason && (
                              <span className="block text-xs text-attention">
                                {reason}
                              </span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!shown.length && (
              <p className="py-4 text-muted-foreground">No rows match.</p>
            )}
          </div>
          <div className="mt-3 flex min-h-6 items-center justify-between gap-2 text-xs text-muted-foreground">
            <span role="status">
              {shown.length === total
                ? `${total} ${total === 1 ? "row" : "rows"}`
                : `${shown.length} of ${total} rows`}
            </span>
            {shown.length > top.length && limit < FILE_LIMIT && (
              <Button
                variant="secondary"
                size="xs"
                onClick={() => setLimit(limit + MORE)}
              >
                Show {Math.min(MORE, shown.length - top.length)} more
              </Button>
            )}
          </div>
        </>
      )}
    </Shell>
  )
}
