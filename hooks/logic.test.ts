import { expect, test } from 'claude-code/testing'

import type { Entry } from '../types'
import { findBlocks, mergeDrafts, parseBlock, stripBlocks } from './entries'
import { buildMatcher, normalizeLatex } from './matcher'
import { parseInline, splitBlocks } from './markdown'

const origin = { conversationId: 'c1', sourceMessageId: 'u1', now: '2026-12-04T20:10:00.000Z' }

const AMORT = '{"kind":"term","term":"Amortization","summary":"Amortization means paying off a loan little by little with regular payments.","forms":["amortize","amortized","amortizing","amortizations","amortise","it"]}'
const COMPOUND = String.raw`{"kind":"formula","name":"Compound interest","aliases":["compound interest formula"],"latex":"A = P\\left(1 + \\frac{r}{n}\\right)^{nt}","variants":["A = P(1 + r/n)^{nt}"],"variables":[{"symbol":"A","meaning":"amount you end up with","units":"money"},{"symbol":"P","meaning":"starting amount"},{"symbol":"r","meaning":"yearly rate"},{"symbol":"n","meaning":"times per year"},{"symbol":"t","meaning":"years","units":"years"}]}`

const reply = `Amortization is paying a loan down over time.\n\n\`\`\`definition-entry\n${AMORT}\n\`\`\``

test('the hidden block is stripped, also mid-stream', () => {
  expect(stripBlocks(reply)).toBe('Amortization is paying a loan down over time.')
  expect(stripBlocks(reply.slice(0, reply.length - 20))).toBe('Amortization is paying a loan down over time.')
  expect(stripBlocks('Answer.\n\n```defin')).toBe('Answer.')
  expect(stripBlocks('Answer.\n\n``')).toBe('Answer.')
  expect(stripBlocks('Code:\n\n```python\nprint(1)\n```')).toBe('Code:\n\n```python\nprint(1)\n```')
  expect(stripBlocks('plain text')).toBe('plain text')
})

test('a block parses into a term entry with safe forms', () => {
  const blocks = findBlocks(reply)
  expect(blocks.length).toBe(1)
  const [d] = parseBlock(blocks[0]!)
  expect(d?.kind).toBe('term')
  if (d?.kind !== 'term') return
  expect(d.term).toBe('amortization')
  expect(d.forms).toEqual(['amortize', 'amortized', 'amortizing', 'amortizations', 'amortise'])
})

test('a malformed or unclosed block throws', () => {
  expect(() => parseBlock({ json: '{nope' })).toThrow()
  expect(() => parseBlock(findBlocks('x\n```definition-entry\n{"term":"a"')[0]!)).toThrow()
  expect(() => parseBlock({ json: '{"term":"x"}' })).toThrow()
})

test('asking again replaces the summary and merges forms', () => {
  const first = mergeDrafts([], parseBlock({ json: AMORT }), origin)
  const again = mergeDrafts(first, parseBlock({ json: '{"term":"amortization","summary":"New.","forms":["amortisation"]}' }), { ...origin, now: '2026-12-05T00:00:00.000Z' })
  expect(again.length).toBe(1)
  const e = again[0]
  expect(e?.kind === 'term' && e.summary).toBe('New.')
  expect(e?.kind === 'term' && e.forms.includes('amortisation') && e.forms.includes('amortized')).toBe(true)
  expect(e?.createdAt).toBe(origin.now)
})

test('matching: whole words, case, possessive, longest wins, no stemming', () => {
  const entries: Entry[] = mergeDrafts(
    [],
    [
      ...parseBlock({ json: AMORT }),
      ...parseBlock({ json: '{"term":"opportunity cost","summary":"x","forms":["opportunity costs"]}' }),
      ...parseBlock({ json: '{"term":"cost","summary":"y","forms":["costs"]}' }),
    ],
    origin,
  )
  const m = buildMatcher(entries)
  const words = (s: string) => m.words(s).map(h => h.text)
  expect(words('Amortization and amortized, then amortizationist.')).toEqual(['Amortization', 'amortized'])
  expect(words("the amortization's schedule")).toEqual(['amortization'])
  expect(words('the opportunity\ncost and the cost')).toEqual(['opportunity\ncost', 'cost'])
  expect(words('opportunity-cost')).toEqual([])
  expect(words("'amortize' it")).toEqual(['amortize'])
})

