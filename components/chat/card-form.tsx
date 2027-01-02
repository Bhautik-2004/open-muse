"use client"

import { useId, useState } from "react"

import {
  act,
  Outcome,
  Shell,
  useBusy,
  type CardProps,
} from "@/components/chat/card-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import type { FormField } from "@/lib/types"

type Value = string | string[]

const dateText = (day: string) =>
  new Date(`${day}T00:00Z`).toLocaleDateString(undefined, {
    dateStyle: "long",
    timeZone: "UTC",
  })

export function FormCard({ card, message }: CardProps<"form">) {
  const [values, setValues] = useState<Value[]>(() =>
    card.fields.map((f) => (f.type === "choices" ? [] : ""))
  )
  const [busy, run] = useBusy()
  const given = card.state.answers
  if (given)
    return (
      <Shell title={card.title}>
        <dl className="mb-4 space-y-3">
          {card.fields.map((f, i) => (
            <div key={i}>
              <dt className="text-muted-foreground">{f.question}</dt>
              <dd className="wrap-anywhere whitespace-pre-wrap">
                {f.type === "date" && given[i]
                  ? dateText(given[i])
                  : given[i] || "No answer"}
              </dd>
            </div>
          ))}
        </dl>
        <Outcome>You answered this.</Outcome>
      </Shell>
    )
  const missing = card.fields.filter(
    (f, i) => !f.optional && !values[i].toString().trim()
  ).length
  return (
    <Shell title={card.title}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          run("answer", () => act(message, card, "answer", { answers: values }))
        }}
      >
        <fieldset disabled={!!busy} className="space-y-4">
          {card.fields.map((field, i) => (
            <Field
              key={i}
              field={field}
              value={values[i]}
              onChange={(value) =>
                setValues((all) => all.map((v, k) => (k === i ? value : v)))
              }
            />
          ))}
        </fieldset>
        <div className="mt-4 flex items-center gap-3">
          <Button type="submit" size="sm" disabled={!!busy || missing > 0}>
            {busy ? "Sending" : "Send answers"}
          </Button>
          {missing > 0 && (
            <span className="text-xs text-muted-foreground">
              {missing} left to answer
            </span>
          )}
        </div>
      </form>
    </Shell>
  )
}

function Field({
  field,
  value,
  onChange,
}: {
  field: FormField
  value: Value
  onChange: (value: Value) => void
}) {
  const id = useId()
  const hints = [
    field.type === "choices" && "pick any",
    field.optional && "optional",
  ].filter(Boolean)
  const label = (
    <>
      {field.question}
      {hints.length > 0 && (
        <span className="font-normal text-muted-foreground">
          {" "}
          ({hints.join(", ")})
        </span>
      )}
    </>
  )
  const options = field.type === "yes_no" ? ["Yes", "No"] : field.options
  if (["choice", "choices", "yes_no"].includes(field.type)) {
    const several = Array.isArray(value)
    return (
      <fieldset>
        <legend className="mb-2 font-medium">{label}</legend>
        <div className="flex flex-wrap gap-2">
          {options.map((option) => {
            const on = several ? value.includes(option) : value === option
            return (
              <label
                key={option}
                className="cursor-pointer rounded-xl bg-muted px-3 py-1.5 wrap-anywhere has-checked:bg-foreground has-checked:text-background has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input
                  type={several ? "checkbox" : "radio"}
                  name={id}
                  className="sr-only"
                  checked={on}
                  onChange={() =>
                    onChange(
                      several
                        ? // In the order of the options, not of the clicks.
                          options.filter((o) =>
                            o === option ? !on : value.includes(o)
                          )
                        : option
                    )
                  }
                />
                {option}
              </label>
            )
          })}
        </div>
      </fieldset>
    )
  }
  const shared = {
    id,
    value: value as string,
    required: !field.optional,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(e.target.value),
  }
  return (
    <div>
      <label htmlFor={id} className="mb-2 block font-medium">
        {label}
      </label>
      {field.type === "long_text" ? (
        <Textarea {...shared} className="max-h-60 min-h-20" />
      ) : (
        <Input
          {...shared}
          type={
            field.type === "number" || field.type === "date"
              ? field.type
              : "text"
          }
          step={field.type === "number" ? "any" : undefined}
          className={field.type === "date" ? "w-auto" : undefined}
        />
      )}
    </div>
  )
}
