import type { Elements, RenderElement, RenderNode } from 'claude-code'

import type { Entry, FormulaEntry, TermEntry } from '../types'
import { type Block, type Inline, parseInline, splitBlocks } from './markdown'
import { type Hit, type Matcher, dropOverlaps } from './matcher'

/** Theme keys that read well in light and dark themes. */
export const PRESETS = [
  { name: 'Blue', color: 'suggestion' },
  { name: 'Purple', color: 'merged' },
  { name: 'Orange', color: 'claude' },
  { name: 'Green', color: 'success' },
] as const

export const accentOf = (i: number) => (PRESETS[i] ?? PRESETS[0]).color

type El = Pick<Elements['desktop'], 'Box' | 'Text' | 'Markdown'>

export type Ctx = {
  T: El
  m: Matcher
  accent: string
  isTerminal: boolean
  /** Columns the message draws into. */
  cols: number
  /** Prefix for this message's hover scopes. */
  scopeBase: string
  /** Counts occurrences so each has its own card. */
  n: number
}

const TERM_CARD_W = 42
const FORMULA_CARD_W = 48

const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

export const scopeBaseFor = (requestId: string) => `def-${hash(requestId)}`

const rowsFor = (len: number, width: number) => Math.max(1, Math.ceil((len * 1.15) / Math.max(10, width)))

const formsLine = (e: Entry) =>
  e.kind === 'term'
    ? e.forms.length ? `Also matches: ${e.forms.join(', ')}` : ''
    : e.aliases.length ? `Also called: ${e.aliases.join(', ')}` : ''

function TermCard(T: El, e: TermEntry, accent: string) {
  const { Box, Text } = T
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} backgroundColor="inverseText" paddingX={1} width={TERM_CARD_W}>
      <Text weight="bold">{e.term}</Text>
      <Text>{e.summary}</Text>
      {e.forms.length > 0 && (
        <Text dimColor size="footnote">
          {formsLine(e)}
        </Text>
      )}
    </Box>
  )
}

export function FormulaCard(T: El, e: FormulaEntry, accent: string, isTerminal: boolean) {
  const { Box, Text, Markdown } = T
  const math = (latex: string, display: boolean) =>
    isTerminal ? <Text>{latex}</Text> : <Markdown text={display ? `$$\n${latex}\n$$` : `$${latex}$`} />
  return (
    <Box flexDirection="column" borderStyle="round" borderColor={accent} backgroundColor="inverseText" paddingX={1} width={FORMULA_CARD_W}>
      <Text weight="bold">{e.name}</Text>
      <Box overflow="hidden">{math(e.latex, true)}</Box>
      {e.variables.length > 0 && (
        <Box flexDirection="column" marginTop={isTerminal ? 1 : 0}>
          <Text dimColor size="footnote">
            Key
          </Text>
          {e.variables.map(v => (
            <Box flexDirection="row" gap={1}>
              <Box width={8} flexShrink={0}>
                {math(v.symbol, false)}
              </Box>
              <Box flexGrow={1} flexShrink={1}>
                <Text>
                  {v.meaning}
                  {v.units ? <Text dimColor>{` (${v.units})`}</Text> : ''}
                  {v.constant ? <Text dimColor>{' · constant'}</Text> : ''}
                </Text>
              </Box>
            </Box>
          ))}
        </Box>
      )}
      {e.aliases.length > 0 && (
        <Text dimColor size="footnote">
          {formsLine(e)}
        </Text>
      )}
    </Box>
  )
}

/**
 * The card for one occurrence, hidden until its word is hovered. It opens in
 * the flow, under the line holding the word: the desktop app clips each
 * message to its own box, so a card floating outside the text is cut off.
 */
function hiddenCard(ctx: Ctx, e: Entry, scope: string) {
  const { Box } = ctx.T
  return (
    <Box display="none" hover={{ display: 'flex', scope }} marginTop={1}>
      {e.kind === 'term' ? TermCard(ctx.T, e, ctx.accent) : FormulaCard(ctx.T, e, ctx.accent, ctx.isTerminal)}
    </Box>
  )
}