test('when two entries list the same form the newest wins', () => {
  const a = mergeDrafts([], parseBlock({ json: '{"term":"interest","summary":"money","forms":["rate"]}' }), origin)
  const b = mergeDrafts(a, parseBlock({ json: '{"term":"rate","summary":"speed","forms":["rates"]}' }), { ...origin, now: '2026-12-05T00:00:00.000Z' })
  const hit = buildMatcher(b).words('the rate')[0]
  expect(hit?.entry.kind === 'term' && hit.entry.term).toBe('rate')
})

test('formulas match whole expressions after normalization', () => {
  const entries = mergeDrafts([], parseBlock({ json: COMPOUND }), origin)
  const m = buildMatcher(entries)
  expect(m.math(String.raw`A = P\left(1 + \frac{r}{n}\right)^{nt}`)?.name).toBe('Compound interest')
  expect(m.math('A=P(1+r/n)^{nt}')?.name).toBe('Compound interest')
  expect(m.math(String.raw`A = P\left(1 + \dfrac{r}{n}\right)^{n t}`)?.name).toBe('Compound interest')
  expect(m.math('S = P(1 + q/n)^{nt}')).toBeUndefined()
  expect(m.math('1 + r/n')).toBeUndefined()
  expect(m.words('Compound interest grows')[0]?.text).toBe('Compound interest')
  expect(normalizeLatex('I = P \\cdot r \\cdot t')).toBe(normalizeLatex('I = Prt'))
})

test('plain-text formulas the user types are found', () => {
  const pyth = mergeDrafts([], parseBlock({ json: '{"kind":"formula","name":"Pythagorean theorem","latex":"a^2 + b^2 = c^2","variables":[{"symbol":"a","meaning":"side"}]}' }), origin)
  const m = buildMatcher(pyth)
  expect(m.plainFormulas('so a^2 + b^2 = c^2 right?').map(h => h.text)).toEqual(['a^2 + b^2 = c^2'])
  expect(m.plainFormulas('so a² + b² = c² right?').length).toBe(1)
  expect(m.plainFormulas('x a^2 + b^2 = c^2 + d').length).toBe(0)
})

test('markdown blocks and inline runs', () => {
  const blocks = splitBlocks('# Title\n\nSome *text* with `code`.\n\n- one\n- two\n\n```js\nx\n```\n\n$$\nE = mc^2\n$$\n\n| a | b |\n|---|---|\n| 1 | 2 |')
  expect(blocks.map(b => b.type)).toEqual(['heading', 'paragraph', 'list', 'code', 'math', 'table'])
  const math = blocks[4]
  expect(math?.type === 'math' && math.latex).toBe('E = mc^2')
  const runs = parseInline('a **bold** and `amortized` and [link](https://x.y) and $x^2$')
  expect(runs.map(r => r.kind)).toEqual(['text', 'text', 'text', 'code', 'text', 'link', 'text', 'math'])
})

test('rescanning a few hundred messages stays under 100 ms', () => {
  const drafts = Array.from({ length: 60 }, (_, i) =>
    parseBlock({ json: JSON.stringify({ term: `term${i} word`, summary: 's', forms: [`term${i}s`, `termed${i}`] }) })[0]!,
  )
  const m = buildMatcher(mergeDrafts([], [...drafts, ...parseBlock({ json: AMORT })], origin))
  const msg = '## Heading\n\nThe loan has a variable amortization schedule and term7 word applies.\n\n- one amortized item\n- two\n\n| a | b |\n|---|---|\n| amortize | x |\n\n```js\namortized()\n```\n\n' + 'Filler sentence with nothing special in it at all. '.repeat(20)
  const t0 = Date.now()
  let hits = 0
  for (let i = 0; i < 400; i++) {
    for (const b of splitBlocks(msg)) {
      if (b.type === 'paragraph' || b.type === 'heading') for (const r of parseInline(b.text)) if (r.kind === 'text') hits += m.words(r.text).length
      if (b.type === 'list') for (const it of b.items) for (const r of parseInline(it.text)) if (r.kind === 'text') hits += m.words(r.text).length
    }
  }
  const ms = Date.now() - t0
  expect(hits).toBe(400 * 3)
  expect(ms < 100).toBe(true)
})
