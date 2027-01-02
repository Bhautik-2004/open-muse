import { api, attempt } from "@/lib/api"
import { AUTONOMY } from "@/lib/format"
import { useStore } from "@/lib/store"
import type { Autonomy, Bot } from "@/lib/types"

/** Without a sandbox the server reviews "full" like "auto", so it is not offered. */
export function autonomyLevels(local: boolean): Autonomy[] {
  return (Object.keys(AUTONOMY) as Autonomy[]).filter(
    (level) => !local || level !== "full"
  )
}

/** What a bot's setting amounts to on this installation. */
export const effectiveAutonomy = (level: Autonomy, local: boolean): Autonomy =>
  local && level === "full" ? "auto" : level

// One at a time: each save sends the whole bot, so two that cross could undo each other.
let saving: Promise<unknown> = Promise.resolve()

/** Changes a bot in place. It shows at once, and goes back if the server refuses. */
export function updateBot(id: string, change: Partial<Bot>): Promise<boolean> {
  const show = (part: Partial<Bot>) =>
    useStore.setState((s) => ({
      bots: s.bots.map((b) => (b.id === id ? { ...b, ...part } : b)),
    }))
  show(change)
  const saved = saving.then(async () => {
    const bot = useStore.getState().bots.find((b) => b.id === id)
    if (!bot) return false
    // Something else may have refreshed the list while this was waiting its turn.
    const row = await attempt(
      api<Bot>(`/bots/${id}`, "PUT", { ...bot, ...change })
    )
    if (row) return true
    await useStore
      .getState()
      .refresh()
      .catch(() => {})
    return false
  })
  saving = saved
  return saved
}