type Styled = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; link?: boolean }
type Piece = Styled & { hit?: { entry: Entry; isMath: boolean } }

/** Finds what highlights a run of inline markdown holds. */
function analyse(runs: Inline[], m: Matcher): Piece[] {
  const out: Piece[] = []
  for (const r of runs) {
    if (r.kind === 'code') out.push({ text: r.text, code: true })
    else if (r.kind === 'link') out.push({ text: r.text, link: true })
    else if (r.kind === 'math') {
      const f = m.math(r.latex)
      out.push({ text: r.text, ...(f ? { hit: { entry: f, isMath: true } } : {}) })
    } else {
      const hits: Hit[] = dropOverlaps([...m.plainFormulas(r.text), ...m.words(r.text)])
      let last = 0
      const style = { bold: r.bold, italic: r.italic, strike: r.strike }
      for (const h of hits) {
        if (h.start > last) out.push({ text: r.text.slice(last, h.start), ...style })
        out.push({ text: h.text, ...style, hit: { entry: h.entry, isMath: h.entry.kind === 'formula' && h.text !== (h.entry as FormulaEntry).name && !/^[\p{L}\s'’-]+$/u.test(h.text) } })
        last = h.end
      }
      if (last < r.text.length) out.push({ text: r.text.slice(last), ...style })
    }
  }
  return out
}

const hasHit = (pieces: Piece[]) => pieces.some(p => p.hit)
const hasMath = (runs: Inline[]) => runs.some(r => r.kind === 'math')

/**
 * One wrapped run of text with its highlights and their cards: a Box holding
 * the Text, the cards placed against it.
 */
function line(ctx: Ctx, pieces: Piece[], o: { prefix?: string; absRow: number; width: number; heading?: number; dim?: boolean; italic?: boolean; cardsOut?: RenderNode[] }) {
  const { Box, Text } = ctx.T
  const cards: RenderNode[] = o.cardsOut ?? []
  let offset = o.prefix?.length ?? 0
  const children: RenderNode[] = []
  if (o.prefix) children.push(<Text dimColor>{o.prefix}</Text>)
  for (const p of pieces) {
    offset += p.text.length
    const style = {
      ...(p.bold ? { weight: 'semibold' as const } : {}),
      ...(p.italic ? { italic: true } : {}),
      ...(p.strike ? { strikethrough: true } : {}),
    }
    if (p.hit) {
      const scope = `${ctx.scopeBase}-${ctx.n++}`
      cards.push(hiddenCard(ctx, p.hit.entry, scope))
      children.push(
        p.hit.isMath ? (
          <Text {...style} underline hover={{ scope, color: ctx.accent }}>
            {p.text}
          </Text>
        ) : (
          <Text {...style} color={ctx.accent} underline hover={{ scope, inverse: true }}>
            {p.text}
          </Text>
        ),
      )
    } else if (p.code) {
      children.push(
        <Text mono color="permission">
          {p.text}
        </Text>,
      )
    } else if (p.link) {
      children.push(
        <Text color="suggestion" underline>
          {p.text}
        </Text>,
      )
    } else children.push(Object.keys(style).length ? <Text {...style}>{p.text}</Text> : p.text)
  }
  const heading = o.heading
  return {
    rows: Math.max(1, Math.ceil(offset / o.width)),
    node: (
      <Box flexDirection="column">
        <Text
          {...(heading ? { weight: 'bold' as const, size: heading <= 2 ? ('heading' as const) : ('body' as const) } : {})}
          {...(o.dim ? { dimColor: true } : {})}
          {...(o.italic ? { italic: true } : {})}
        >
          {children}
        </Text>
        {o.cardsOut ? null : cards}
      </Box>
    ),
  }
}

/** Plain text length of a block as drawn, for row estimates. */
const plainLen = (s: string) => s.replace(/[*_`~]|\]\([^)]*\)|\[/g, '').length

/**
 * Draws a message's markdown with highlights, or answers undefined when it
 * holds none, so the engine draws it as it would.
 */
export function renderMarkdown(md: string, ctx: Ctx): RenderElement | undefined {
  const { Box, Markdown } = ctx.T
  const blocks = splitBlocks(md)
  type Out = { node: RenderNode; rows: number } | { raw: string; rows: number }
  const outs: Out[] = []
  let any = false
  let absRow = 0
  const width = Math.max(20, ctx.cols)

  const pushRaw = (b: Block) => {
    const rows = b.raw.split('\n').reduce((n, l) => n + rowsFor(plainLen(l), width), 0)
    outs.push({ raw: b.raw, rows })
    absRow += rows + 1
  }

  for (const b of blocks) {
    if (b.type === 'code' || b.type === 'other') {
      pushRaw(b)
      continue
    }
    if (b.type === 'math') {
      const f = ctx.m.math(b.latex)
      if (!f) {
        pushRaw(b)
        continue
      }
      any = true
      const scope = `${ctx.scopeBase}-${ctx.n++}`
      const rows = ctx.isTerminal ? b.raw.split('\n').length + 2 : 4
      outs.push({
        rows,
        node: (
          <Box flexDirection="column">
            <Box borderStyle="round" borderColor={ctx.accent} borderDimColor hover={{ scope, borderDimColor: false }} paddingX={1} alignSelf="flex-start">
              <Markdown text={b.raw} />
            </Box>
            {hiddenCard(ctx, f, scope)}
          </Box>
        ),
      })
      absRow += rows + 1
      continue
    }
    if (b.type === 'paragraph' || b.type === 'heading' || b.type === 'quote') {
      const runs = parseInline(b.text)
      const pieces = analyse(runs, ctx.m)
      if (!hasHit(pieces)) {
        pushRaw(b)
        continue
      }
      // The chat's renderer draws inline math off the terminal; keep it there.
      if (!ctx.isTerminal && hasMath(runs)) {
        const f = pieces.find(p => p.hit?.isMath && p.hit.entry.kind === 'formula')?.hit?.entry
        if (!f) {
          pushRaw(b)
          continue
        }
        any = true
        const scope = `${ctx.scopeBase}-${ctx.n++}`
        const rows = rowsFor(plainLen(b.raw), width) + 2
        outs.push({
          rows,
          node: (
            <Box flexDirection="column">
              <Box borderStyle="round" borderColor={ctx.accent} borderDimColor hover={{ scope, borderDimColor: false }} paddingX={1}>
                <Markdown text={b.raw} />
              </Box>
              {hiddenCard(ctx, f, scope)}
            </Box>
          ),
        })
        absRow += rows + 1
        continue
      }
      any = true
      const l = line(ctx, pieces, {
        absRow,
        width,
        ...(b.type === 'heading' ? { heading: b.level } : {}),
        ...(b.type === 'quote' ? { prefix: '▎ ', dim: true, italic: true } : {}),
      })
      outs.push(l)
      absRow += l.rows + 1
      continue
    }
    if (b.type === 'list') {
      const items = b.items.map(it => {
        const runs = parseInline(it.text)
        return { it, runs, pieces: analyse(runs, ctx.m) }
      })
      const listHasMath = items.some(i => hasMath(i.runs))
      if (!items.some(i => hasHit(i.pieces)) || (!ctx.isTerminal && listHasMath)) {
        pushRaw(b)
        continue
      }
      any = true
      let rows = 0
      const nodes = items.map(({ it, pieces }) => {
        const bullet = /^\d/.test(it.marker) ? `${it.marker} ` : it.indent % 2 ? '◦ ' : '• '
        const l = line(ctx, pieces, { prefix: '  '.repeat(it.indent) + bullet, absRow: absRow + rows, width })
        rows += l.rows
        return l.node
      })
      outs.push({ rows, node: <Box flexDirection="column">{nodes}</Box> })
      absRow += rows + 1
      continue
    }
    if (b.type === 'table') {
      const parse = (c: string) => {
        const runs = parseInline(c)
        return { runs, pieces: analyse(runs, ctx.m) }
      }
      const header = b.header.map(parse)
      const rowsCells = b.rows.map(r => r.map(parse))
      const all = [header, ...rowsCells]
      if (!all.some(r => r.some(c => hasHit(c.pieces))) || (!ctx.isTerminal && all.some(r => r.some(c => hasMath(c.runs))))) {
        pushRaw(b)
        continue
      }
      any = true
      const colCount = Math.max(...all.map(r => r.length))
      const natural = Array.from({ length: colCount }, (_, i) => Math.max(3, ...all.map(r => plainLen(r[i]?.pieces.map(p => p.text).join('') ?? ''))))
      const total = natural.reduce((a, b) => a + b + 3, 0)
      const scale = total > width ? width / total : 1
      const widths = natural.map(w => Math.max(4, Math.floor(w * scale)))
      let rows = 0
      const { Box: B, Text } = ctx.T
      const drawRow = (r: typeof header, isHeader: boolean) => {
        let tallest = 1
        // A cell is too narrow for a card: the row's cards open under the row.
        const rowCards: RenderNode[] = []
        const cells = widths.map((w, i) => {
          const cell = r[i] ?? { runs: [], pieces: [] }
          const pieces = isHeader ? cell.pieces.map(p => ({ ...p, bold: true })) : cell.pieces
          const l = line(ctx, pieces, { absRow: absRow + rows, width: w, cardsOut: rowCards })
          tallest = Math.max(tallest, l.rows)
          return (
            <B width={w + 3} flexShrink={0} paddingRight={2}>
              {l.node}
            </B>
          )
        })
        rows += tallest
        return (
          <B flexDirection="column">
            <B flexDirection="row">{cells}</B>
            {rowCards}
          </B>
        )
      }
      const head = drawRow(header, true)
      const rule = <Text dimColor>{widths.map(w => '─'.repeat(w + 1)).join('──')}</Text>
      rows += 1
      const body = rowsCells.map(r => drawRow(r, false))
      outs.push({ rows, node: <B flexDirection="column">{[head, rule, ...body]}</B> })
      absRow += rows + 1
      continue
    }
  }
  if (!any) return undefined

  // Neighbouring blocks with nothing to highlight stay one Markdown, drawn by
  // the chat's own renderer.
  const children: RenderNode[] = []
  let pending: string[] = []
  const flush = () => {
    if (pending.length) children.push(<Markdown text={pending.join('\n\n')} />)
    pending = []
  }
  for (const o of outs) {
    if ('raw' in o) pending.push(o.raw)
    else {
      flush()
      children.push(o.node)
    }
  }
  flush()
  return (
    <Box flexDirection="column" gap={1}>
      {children}
    </Box>
  )
}

/** A user's prompt with its highlights; only code spans are kept apart. */
export function renderPlain(text: string, ctx: Ctx): RenderElement | undefined {
  const { Box } = ctx.T
  const width = Math.max(20, ctx.cols - 2)
  let absRow = 0
  let any = false
  const nodes = text.split('\n').map(raw => {
    const runs: Inline[] = []
    let last = 0
    for (const m of raw.matchAll(/(`+)(.+?)\1/g)) {
      if (m.index > last) runs.push({ kind: 'text', text: raw.slice(last, m.index) })
      runs.push({ kind: 'code', text: m[0] })
      last = m.index + m[0].length
    }
    if (last < raw.length || raw === '') runs.push({ kind: 'text', text: raw.slice(last) || ' ' })
    const pieces = analyse(runs, ctx.m)
    if (hasHit(pieces)) any = true
    const l = line(ctx, pieces.map(p => (p.code ? { text: p.text } : p)), { absRow, width })
    absRow += l.rows
    return l.node
  })
  if (!any) return undefined
  return <Box flexDirection="column">{nodes}</Box>
}
