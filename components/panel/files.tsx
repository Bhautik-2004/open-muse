"use client"

import {
  DownloadIcon,
  FileIcon,
  FolderIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { Fragment, useContext, useRef, useState } from "react"

import { uploadFile } from "@/components/chat/composer"
import { ConfirmDelete } from "@/components/confirm-delete"
import { Button } from "@/components/ui/button"
import { useFetch } from "@/hooks/use-fetch"
import { api, attempt, fileUrl } from "@/lib/api"
import { OpenFile } from "@/lib/files"
import { ago, bytes } from "@/lib/format"
import type { FileEntry } from "@/lib/types"

export function Files({ home }: { home: string }) {
  const [path, setPath] = useState("")
  const open = useContext(OpenFile)
  const [deleting, setDeleting] = useState<string | null>(null)
  const { data, error, loading, reload } = useFetch<FileEntry[]>(
    `/files?path=${encodeURIComponent(path)}`
  )
  const picker = useRef<HTMLInputElement>(null)
  const crumbs = path ? path.split("/") : []

  async function upload(files: File[]) {
    for (const file of files) await uploadFile(file, path || ".")
    reload()
  }

  return (
    <div className="pb-4">
      <div className="mb-3 flex items-center gap-1 pl-1 text-sm">
        <nav
          className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
          aria-label="Folder"
        >
          <button
            type="button"
            className="hover:underline"
            onClick={() => setPath("")}
          >
            Workspace
          </button>
          {crumbs.map((name, i) => (
            <Fragment key={i}>
              <span className="text-muted-foreground">/</span>
              <button
                type="button"
                className="hover:underline"
                onClick={() => setPath(crumbs.slice(0, i + 1).join("/"))}
              >
                {name}
              </button>
            </Fragment>
          ))}
        </nav>
        <Button variant="ghost" className="px-2" onClick={reload}>
          Refresh
        </Button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void upload([...(e.target.files ?? [])])
            e.target.value = ""
          }}
        />
        <Button variant="outline" onClick={() => picker.current?.click()}>
          <UploadIcon /> Upload
        </Button>
      </div>
      {error && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {error}
        </p>
      )}
      {!loading && data?.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          This folder is empty.
        </p>
      )}
      <ul className="rounded-2xl bg-sidebar p-1 empty:hidden">
        {data?.map((entry) => {
          const full = path ? `${path}/${entry.name}` : entry.name
          return (
            <li
              key={entry.name}
              className="group flex items-center rounded-xl pr-1 text-sm hover:bg-muted/60"
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
                onClick={() => {
                  if (entry.dir) setPath(full)
                  else open(full)
                }}
              >
                {entry.dir ? (
                  <FolderIcon className="size-4 shrink-0 fill-muted-foreground/25 text-muted-foreground" />
                ) : (
                  <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {entry.name}
                  {!path && entry.name === home && (
                    <span className="text-muted-foreground"> (this bot)</span>
                  )}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {entry.dir ? ago(entry.mtime) : bytes(entry.size)}
                </span>
              </button>
              {!entry.dir && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Download ${entry.name}`}
                  nativeButton={false}
                  render={
                    <a href={fileUrl(full, true)} download={entry.name} />
                  }
                >
                  <DownloadIcon />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${entry.name}`}
                onClick={() => setDeleting(full)}
              >
                <Trash2Icon />
              </Button>
            </li>
          )
        })}
      </ul>
      <ConfirmDelete
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete ${deleting}?`}
        description="It is removed from the bots’ computer for good."
        onConfirm={async () => {
          await attempt(
            api(`/files?path=${encodeURIComponent(deleting!)}`, "DELETE")
          )
          reload()
        }}
      />
    </div>
  )
}
