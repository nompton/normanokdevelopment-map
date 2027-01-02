// How a search matches text. The news site has the same rules in
// src/lib/match.js: change both together. Every word of the search must be
// somewhere in the text, however it's punctuated or spaced: "mcdonalds" finds
// McDonald's, "pf changs" P.F. Chang's, "chickfila" Chick-fil-A, "7brew" 7 Brew.

// The same word written two ways. The other form has to be a whole word: "north"
// finds "N Flood Ave", not every name with an n in it.
const SAME = [
  ['theater', 'theatre'], ['center', 'centre'],
  ['street', 'st'], ['avenue', 'ave'], ['boulevard', 'blvd'], ['parkway', 'pkwy'], ['highway', 'hwy'],
  ['drive', 'dr'], ['road', 'rd'], ['lane', 'ln'], ['place', 'pl'], ['court', 'ct'],
  ['north', 'n'], ['south', 's'], ['east', 'e'], ['west', 'w'],
  ['northwest', 'nw'], ['northeast', 'ne'], ['southwest', 'sw'], ['southeast', 'se'],
]
const otherForms = (word: string): string[] => SAME.filter((g) => g.includes(word)).map((g) => g.find((x) => x !== word) as string)

// Words of a question ("when is Target opening") that say nothing about a place.
const FILLER = new Set<string>(('a an the is are was be being been will it that this there what whats when whens where wheres who why how do does did can i you we my me near '
  + 'in on at of for to from by with and or out any new going coming come getting built building open opens opened opening closed closing date status update updates news '
  + 'city town map project projects store norman bixby noble oklahoma ok').split(' '))

// A kind of place, which one pin with that word in its name doesn't answer.
const KIND = new Set<string>('restaurant restaurants home homes house houses shop shops shopping business businesses office offices'.split(' '))

// The words of a search. One-letter words ("a", the "s" of "Freddy's") are
// skipped, except a number ("7 Brew"); initials are one word ("H-E-B" → "heb"),
// and so is a name made only of little words ("In-N-Out" → "innout").
export function searchWords(q: string): string[] {
  const s = String(q || '').trim().toLowerCase()
  const all = s.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  let words: string[] = []
  let run = ''
  for (const w of [...all, '']) {
    if (/^\p{L}$/u.test(w)) { run += w; continue }
    if (run.length > 1) words.push(run)
    run = ''
    if (w) words.push(w)
  }
  if (all.length > 1 && words.length && words.every((w) => w.length < 4 && FILLER.has(w))) words = [all.join('')]
  if (!words.length) words = all
  words = Array.from(new Set(words))
  return s && !words.length ? [s] : words
}

const tokens = (low: string): string[] => low.replace(/['\u2018\u2019]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

function wordIn(word: string, low: string, toks: string[]): boolean {
  // A lone number is a whole word ("9" isn't in "2019"), or the front of "7brew".
  if (/^\d$/.test(word)) return toks.some((t) => t === word || (t[0] === word && /^\d\p{L}{3,}$/u.test(t)))
  if (low.includes(word)) return true
  if (otherForms(word).some((f) => toks.includes(f))) return true
  // Run together: "Chick-fil-A" read as "chickfila", "7 Brew" as "7brew".
  return toks.some((_, i) => {
    let run = ''
    for (let j = i; j < toks.length && run.length < word.length; j++) run += toks[j]
    return run.startsWith(word)
  })
}

// matchedWords('Chick-fil-A East', ['chickfila', 'west']) → ['chickfila']
function matchedWords(text: string, words: string[]): string[] {
  const low = String(text || '').toLowerCase()
  const toks = tokens(low)
  return words.filter((w) => wordIn(w, low, toks))
}
export const hasAll = (text: string, words: string[]): boolean => matchedWords(text, words).length === words.length
export const hasAny = (text: string, words: string[]): boolean => matchedWords(text, words).length > 0

// How many single-letter slips (a letter wrong, missing, extra, or two swapped)
// separate two words.
function slips(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

// For a search that finds nothing: the words to try instead, or null. Leaves out
// the question around a name ("when is target opening" → target), fixes a slip in
// a project's name ("chipolte" → chipotle), and drops what follows a name that is
// complete without it ("dunkin donuts" → dunkin). `pins` need name and address.
export function looser(q: string, pins: { name: string; address?: string }[]): string[] | null {
  const words = searchWords(q)
  const kept = words.filter((w) => !FILLER.has(w))
  if (kept.every((w) => KIND.has(w))) return null // none left, or only "restaurants"
  const text = pins.map((p) => `${p.name} ${p.address || ''}`).join(' ').toLowerCase()
  const toks = Array.from(new Set(tokens(text)))
  const names = new Set(pins.flatMap((p) => tokens(String(p.name || '').toLowerCase())).filter((t) => t.length > 4 && !FILLER.has(t)))
  const fix = (w: string): string => {
    if (w.length < 5 || wordIn(w, text, toks)) return w
    const most = w.length > 9 ? 3 : w.length > 6 ? 2 : 1
    let best = w, by = most + 1
    for (const n of Array.from(names)) if (n[0] === w[0] && Math.abs(n.length - w.length) < by) { const k = slips(w, n); if (k < by) { best = n; by = k } }
    return best
  }
  let out = kept.map(fix)
  const known = out.filter((w) => wordIn(w, text, toks))
  if (known.length < out.length && known.length && out.slice(0, known.length).every((w, i) => w === known[i])) {
    const whole = known.join('')
    if (pins.some((p) => tokens(String(p.name || '').split(/\s+[—–-]\s+/)[0].toLowerCase()).join('') === whole)) out = known
  }
  return out.join(' ') === words.join(' ') ? null : out
}
