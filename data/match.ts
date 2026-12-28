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

// The words of a search. One-letter words ("a", the "s" of "Freddy's") are
// skipped unless they're all there is.
export function searchWords(q: string): string[] {
  const s = String(q || '').trim().toLowerCase()
  let words = s.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.some((w) => w.length > 1)) words = words.filter((w) => w.length > 1)
  words = Array.from(new Set(words))
  return s && !words.length ? [s] : words
}

const tokens = (low: string): string[] => low.replace(/['\u2018\u2019]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

function wordIn(word: string, low: string, toks: string[]): boolean {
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
