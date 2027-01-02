"use client"

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { useState } from "react"

import { Shell, type CardProps } from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { imageUrl } from "@/lib/api"
import { cn } from "@/lib/utils"

export function GalleryCard({ card }: CardProps<"gallery">) {
  const { images } = card
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState(false)
  const now = images[index]
  const move = (by: number) =>
    setIndex((index + by + images.length) % images.length)

  return (
    <Shell title={card.title}>
      <ul
        className={cn(
          "grid gap-2",
          images.length > 1 && "grid-cols-2",
          (images.length === 3 || images.length > 4) && "sm:grid-cols-3"
        )}
      >
        {images.map((image, i) => (
          <li key={i} className="min-w-0">
            <button
              type="button"
              className="block w-full cursor-zoom-in overflow-hidden rounded-2xl bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label={`Open ${image.caption || `picture ${i + 1}`}`}
              onClick={() => {
                setIndex(i)
                setOpen(true)
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl(image.image)}
                alt={image.caption}
                loading="lazy"
                className={cn(
                  "w-full",
                  images.length > 1
                    ? "aspect-square object-cover"
                    : "max-h-96 object-contain"
                )}
              />
            </button>
            {image.caption && (
              <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">
                {image.caption}
              </p>
            )}
          </li>
        ))}
      </ul>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-[min(64rem,calc(100%-4rem))]"
          onKeyDown={(e) => {
            if (images.length < 2) return
            if (e.key === "ArrowRight") move(1)
            if (e.key === "ArrowLeft") move(-1)
          }}
        >
          <DialogTitle className="pr-10 wrap-anywhere">
            {now.caption || card.title || "Picture"}
          </DialogTitle>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl(now.image)}
            alt={now.caption}
            className="mx-auto max-h-[calc(100dvh-13rem)] max-w-full rounded-2xl object-contain"
          />
          <div className="flex min-h-7 items-center gap-2 text-muted-foreground">
            {now.url && (
              <a
                href={now.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 truncate underline-offset-4 hover:underline"
              >
                {now.url}
              </a>
            )}
            {images.length > 1 && (
              <div className="ml-auto flex shrink-0 items-center gap-1">
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Previous picture"
                  onClick={() => move(-1)}
                >
                  <ChevronLeftIcon />
                </Button>
                <span className="min-w-12 text-center tabular-nums">
                  {index + 1} of {images.length}
                </span>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Next picture"
                  onClick={() => move(1)}
                >
                  <ChevronRightIcon />
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Shell>
  )
}
