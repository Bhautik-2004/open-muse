// Evaluated in every frame. Returns readable page text with a [ref] on each interactive element.
(prefix) => {
  const INTERACTIVE =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],' +
    "[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch]," +
    "[role=combobox],[role=textbox],[role=searchbox],[onclick]"
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"])
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim()
  let n = 0
  let out = ""
  const line = () => {
    if (out && !out.endsWith("\n")) out += "\n"
  }

  function label(el) {
    const by = el.getAttribute("aria-labelledby")
    const named = by && by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.innerText).join(" ")
    const isField = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)
    const button = isField && /^(submit|button|reset)$/.test(el.type)
    return clean(
      el.getAttribute("aria-label") || named || (button && el.value) ||
        (isField ? el.labels?.[0]?.innerText || el.placeholder || el.name : el.innerText) ||
        el.title || el.querySelector?.("img[alt]")?.alt || ""
    ).slice(0, 160)
  }

  function describe(el) {
    const ref = `${prefix}e${++n}`
    el.setAttribute("data-muse-ref", ref)
    const role = el.getAttribute("role") || { A: "link", INPUT: el.type, SUMMARY: "toggle" }[el.tagName] || el.tagName.toLowerCase()
    let s = `[${ref}] ${role} "${label(el)}"`
    if (el.tagName === "SELECT") s += ` options: ${[...el.options].slice(0, 30).map((o) => (o.selected ? "*" : "") + clean(o.text)).join(" | ")}`
    else if (el.type === "password" || el.hasAttribute("data-muse-secret")) s += el.value ? " (filled)" : " (empty)"
    else if (/^(checkbox|radio)$/.test(el.type)) s += el.checked ? " (checked)" : " (unchecked)"
    else if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && el.value) s += ` value="${clean(el.value).slice(0, 200)}"`
    if (el.disabled || el.getAttribute("aria-disabled") === "true") s += " (disabled)"
    return s
  }

  function walk(node) {
    if (out.length > 40000) return
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/\s+/g, " ")
      if (t.trim()) out += t
      return
    }
    if (node.nodeType !== 1 || SKIP.has(node.tagName.toUpperCase())) return
    if (node.checkVisibility && !node.checkVisibility({ visibilityProperty: true })) {
      // display:contents reports invisible but its children can be visible
      if (getComputedStyle(node).display !== "contents") return
    }
    if (node.matches(INTERACTIVE)) {
      line()
      out += describe(node) + "\n"
      return
    }
    const inline = getComputedStyle(node).display.startsWith("inline")
    if (!inline) line()
    if (/^H[1-6]$/.test(node.tagName)) out += "#".repeat(+node.tagName[1]) + " "
    if (node.tagName === "LI") out += "- "
    if (node.tagName === "IMG" && node.alt) out += `(image: ${clean(node.alt)}) `
    for (const child of (node.shadowRoot || node).childNodes) walk(child)
    if (node.tagName === "TD" || node.tagName === "TH") out += " | "
    else if (!inline) line()
  }

  document.querySelectorAll("[data-muse-ref]").forEach((e) => e.removeAttribute("data-muse-ref"))
  if (document.body) walk(document.body)
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim()
}
