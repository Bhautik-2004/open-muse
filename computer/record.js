// Reports what the user does in a page while they show a bot how something is done. Secrets are never reported.
(tell) => {
  const describe = DESCRIBE
  const running = Symbol.for("muse-recorder")
  const before = window[running]
  window[running] = tell // a new recording takes over the listeners of an earlier one
  if (before) return
  const report = (step) => {
    try { window[window[running]]?.(step) } catch {}
  }
  const last = new WeakMap()
  const FIELD = /^(INPUT|TEXTAREA|SELECT)$/
  const CHOICE = /^(checkbox|radio|submit|button|image|reset|file|range|color)$/

  function entered(el) {
    if (!el || !FIELD.test(el.tagName) || CHOICE.test(el.type)) return
    const info = describe(el)
    const secret = info.secret || el.hasAttribute("data-muse-secret")
    const value = el.tagName === "SELECT" ? [...el.selectedOptions].map((o) => o.text.trim()).join(", ") : el.value
    if (!value || last.get(el) === value) return
    last.set(el, value)
    report({ act: el.tagName === "SELECT" ? "choose" : "type", label: info.label, value: secret ? "" : value.slice(0, 500), secret })
  }

  addEventListener("click", (e) => {
    const el = e.composedPath()[0]
    if (!e.isTrusted || !(el instanceof Element)) return
    if (FIELD.test(el.tagName) && !CHOICE.test(el.type)) return // going to a field is not a step; typing in it is
    const info = describe(el)
    // A click on a label clicks its field as well, which is the one that counts.
    if (!info || (info.tag === "label" && el.closest("label")?.control)) return
    const on = /^(checkbox|radio)$/.test(el.type) ? (el.checked ? "on" : "off") : ""
    if (info.label || on) report({ act: "click", label: info.label, role: info.role || info.tag, on })
  }, true)
  addEventListener("change", (e) => e.isTrusted && entered(e.composedPath()[0]), true)
  addEventListener("keydown", (e) => {
    const el = e.composedPath()[0]
    if (!e.isTrusted || e.key !== "Enter" || el?.tagName !== "INPUT" || CHOICE.test(el.type)) return
    entered(el)
    report({ act: "press", label: "Enter" })
  }, true)
}
