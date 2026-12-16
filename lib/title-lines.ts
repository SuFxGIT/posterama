// lib/title-lines.ts — splits a long title into a big first line and a smaller second
// line, the way poster designers break them: "Swept / From the Sea",
// "Mission Impossible / Dead Reckoning".

/** Titles up to this many characters stay on one line. */
export const ONE_LINE_MAX = 15
/** Most characters the second (half-size) line should carry. */
const LINE2_MAX = 30

/** Small words a second line can start with. */
const CONNECTORS = new Set([
  "a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "of", "on", "or",
  "the", "to", "under", "vs", "vs.", "with", "&",
])

export function splitTitle(title: string | null | undefined): [string, string] {
  const t = (title ?? "").replace(/\s+/g, " ").trim()
  if (t.length <= ONE_LINE_MAX) return [t, ""]

  // A subtitle after a colon or a spaced dash
  const sub = /^(.+)\s*(?::|\s[-–—]\s)\s*(.+)$/.exec(t)
  if (sub) return [sub[1]!.trim(), sub[2]!.trim()]

  const words = t.split(" ")
  const at = (i: number): [string, string] => [words.slice(0, i).join(" "), words.slice(i).join(" ")]

  // Before the first small word, when the first line still fits
  for (let i = 1; i < words.length; i++) {
    if (!CONNECTORS.has(words[i]!.toLowerCase())) continue
    const [a, b] = at(i)
    if (a.length <= ONE_LINE_MAX) return [a, b]
    break
  }

  // Else the longest first line that fits, with a second line that isn't too long
  let best: [string, string] | null = null
  for (let i = 1; i < words.length; i++) {
    const [a, b] = at(i)
    if (a.length > ONE_LINE_MAX) break
    if (b.length <= LINE2_MAX || !best) best = [a, b]
  }
  return best ?? at(1)
}
