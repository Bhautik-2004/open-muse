import { toast } from "sonner"

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

export async function api<T = void>(
  path: string,
  method = "GET",
  body?: unknown
): Promise<T> {
  const form = body instanceof FormData
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      "X-Muse": "1",
      ...(body && !form ? { "Content-Type": "application/json" } : {}),
    },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // Not JSON: a proxy error page, handled below through the status.
  }
  if (!response.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail
    const message = Array.isArray(detail)
      ? detail.map((d: { msg?: string }) => d.msg).join(". ")
      : typeof detail === "string"
        ? detail
        : `The server answered with an error (${response.status}).`
    throw new ApiError(response.status, message)
  }
  return data as T
}

/** Runs an action and shows a failure to the user. Returns undefined when it failed. */
export async function attempt<T>(action: Promise<T>): Promise<T | undefined> {
  try {
    return await action
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return undefined
  }
}

export const fileUrl = (path: string, download = false) =>
  `/api/files/content?path=${encodeURIComponent(path)}${download ? "&download=true" : ""}`
export const imageUrl = (name: string) => `/api/images/${name}`
