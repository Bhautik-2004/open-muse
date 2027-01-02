import {
  BookOpenIcon,
  BrainIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  FileIcon,
  GlobeIcon,
  HandIcon,
  KeyRoundIcon,
  LayoutListIcon,
  type LucideIcon,
  MailIcon,
  PlugIcon,
  TargetIcon,
  TerminalIcon,
  UsersIcon,
} from "lucide-react"

import type { ToolPart } from "@/lib/types"

/** One plain line for a tool call: what it did, and to what. */
export function describeTool(part: ToolPart): {
  icon: LucideIcon
  label: string
  target: string
} {
  const text = (key: string) =>
    typeof part.input[key] === "string" ? (part.input[key] as string) : ""
  const { name } = part
  switch (name) {
    case "shell":
      return {
        icon: TerminalIcon,
        label:
          part.status === "done" || part.status === "error" ? "Ran" : "Run",
        target: text("command"),
      }
    case "list_files":
      return {
        icon: FileIcon,
        label: "Listed",
        target: text("path") || "its folder",
      }
    case "read_file":
      return { icon: FileIcon, label: "Read", target: text("path") }
    case "write_file":
      return { icon: FileIcon, label: "Wrote", target: text("path") }
    case "edit_file":
      return { icon: FileIcon, label: "Edited", target: text("path") }
    case "share_file":
      return { icon: FileIcon, label: "Shared", target: text("path") }
    case "show_chart":
      return { icon: ChartColumnIcon, label: "Drew", target: text("title") }
    case "draft_email":
      return { icon: MailIcon, label: "Drafted", target: text("subject") }
    case "show_table":
    case "ask_form":
    case "show_numbers":
    case "compare":
    case "propose_edit":
    case "show_calendar":
    case "show_checklist":
    case "show_images":
    case "show_sources":
    case "show_map":
    case "show_inbox":
    case "show_tasks":
    case "show_items":
      return {
        icon: LayoutListIcon,
        label: "Made a card",
        target: text("title"),
      }
    case "show_pull_request":
      return {
        icon: LayoutListIcon,
        label: "Looked up",
        target: `${text("repo")} #${part.input.number ?? ""}`,
      }
    case "show_day":
      return {
        icon: LayoutListIcon,
        label: "Looked up",
        target: text("date") || "today",
      }
    case "read_page":
      return { icon: GlobeIcon, label: "Read", target: text("url") }
    case "browser_open":
      return { icon: GlobeIcon, label: "Opened", target: text("url") }
    case "browser_type":
      return { icon: GlobeIcon, label: "Typed", target: text("text") }
    case "browser_press":
      return { icon: GlobeIcon, label: "Pressed", target: text("key") }
    case "browser_select":
      return { icon: GlobeIcon, label: "Chose", target: text("option") }
    case "browser_upload":
      return { icon: GlobeIcon, label: "Uploaded", target: text("path") }
    case "fill_login":
      return {
        icon: KeyRoundIcon,
        label: part.status === "done" ? "Filled in" : "Fill in",
        target: `login ${text("login")}`,
      }
    case "request_takeover":
      return {
        icon: HandIcon,
        label: "Asked you to take over",
        target: text("reason"),
      }
    case "remember":
      return { icon: BrainIcon, label: "Remembered", target: text("fact") }
    case "save_goal":
      return {
        icon: TargetIcon,
        label: "Updated the goal",
        target: text("title"),
      }
    case "forget":
      return { icon: BrainIcon, label: "Forgot a memory", target: "" }
    case "use_skill":
      return {
        icon: BookOpenIcon,
        label: "Used the skill",
        target: text("name"),
      }
    case "save_skill":
      return {
        icon: BookOpenIcon,
        label: "Saved the skill",
        target: text("name"),
      }
    case "create_routine":
      return {
        icon: CalendarClockIcon,
        label: "Scheduled",
        target: text("title"),
      }
    case "delegate": {
      const count = Array.isArray(part.input.tasks)
        ? part.input.tasks.length
        : 0
      return {
        icon: UsersIcon,
        label: `Delegated ${count} ${count === 1 ? "task" : "tasks"}`,
        target: "",
      }
    }
  }
  if (name.startsWith("browser_")) {
    const verb = {
      click: "Clicked",
      click_at: "Clicked",
      snapshot: "Read the page",
      scroll: "Scrolled",
      back: "Went back",
    }
    const action = name.slice(8) as keyof typeof verb
    return {
      icon: GlobeIcon,
      label: verb[action] ?? "Looked at the page",
      target: "",
    }
  }
  if (name.endsWith("_routines") || name.endsWith("_routine"))
    return {
      icon: CalendarClockIcon,
      label:
        name === "list_routines" ? "Checked its routines" : "Deleted a routine",
      target: "",
    }
  const [connector, tool] = name.split("__")
  return {
    icon: PlugIcon,
    label: connector.replaceAll("_", " "),
    target: (tool ?? "").replaceAll("_", " "),
  }
}

/** The same call while it is still going, for the live status line. */
export function describeRunning({ name, input }: ToolPart): string {
  if (name === "browser_open") {
    const url = String(input.url ?? "").replace(/^\w+:\/\//, "")
    return `Opening ${url.split("/")[0] || "a page"}`
  }
  if (name === "read_page") {
    const url = String(input.url ?? "").replace(/^\w+:\/\/(www\.)?/, "")
    return url.startsWith("html.duckduckgo.com")
      ? "Searching the web"
      : `Reading ${url.split("/")[0] || "a page"}`
  }
  const file = String(input.path ?? "")
    .split("/")
    .at(-1)
  const plain: Record<string, string> = {
    shell: "Running a command",
    list_files: "Looking through files",
    read_file: `Reading ${file}`,
    write_file: `Writing ${file}`,
    edit_file: `Editing ${file}`,
    share_file: `Sharing ${file}`,
    browser_snapshot: "Reading the page",
    browser_screenshot: "Looking at the page",
    browser_type: "Typing",
    browser_scroll: "Scrolling",
    delegate: "Working on tasks in parallel",
    remember: "Saving a memory",
    react: "Reacting",
    save_goal: "Updating your goals",
    suggest: "Having an idea",
    use_skill: "Reading a skill",
    update_plan: "Planning",
  }
  if (plain[name]) return plain[name]
  if (name.startsWith("browser_")) return "Using the browser"
  if (name.includes("__"))
    return `Using ${name.split("__")[0].replaceAll("_", " ")}`
  return "Working"
}
