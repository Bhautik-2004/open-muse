"use client"

import { useId } from "react"

import { Input } from "@/components/ui/input"
import { useFetch } from "@/hooks/use-fetch"

/** Free text with the provider's own model list as suggestions, so new models work the day they ship. */
export function ModelInput(props: {
  id?: string
  providerId: string | null
  value: string
  onChange: (value: string) => void
  placeholder?: string
}) {
  const list = useId()
  const { data, error } = useFetch<string[]>(
    props.providerId ? `/providers/${props.providerId}/models` : null
  )
  return (
    <div>
      <Input
        id={props.id}
        list={list}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-label="Model"
      />
      <datalist id={list}>
        {data?.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {error && (
        <p className="mt-1.5 text-xs wrap-anywhere text-destructive">
          Could not list models: {error}
        </p>
      )}
    </div>
  )
}
