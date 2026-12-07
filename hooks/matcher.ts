import type { Entry, FormulaEntry, Scope } from '../types'

/** Letters, digits and the joiners that count as part of a word. */
const W = String.raw`\p{L}\p{N}\p{M}_`
const LEAD = String.raw`(?<![${W}'’-])|(?<=[^${W}]['’])|(?<=^['’])`
const TRAIL = String.raw`(?=['’]s(?![${W}'’-])|['’](?![${W}])|(?![${W}'’-]))`

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A phrase matches with any run of spaces or a line break between words. */
const pattern = (form: string) =>
  form
    .trim()
    .split(/\s+/)
    .map(escape)
    .join(String.raw`\s+`)

export type Hit = {
  start: number
  end: number
  entry: Entry
  /** The matched text, as written. */
  text: string
}

export type Matcher = {
  /** Every whole-word match of a term or formula name, longest first. */
  words: (text: string) => Hit[]
  /** The formula a whole math expression is, after normalization. */
  math: (latex: string) => FormulaEntry | undefined
  /** Every plain-text formula found in normal text. */
  plainFormulas: (text: string) => Hit[]
  isEmpty: boolean
}

/** The entries active in a conversation under a scope. */
export function activeEntries(entries: readonly Entry[], scope: Scope, conversationId: string): Entry[] {
  return scope === 'all' ? [...entries] : entries.filter(e => e.conversationId === conversationId)
}

/**
 * Normalizes a formula for comparison: no spaces, `\left(` as `(`,
 * `\frac{a}{b}` as `a/b`, multiplication dots dropped, grouping dropped.
 */
export function normalizeLatex(src: string): string {
  let s = src
    .replace(/^\s*(\$\$?|\\\[|\\\()/, '')
    .replace(/(\$\$?|\\\]|\\\))\s*$/, '')
    .replace(/\\(?:displaystyle|textstyle|,|;|:|!|quad|qquad)|\\ /g, '')
    .replace(/\\(?:left|right|big|Big|bigg|Bigg)(?=[()[\]|.]|\\[{}])/g, '')
    .replace(/\\(?:left|right)\./g, '')
    .replace(/\\[dt]frac/g, '\\frac')
    .replace(/\\cdot|\\times|·|×|\*/g, '')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/π/g, '\\pi')
    .replace(/√/g, '\\sqrt')
    .replace(/\s+/g, '')
  // \frac{a}{b} -> {a}/{b}, innermost first.
  for (let i = 0; i < 8 && s.includes('\\frac'); i++) {
    s = s.replace(/\\frac(\{[^{}]*\}|\w)(\{[^{}]*\}|\w)/g, '$1/$2')
  }
  return s
    .replace(/\\[{}]/g, '')
    .replace(/[{}()[\]]/g, '')
    .replace(/[.,;]+$/, '')
}

/** A regex finding one normalized formula in plain text, spacing and grouping free. */
function plainPattern(norm: string): string | undefined {
  const tokens = norm.match(/\^\d|\\[a-zA-Z]+|./g)
  if (!tokens || tokens.length < 3 || !/[=^]/.test(norm)) return undefined
  const gap = String.raw`[\s{}()·*]*`
  const parts = tokens.map(t => {
    if (/^\^\d$/.test(t)) {
      const d = t[1]
      const sup = d === '2' ? '²' : d === '3' ? '³' : ''
      return `(?:\\^${gap}${d}${sup ? `|${sup}` : ''})`
    }
    if (t === '\\pi') return '(?:\\\\pi|π)'
    if (t === '\\sqrt') return '(?:\\\\sqrt|√)'
    return escape(t)
  })
  // The whole expression: no operand or operator runs on at either end.
  const before = String.raw`(?<![\p{L}\p{N}^_\\])(?<![=+\-*/^]\s*)`
  const after = String.raw`(?![\p{L}\p{N}^_])(?!\s*[=+\-*/^])`
  return before + parts.join(gap) + after
}

/**
 * Builds one matcher from all active entries. When two entries list the same
 * form, the most recently updated one wins.
 */
export function buildMatcher(entries: readonly Entry[]): Matcher {
  const owner = new Map<string, Entry>()
  const byUpdate = [...entries].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
  for (const e of byUpdate) {
    const forms = e.kind === 'term' ? [e.term, ...e.forms] : [e.name, ...e.aliases]
    for (const f of forms) {
      const key = f.trim().toLowerCase().replace(/\s+/g, ' ')
      if (key.length >= 2) owner.set(key, e)
    }
  }
  const forms = [...owner.keys()].sort((a, b) => b.length - a.length)
  const wordRe = forms.length
    ? new RegExp(`(?:${LEAD})(?:${forms.map(pattern).join('|')})${TRAIL}`, 'giu')
    : undefined

  const mathOwner = new Map<string, FormulaEntry>()
  const plainParts: { re: RegExp; entry: FormulaEntry }[] = []
  for (const e of byUpdate) {
    if (e.kind !== 'formula') continue
    for (const v of [e.latex, ...e.variants]) {
      const norm = normalizeLatex(v)
      if (!norm) continue
      mathOwner.set(norm, e)
      const p = plainPattern(norm)
      if (p) plainParts.push({ re: new RegExp(p, 'gu'), entry: e })
    }
  }

  return {
    isEmpty: !wordRe && mathOwner.size === 0,
    words(text) {
      if (!wordRe) return []
      const hits: Hit[] = []
      wordRe.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = wordRe.exec(text))) {
        const key = m[0].toLowerCase().replace(/\s+/g, ' ')
        const entry = owner.get(key)
        if (entry) hits.push({ start: m.index, end: m.index + m[0].length, entry, text: m[0] })
        if (m[0].length === 0) wordRe.lastIndex++
      }
      return hits
    },
    math(latex) {
      return mathOwner.get(normalizeLatex(latex))
    },
    plainFormulas(text) {
      if (!plainParts.length || !/[=^²³]/.test(text)) return []
      const hits: Hit[] = []
      for (const { re, entry } of plainParts) {
        re.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = re.exec(text))) {
          hits.push({ start: m.index, end: m.index + m[0].length, entry, text: m[0] })
        }
      }
      return dropOverlaps(hits)
    },
  }
}

/** Keeps the longest of overlapping hits, then the earliest. */
export function dropOverlaps(hits: Hit[]): Hit[] {
  const sorted = [...hits].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
  const kept: Hit[] = []
  for (const h of sorted) {
    if (!kept.some(k => h.start < k.end && k.start < h.end)) kept.push(h)
  }
  return kept.sort((a, b) => a.start - b.start)
}
