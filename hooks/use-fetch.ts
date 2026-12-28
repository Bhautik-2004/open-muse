"use client"

import { useCallback, useEffect, useState } from "react"

import { api } from "@/lib/api"

/** Loads one API path, reloading when it changes. Pass null to skip. */
export function useFetch<T>(path: string | null) {
  const [result, setResult] = useState<{
    path: string
    data?: T
    error?: string
  } | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    if (!path) return
    let stale = false
    api<T>(path).then(
      (data) => !stale && setResult({ path, data }),
      (e: Error) => !stale && setResult({ path, error: e.message })
    )
    return () => {
      stale = true
    }
  }, [path, version])

  const current = result?.path === path ? result : null
  return {
    data: current?.data,
    error: current?.error,
    loading: !!path && !current,
    reload,
  }
}
