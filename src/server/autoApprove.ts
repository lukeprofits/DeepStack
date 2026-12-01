/**
 * Auto-approve: reads the bottom of a Claude screen waiting on a prompt and, only when it's a
 * plain yes/no permission prompt, says which option to press. The pick is the "don't ask again"
 * / "allow all" kind of yes when there is one, else plain "Yes". Anything else (a question with
 * its own answers, a free-text field, the plan review) returns null and is left to you.
 */
const OPTION = /^(?:[❯>›]\s*)?(\d)\.\s+(.+?)$/
const ALWAYS = /don'?t ask again|allow all|always/i
/** Prompts that look yes/no but are decisions, not permissions. */
const NOT_A_PERMISSION = /keep planning|would you like to proceed\?|type something|tell claude what to do instead|chat about this/i

export function pickApproval(lines: string[]): string | null {
  // The menu sits at the bottom; only look there (an old menu higher up is history).
  const tail = lines
    .slice(-30)
    .map((l) => l.replace(/[│┃|]/g, ' ').trim())
    .filter(Boolean)
  const opts: { n: string; text: string }[] = []
  let last = -1
  tail.forEach((l, i) => {
    const m = OPTION.exec(l)
    if (!m) return
    // A new run of options starting at 1 replaces anything earlier.
    if (m[1] === '1') opts.length = 0
    else if (i - last > 3) return
    opts.push({ n: m[1], text: m[2] })
    last = i
  })
  if (opts.length < 2 || opts[0].n !== '1') return null
  // Options numbered 1, 2, 3… with nothing missing.
  if (opts.some((o, i) => o.n !== String(i + 1))) return null
  // Every option is a yes or a no: a question with its own answers has others.
  if (!opts.every((o) => /^(yes|no)\b/i.test(o.text))) return null
  if (!/^yes\b/i.test(opts[0].text) || !opts.some((o) => /^no\b/i.test(o.text))) return null
  if (tail.slice(-14).some((l) => NOT_A_PERMISSION.test(l))) return null
  const always = opts.find((o) => /^yes\b/i.test(o.text) && ALWAYS.test(o.text))
  return (always ?? opts[0]).n
}
