import type { Entry, FormulaEntry, FormulaVariable, TermEntry } from '../types'

export const FENCE_TAG = 'definition-entry'

/** A complete hidden block, or one still streaming (no closing fence yet). */
const BLOCK_RE = /(^|\n)[ \t]*(`{3,}|~{3,})[ \t]*definition-entry[^\n]*\n([\s\S]*?)(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g

/** The tail of a reply while the opening fence is still arriving. */
const PARTIAL_OPEN_RE = /(^|\n)[ \t]*(`{1,3}|~{1,3})([a-z-]*)$/

/**
 * Removes every hidden entry block from text meant for display, including one
 * still streaming in, so raw JSON never flashes by.
 */
export function stripBlocks(text: string): string {
  if (!text.includes(FENCE_TAG) && !/[`~][a-z-]*$/.test(text)) return text
  let out = text.replace(BLOCK_RE, '$1')
  const partial = PARTIAL_OPEN_RE.exec(out)
  if (partial) {
    const fence = partial[2] ?? ''
    const tag = partial[3] ?? ''
    // A fence that could still become ```definition-entry stays hidden until
    // the next characters say what it is.
    // A bare fence closing an open code block is left alone.
    const fencesBefore = (out.slice(0, partial.index).match(/(^|\n)[ \t]*(`{3,}|~{3,})/g) ?? []).length
    const couldBe = fence.length < 3 ? tag === '' : FENCE_TAG.startsWith(tag) && (tag !== '' || fencesBefore % 2 === 0)
    if (couldBe) out = out.slice(0, partial.index + (partial[1] ?? '').length)
  }
  return out === text ? text : out.replace(/\s+$/, '')
}

export type RawBlock = { json: string }

/** Every complete hidden block in a finished reply, in order. */
export function findBlocks(text: string): RawBlock[] {
  const found: RawBlock[] = []
  const re = new RegExp(BLOCK_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const whole = m[0]
    const fence = (m[2] ?? '```').replace(/[`~]/g, c => `\\${c}`)
    const body = m[3] ?? ''
    const closed = new RegExp(`\\n[ \\t]*${fence}[ \\t]*$`).test(whole)
    found.push({ json: closed ? body : body + '\u0000unclosed' })
  }
  return found
}

export type Draft =
  | { kind: 'term'; term: string; summary: string; forms: string[] }
  | {
      kind: 'formula'
      name: string
      aliases: string[]
      latex: string
      variants: string[]
      variables: FormulaVariable[]
    }

const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

const strList = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter(str).map(s => s.trim()))].slice(0, max)
    : []

/** Forms too short or too common to match safely are dropped. */
const UNSAFE_FORMS = new Set([
  'a', 'an', 'am', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'i', 'if', 'in',
  'is', 'it', 'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
  'the', 'and', 'for', 'but', 'not', 'you', 'are', 'was', 'its', 'can', 'has',
])

function safeForms(forms: string[], term: string): string[] {
  const t = term.toLowerCase()
  return [
    ...new Set(
      forms
        .map(f => f.trim())
        .filter(f => f.length >= 2 && !UNSAFE_FORMS.has(f.toLowerCase()) && f.toLowerCase() !== t),
    ),
  ]
}

/**
 * Reads one block's JSON into drafts (an object, or an array of them). Throws
 * with a short reason when it is malformed.
 */
export function parseBlock(raw: RawBlock): Draft[] {
  if (raw.json.endsWith('\u0000unclosed')) throw new Error('block never closed')
  let data: unknown
  try {
    data = JSON.parse(raw.json)
  } catch {
    throw new Error('not valid JSON')
  }
  const items = Array.isArray(data) ? data : [data]
  const drafts: Draft[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') throw new Error('entry is not an object')
    const o = item as Record<string, unknown>
    const kind = o.kind === 'formula' ? 'formula' : 'term'
    if (kind === 'term') {
      if (!str(o.term)) throw new Error('term missing')
      if (!str(o.summary)) throw new Error('summary missing')
      const term = o.term.trim().toLowerCase()
      drafts.push({
        kind,
        term,
        summary: o.summary.trim().replace(/\s*\n\s*/g, ' '),
        forms: safeForms(strList(o.forms, 12), term).slice(0, 8),
      })
    } else {
      if (!str(o.name)) throw new Error('formula name missing')
      if (!str(o.latex)) throw new Error('formula latex missing')
      const variables: FormulaVariable[] = Array.isArray(o.variables)
        ? o.variables.flatMap(v => {
            if (!v || typeof v !== 'object') return []
            const r = v as Record<string, unknown>
            if (!str(r.symbol) || !str(r.meaning)) return []
            return [
              {
                symbol: r.symbol.trim(),
                meaning: r.meaning.trim(),
                ...(str(r.units) ? { units: r.units.trim() } : {}),
                ...(r.constant === true ? { constant: true } : {}),
              },
            ]
          })
        : []
      drafts.push({
        kind,
        name: o.name.trim(),
        aliases: strList(o.aliases, 5),
        latex: o.latex.trim(),
        variants: strList(o.variants, 4),
        variables,
      })
    }
  }
  return drafts
}

export const entryId = (d: Draft | Entry): string =>
  d.kind === 'term' ? `term:${d.term.toLowerCase()}` : `formula:${d.name.toLowerCase()}`

export type Origin = { conversationId: string; sourceMessageId: string; now: string }

/**
 * Folds drafts into the list: a term asked again keeps its id and creation
 * time, takes the new summary and merges forms; a formula asked again takes
 * the new LaTeX and key and merges aliases and variants. Newest first.
 */
export function mergeDrafts(list: readonly Entry[], drafts: readonly Draft[], origin: Origin): Entry[] {
  const byId = new Map(list.map(e => [e.id, e] as const))
  for (const d of drafts) {
    const id = entryId(d)
    const old = byId.get(id)
    const meta = {
      id,
      conversationId: origin.conversationId,
      sourceMessageId: origin.sourceMessageId,
      createdAt: old?.createdAt ?? origin.now,
      updatedAt: origin.now,
    }
    if (d.kind === 'term') {
      const prev = old?.kind === 'term' ? old.forms : []
      const entry: TermEntry = {
        ...meta,
        kind: 'term',
        term: d.term,
        summary: d.summary,
        forms: safeForms([...d.forms, ...prev], d.term).slice(0, 8),
      }
      byId.set(id, entry)
    } else {
      const prev = old?.kind === 'formula' ? old : undefined
      const entry: FormulaEntry = {
        ...meta,
        kind: 'formula',
        name: d.name,
        aliases: [...new Set([...d.aliases, ...(prev?.aliases ?? [])])].slice(0, 5),
        latex: d.latex,
        variants: [...new Set([...d.variants, ...(prev?.variants ?? [])])].filter(v => v !== d.latex).slice(0, 8),
        variables: d.variables,
      }
      byId.set(id, entry)
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** Reads entries out of an imported file, dropping what does not parse. */
export function importEntries(data: unknown, origin: Origin): { entries: Entry[]; skipped: number } {
  const items = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { entries?: unknown }).entries)
      ? (data as { entries: unknown[] }).entries
      : []
  const entries: Entry[] = []
  let skipped = 0
  for (const item of items) {
    try {
      const [d] = parseBlock({ json: JSON.stringify(item) })
      if (!d) throw new Error('empty')
      const o = item as Record<string, unknown>
      const merged = mergeDrafts([], [d], {
        conversationId: str(o.conversationId) ? o.conversationId : origin.conversationId,
        sourceMessageId: str(o.sourceMessageId) ? o.sourceMessageId : origin.sourceMessageId,
        now: str(o.updatedAt) ? o.updatedAt : origin.now,
      })[0]
      if (!merged) throw new Error('empty')
      if (str(o.createdAt)) merged.createdAt = o.createdAt
      entries.push(merged)
    } catch {
      skipped += 1
    }
  }
  return { entries, skipped }
}
