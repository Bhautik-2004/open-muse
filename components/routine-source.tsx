"use client"

import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Field } from "@/components/view-header"
import type { Source } from "@/lib/types"

type Github = Extract<Source, { kind: "github" }>

const WHAT: Record<Github["what"], string> = {
  issues: "New issue",
  pulls: "New pull request",
  comments: "New comment",
  releases: "New release",
  commits: "New commit",
  failures: "Failed workflow run",
}

export const EVENTS = [
  { value: "", label: "Nothing else" },
  { value: "email", label: "An email arrives" },
  { value: "github", label: "Something happens on GitHub" },
  { value: "feed", label: "A feed has something new" },
  { value: "webhook", label: "A webhook is called" },
]

export const BLANK: Record<Source["kind"], Source> = {
  email: {
    kind: "email",
    host: "",
    port: 993,
    user: "",
    sender: "",
    subject: "",
  },
  github: { kind: "github", repo: "", what: "issues" },
  feed: { kind: "feed", url: "" },
}

export function describeSource(source: Source): string {
  if (source.kind === "email") return `New email to ${source.user}`
  if (source.kind === "github") return `${WHAT[source.what]} in ${source.repo}`
  return `New in ${source.url.replace(/^https?:\/\//, "")}`
}

/** Where the best known mail services take sign-ins, so most people never have to look it up. */
function mailServer(address: string): string {
  const domain = address.split("@")[1]?.toLowerCase() ?? ""
  return (
    {
      "gmail.com": "imap.gmail.com",
      "googlemail.com": "imap.gmail.com",
      "icloud.com": "imap.mail.me.com",
      "me.com": "imap.mail.me.com",
      "yahoo.com": "imap.mail.yahoo.com",
      "fastmail.com": "imap.fastmail.com",
      "gmx.net": "imap.gmx.net",
      "web.de": "imap.web.de",
    }[domain] ?? ""
  )
}

export function SourceFields(props: {
  source: Source
  onSource: (source: Source) => void
  secret: string
  onSecret: (secret: string) => void
  /** A password or token is saved for this source already. */
  saved: boolean
}) {
  const { source, onSource } = props
  const secret = {
    type: "password",
    autoComplete: "new-password",
    value: props.secret,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      props.onSecret(e.target.value),
    placeholder: props.saved ? "Unchanged" : undefined,
  }

  if (source.kind === "email")
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email address" htmlFor="mail-user">
          <Input
            id="mail-user"
            required
            autoComplete="off"
            value={source.user}
            onChange={(e) => {
              const user = e.target.value
              const known = mailServer(source.user)
              // Fill the server in, but never over one that was typed.
              const host =
                !source.host || source.host === known
                  ? mailServer(user)
                  : source.host
              onSource({ ...source, user, host })
            }}
          />
        </Field>
        <Field label="Mail server" htmlFor="mail-host">
          <Input
            id="mail-host"
            required
            value={source.host}
            onChange={(e) => onSource({ ...source, host: e.target.value })}
            placeholder="imap.example.com"
          />
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Password"
            htmlFor="mail-secret"
            hint="Gmail, iCloud and Yahoo need an app password, which you make in your account’s security settings. Mail is only read, never changed or marked as read."
          >
            <Input id="mail-secret" required={!props.saved} {...secret} />
          </Field>
        </div>
        <Field label="Only from" htmlFor="mail-sender">
          <Input
            id="mail-sender"
            value={source.sender}
            onChange={(e) => onSource({ ...source, sender: e.target.value })}
            placeholder="Anyone"
          />
        </Field>
        <Field label="Subject contains" htmlFor="mail-subject">
          <Input
            id="mail-subject"
            value={source.subject}
            onChange={(e) => onSource({ ...source, subject: e.target.value })}
            placeholder="Anything"
          />
        </Field>
      </div>
    )

  if (source.kind === "github")
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Repository" htmlFor="github-repo">
          <Input
            id="github-repo"
            required
            pattern="[\w.\-]+/[\w.\-]+"
            title="owner/name"
            value={source.repo}
            onChange={(e) =>
              onSource({
                ...source,
                repo: e.target.value
                  .trim()
                  .replace(/^(https?:\/\/)?github\.com\//, ""),
              })
            }
            placeholder="owner/name"
          />
        </Field>
        <Field label="What">
          <Select
            items={WHAT}
            value={source.what}
            onValueChange={(v) =>
              onSource({ ...source, what: v as Github["what"] })
            }
          >
            <SelectTrigger className="w-full" aria-label="What happens">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(WHAT).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Token"
            htmlFor="github-secret"
            hint="Needed for private repositories. Read access is enough. Leave it empty for public ones."
          >
            <Input id="github-secret" {...secret} />
          </Field>
        </div>
      </div>
    )

  return (
    <Field label="Address of the feed" htmlFor="feed-url" hint="RSS or Atom.">
      <Input
        id="feed-url"
        type="url"
        required
        value={source.url}
        onChange={(e) => onSource({ ...source, url: e.target.value })}
        placeholder="https://example.com/feed.xml"
      />
    </Field>
  )
}
