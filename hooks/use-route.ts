"use client"

import { useSyncExternalStore } from "react"
import { flushSync } from "react-dom"

const listeners = new Set<() => void>()
let current = typeof window === "undefined" ? "" : window.location.hash

function changed() {
  const apply = () => {
    current = window.location.hash
    listeners.forEach((listener) => listener())
  }
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  if (!document.startViewTransition || still || document.hidden) return apply()
  // One transition for the whole page, so a bot can travel from the stage to its chat.
  const transition = document.startViewTransition(() => flushSync(apply))
  // Rejects when another navigation overtakes it, which is fine.
  transition.ready.catch(() => {})
  transition.finished.catch(() => {})
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    current = window.location.hash
    window.addEventListener("hashchange", changed)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener("hashchange", changed)
  }
}

/** The UI is one static page, so views live in the hash: #/c/<id>, #/routines, #/settings, ... */
export function useRoute(): { view: string; id: string; at: string } {
  const hash = useSyncExternalStore(
    subscribe,
    () => current,
    () => ""
  )
  // #/c/<chat>/<message> opens a chat at one message.
  const [view = "", id = "", at = ""] = hash.replace(/^#\/?/, "").split("/")
  return { view, id, at }
}

export function go(path: string) {
  window.location.hash = `#/${path}`
}
