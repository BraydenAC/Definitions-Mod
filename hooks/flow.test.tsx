import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const AMORT = '{"kind":"term","term":"amortization","summary":"Amortization means paying off a loan little by little with regular payments.","forms":["amortize","amortized","amortizing","amortizations"]}'
const COMPOUND = String.raw`{"kind":"formula","name":"Compound interest","aliases":["compound interest formula"],"latex":"A = P\\left(1 + \\frac{r}{n}\\right)^{nt}","variants":["A = P(1 + r/n)^{nt}"],"variables":[{"symbol":"A","meaning":"amount you end up with","units":"money"},{"symbol":"P","meaning":"starting amount"},{"symbol":"r","meaning":"yearly rate"},{"symbol":"n","meaning":"times per year"},{"symbol":"t","meaning":"years","units":"years"}]}`

const fence = (json: string) => '\n\n```definition-entry\n' + json + '\n```'

async function boot($: Engine, on: On, session = 'conv-1', store: Record<string, unknown> = {}) {
  mock.store(on, store)
  mock.clock(on, { now: Date.parse('2026-12-04T20:10:00Z') })
  on('command.register', () => ({ value: { command: 'definitions' } }))
  on('session.id', () => ({ value: session }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' as const }] }))
  // What the engine draws where the mod leaves a message alone.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{`engine:${(e.props as { text?: string }).text ?? ''}`}</Text>
  })
  await ($.session as unknown as { start: (x: unknown) => Promise<unknown> }).start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

async function reply($: Engine, text: string, uuid = 'a1') {
  // A finished reply's text block, as the query loop appends it.
  await ($.session.append as unknown as (x: unknown) => Promise<unknown>)({
    message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text }] },
    door: 'response',
    origin: { kind: 'model', model: 'claude' },
    uuid,
  })
}

const assistant = (text: string, surface: 'desktop' | 'terminal' = 'desktop') =>
  ({
    plugin: 'definitions',
    surface,
    component: 'AssistantMessage',
    requestId: 'm1',
    props: { text, isFirstOfReply: true },
  }) as const

const user = (text: string) =>
  ({
    plugin: 'definitions',
    surface: 'desktop',
    component: 'UserMessage',
    requestId: 'u1',
    props: { text, origin: { kind: 'composer' }, isExpanded: false },
  }) as const

test('capture, hide, and highlight earlier text and the question', async ($, on) => {
  await boot($, on)
  // Nothing saved yet: the engine draws the message itself.
  let ui = await $.ui.mount(assistant('The loan has a variable amortization schedule.'))
  expect((await ui.find({ type: 'Text', text: /^engine:/ }))?.text).toBe('engine:The loan has a variable amortization schedule.')
  await ui.unmount()

  // The reply that defines it: the block is hidden from the drawing.
  const answer = 'It means paying a loan off bit by bit.' + fence(AMORT)
  ui = await $.ui.mount(assistant(answer.slice(0, answer.length - 30)))
  expect((await ui.find({ type: 'Text', text: /^engine:/ }))?.text).toBe('engine:It means paying a loan off bit by bit.')
  await ui.unmount()
  await reply($, answer)

  // The earlier mention is now highlighted, with its card.
  ui = await $.ui.mount(assistant('The loan has a variable amortization schedule. Later it is fully amortized.'))
  expect(await ui.find({ type: 'Text', text: 'amortization' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'amortized' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /paying off a loan little by little/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Also matches: amortize, amortized/ })).toBeDefined()
  await ui.unmount()

  // Not inside code, and no stemming.
  ui = await $.ui.mount(assistant('An amortizationist wrote `amortized` here.'))
  expect(await ui.find({ type: 'Text', text: /^engine:/ })).toBeDefined()
  await ui.unmount()

  // The question itself.
  const asked = await $.ui.mount(user('What does amortization mean?'))
  expect(await asked.find({ type: 'Text', text: 'amortization' })).toBeDefined()
  await asked.unmount()
})

test('formula entries: name and rendered formula highlight, another formula does not', async ($, on) => {
  await boot($, on)
  await reply($, 'Here it is: $$A = P\\left(1 + \\frac{r}{n}\\right)^{nt}$$' + fence(COMPOUND))
  const ui = await $.ui.mount(assistant('Compound interest works like this:\n\n$$\nA = P\\left(1 + \\frac{r}{n}\\right)^{nt}\n$$\n\n$$\nS = P(1 + q/n)^{nt}\n$$'))
  expect(await ui.find({ type: 'Text', text: 'Compound interest' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'amount you end up with' })).toBeDefined()
  const drawn = JSON.stringify(await ui.drawn())
  // The matched formula is outlined once; the other stays plain Markdown.
  expect((drawn.match(/"borderStyle":"round"/g) ?? []).length >= 2).toBe(true)
  expect(drawn.includes('S = P(1 + q/n)^{nt}')).toBe(true)
  await ui.unmount()
})

