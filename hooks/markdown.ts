/**
 * Just enough markdown to find where highlights may go: blocks the chat's own
 * renderer keeps (code, math, html, rules) and blocks the mod may redraw.
 */

export type Block =
  | { type: 'code' | 'other'; raw: string }
  | { type: 'math'; raw: string; latex: string }
  | { type: 'paragraph'; raw: string; text: string }
  | { type: 'heading'; raw: string; level: number; text: string }
  | { type: 'list'; raw: string; items: ListItem[] }
  | { type: 'quote'; raw: string; text: string }
  | { type: 'table'; raw: string; header: string[]; rows: string[][] }

export type ListItem = { indent: number; marker: string; text: string }

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map(c => c.trim())

export function splitBlocks(md: string): Block[] {
  const lines = md.split('\n')
  const blocks: Block[] = []
  let i = 0
  const take = (from: number, to: number) => lines.slice(from, to).join('\n')
  const L = (n: number) => lines[n] ?? ''

  while (i < lines.length) {
    const line = L(i)
    if (line.trim() === '') {
      i++
      continue
    }
    const start = i
    const fence = FENCE.exec(line)
    if (fence) {
      const mark = fence[1] ?? '```'
      const close = new RegExp(`^ {0,3}${mark.startsWith('`') ? '`' : '~'}{${mark.length},}\\s*$`)
      i++
      while (i < lines.length && !close.test(L(i))) i++
      i = Math.min(i + 1, lines.length)
      blocks.push({ type: 'code', raw: take(start, i) })
      continue
    }
    const t = line.trim()
    if (t.startsWith('$$') || t.startsWith('\\[')) {
      const closer = t.startsWith('$$') ? '$$' : '\\]'
      const one = t.length > 2 && t.endsWith(closer)
      if (!one) {
        i++
        while (i < lines.length && !L(i).trim().endsWith(closer)) i++
      }
      i = Math.min(i + 1, lines.length)
      const raw = take(start, i)
      const inner = raw.trim().slice(2, -2).trim()
      blocks.push({ type: 'math', raw, latex: inner })
      continue
    }
    if (RULE.test(line) || /^\s*</.test(line)) {
      i++
      blocks.push({ type: 'other', raw: line })
      continue
    }
    const h = HEADING.exec(line)
    if (h) {
      i++
      blocks.push({ type: 'heading', raw: line, level: (h[1] ?? '#').length, text: h[2] ?? '' })
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(L(i + 1))) {
      const header = cells(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && L(i).includes('|') && L(i).trim() !== '') {
        rows.push(cells(L(i)))
        i++
      }
      blocks.push({ type: 'table', raw: take(start, i), header, rows })
      continue
    }
    if (LIST.test(line)) {
      const items: ListItem[] = []
      while (i < lines.length) {
        const l = L(i)
        const m = LIST.exec(l)
        if (m) {
          items.push({ indent: Math.floor((m[1] ?? '').replace(/\t/g, '    ').length / 2), marker: m[2] ?? '-', text: m[3] ?? '' })
        } else if (l.trim() !== '' && /^\s+/.test(l) && items.length) {
          const prev = items[items.length - 1]
          if (prev) prev.text += ' ' + l.trim()
        } else if (l.trim() === '' && i + 1 < lines.length && LIST.test(L(i + 1))) {
          // A loose list keeps going across one blank line.
        } else break
        i++
      }
      blocks.push({ type: 'list', raw: take(start, i), items })
      continue
    }
    if (/^ {0,3}>/.test(line)) {
      while (i < lines.length && /^ {0,3}>/.test(L(i))) i++
      const raw = take(start, i)
      blocks.push({ type: 'quote', raw, text: raw.replace(/^ {0,3}> ?/gm, '').replace(/\n/g, ' ') })
      continue
    }
    while (
      i < lines.length &&
      L(i).trim() !== '' &&
      !(i > start && (FENCE.test(L(i)) || HEADING.test(L(i)) || LIST.test(L(i)) || /^ {0,3}>/.test(L(i)) || L(i).trim().startsWith('$$')))
    )
      i++
    const raw = take(start, i)
    blocks.push({ type: 'paragraph', raw, text: raw.replace(/ {2,}\n|\\\n/g, '\n').replace(/(?<!\n)\n(?!\n)/g, ' ') })
  }
  return blocks
}

/** One run of inline text and how it is styled. */
export type Inline =
  | { kind: 'text'; text: string; bold?: boolean; italic?: boolean; strike?: boolean }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'math'; text: string; latex: string }

const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\$\$([^$]+?)\$\$|\\\((.+?)\\\)|(?<![\\$\w])\$(?=\S)([^$\n]*?[^\s\\$])\$(?![\w$])|!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>|(\*\*|__)(?=\S)([\s\S]+?)(?<=\S)\9|(\*|_)(?=\S)([\s\S]+?)(?<=\S)\11(?![\w*])|~~(?=\S)([\s\S]+?)(?<=\S)~~|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g

/** Splits a block's inline markdown into styled runs. */
export function parseInline(src: string, style: { bold?: boolean; italic?: boolean; strike?: boolean } = {}): Inline[] {
  const out: Inline[] = []
  let last = 0
  const pushText = (text: string) => {
    if (!text) return
    const t = text.replace(/\\([\\`*_{}[\]()#+\-.!|~$])/g, '$1')
    out.push({ kind: 'text', text: t, ...style })
  }
  const re = new RegExp(INLINE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    pushText(src.slice(last, m.index))
    last = m.index + m[0].length
    if (m[1]) out.push({ kind: 'code', text: (m[2] ?? '').replace(/^ (.*) $/, '$1') })
    else if (m[3] !== undefined) out.push({ kind: 'math', text: m[0], latex: m[3] })
    else if (m[4] !== undefined) out.push({ kind: 'math', text: m[0], latex: m[4] })
    else if (m[5] !== undefined) out.push({ kind: 'math', text: m[0], latex: m[5] })
    else if (m[7] !== undefined) out.push({ kind: 'link', text: m[6] || m[7], href: m[7] })
    else if (m[8] !== undefined) out.push({ kind: 'link', text: m[8], href: m[8] })
    else if (m[9]) out.push(...parseInline(m[10] ?? '', { ...style, bold: true }))
    else if (m[11]) out.push(...parseInline(m[12] ?? '', { ...style, italic: true }))
    else if (m[13] !== undefined) out.push(...parseInline(m[13], { ...style, strike: true }))
    else if (m[14]) out.push({ kind: 'link', text: m[14], href: m[14] })
  }
  pushText(src.slice(last))
  return out
}
