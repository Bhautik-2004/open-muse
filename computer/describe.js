// What an element is and what activating it would do. The approval layer judges this, not the model's word.
(el) => {
  if (!el) return null
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, 160)
  const target = el.closest("a[href],button,input,select,textarea,label,summary,[role],[onclick],[contenteditable]") || el
  const form = target.form || target.closest("form")
  const type = (target.getAttribute("type") || "").toLowerCase()
  const auto = (target.getAttribute("autocomplete") || "").toLowerCase()
  const isField = /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)
  const search =
    type === "search" || target.getAttribute("role") === "searchbox" ||
    !!target.closest('[role=search],form[action*="search" i]') ||
    /^(q|query|search)$/i.test(target.name || "")
  return {
    tag: target.tagName.toLowerCase(),
    role: target.getAttribute("role") || "",
    type,
    label: clean(
      target.getAttribute("aria-label") ||
        (isField && /^(submit|button)$/.test(type) ? target.value : "") ||
        (isField ? target.labels?.[0]?.innerText || target.placeholder || target.name : target.innerText) ||
        target.title || target.querySelector?.("img[alt]")?.alt
    ),
    href: target.tagName === "A" ? target.href : "",
    host: location.host,
    in_form: !!form,
    form_method: form ? (form.getAttribute("method") || "get").toLowerCase() : "",
    submits: !!form && ((target.tagName === "BUTTON" && (type || "submit") === "submit") || (target.tagName === "INPUT" && /^(submit|image)$/.test(type))),
    search,
    secret: type === "password" || target.hasAttribute("data-muse-secret") || /password|one-time-code|cc-/.test(auto) || /^(cvv|cvc|otp|card-?number)$/i.test(target.name || ""),
  }
}