test('scope, off switch, and other conversations', async ($, on) => {
  const saved = {
    'entries-v1': [
      { id: 'term:amortization', kind: 'term', term: 'amortization', summary: 's', forms: ['amortized'], conversationId: 'other', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', sourceMessageId: '' },
    ],
  }
  await boot($, on, 'conv-2', saved)
  const run = (args: string) => ($.command.run as unknown as (x: unknown) => Promise<unknown>)({ command: 'definitions', args })
  let ui = await $.ui.mount(assistant('A fully amortized loan.'))
  expect(await ui.find({ type: 'Text', text: 'amortized' })).toBeDefined()
  await ui.unmount()

  await run('scope this')
  ui = await $.ui.mount(assistant('A fully amortized loan.'))
  expect(await ui.find({ type: 'Text', text: /^engine/ })).toBeDefined()
  await ui.unmount()

  await run('scope all')
  await run('off')
  ui = await $.ui.mount(assistant('A fully amortized loan.'))
  expect(await ui.find({ type: 'Text', text: /^engine/ })).toBeDefined()
  await ui.unmount()

  await run('on')
  ui = await $.ui.mount(assistant('A fully amortized loan.'))
  expect(await ui.find({ type: 'Text', text: 'amortized' })).toBeDefined()
  await ui.unmount()
})

test('a malformed block saves nothing and still hides', async ($, on) => {
  await boot($, on)
  const bad = 'Answer.' + fence('{"term": "amortization", "summary": ')
  await reply($, bad)
  const ui = await $.ui.mount(assistant(bad))
  expect((await ui.find({ type: 'Text', text: /^engine:/ }))?.text).toBe('engine:Answer.')
  await ui.unmount()
  const ui2 = await $.ui.mount(assistant('amortization'))
  expect(await ui2.find({ type: 'Text', text: 'engine:amortization' })).toBeDefined()
  await ui2.unmount()
})

test('the capture instruction is added to the system prompt', async ($, on) => {
  await boot($, on)
  const out = await ($.prompt.compose as unknown as (x: unknown) => Promise<{ sections: { id: string; text: string }[] }>)({ model: 'm', promptModel: 'm', surfaces: [], tools: [], outputStyle: null, traits: [] })
  expect(out.sections.map(s => s.id)).toEqual(['intro', 'definitions:capture'])
  expect(out.sections[1]?.text.includes('definition-entry')).toBe(true)
})

const PANE = {
  plugin: 'definitions',
  component: 'Pane',
  requestId: 'definitions',
  props: { title: 'Definitions', isFocused: true, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('the manager lists, edits, deletes and changes settings', async ($, on) => {
  await boot($, on)
  await reply($, 'x' + fence(AMORT) + fence(COMPOUND))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: 'amortization' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Compound interest' })).toBeDefined()
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'scope' })
  expect(await ui.find({ type: 'Text', text: 'This conversation only' })).toBeDefined()
  await ui.press({ key: 'edit-term:amortization' })
  await ui.input({ key: 'summary-term:amortization', text: 'Paying a loan down slowly.' })
  expect(await ui.find({ type: 'Text', text: 'Paying a loan down slowly.' })).toBeUndefined()
  await ui.press({ key: 'edit-term:amortization' })
  expect(await ui.find({ type: 'Text', text: 'Paying a loan down slowly.' })).toBeDefined()
  await ui.press({ key: 'del-term:amortization' })
  expect(await ui.find({ type: 'Text', text: 'amortization' })).toBeUndefined()
  await ui.unmount()
})

test('cards open in the flow, never floating outside the message', async ($, on) => {
  await boot($, on)
  await reply($, 'x' + fence(AMORT))
  const ui = await $.ui.mount(assistant('A fully amortized loan.'))
  const drawn = JSON.stringify(await ui.drawn())
  expect(drawn.includes('"position":"absolute"')).toBe(false)
  expect(drawn.includes('"display":"none"')).toBe(true)
  await ui.unmount()
})
