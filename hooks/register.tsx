import type { EngineInterface, Register } from 'claude-code'

import type { Entry } from '../types'
import { type Draft, findBlocks, importEntries, mergeDrafts, parseBlock, stripBlocks } from './entries'
import { INSTRUCTION } from './instruction'
import { PANE, drawManager } from './manager'
import { type Ctx, PRESETS, accentOf, renderMarkdown, renderPlain, scopeBaseFor } from './render'
import {
  changeEntries,
  changeSettings,
  currentMatcher,
  getConversation,
  getEntries,
  getSettings,
  hydrate,
  logQuietly,
  setConversation,
} from './state'

const SECTION_ID = 'definitions:capture'

/** Text blocks of a stored message, joined. */
const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map(b => (b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? String((b as { text?: unknown }).text ?? '') : ''))
          .join('\n')
      : ''

const HELP = `/definitions opens the manager. Also:
  /definitions list             saved terms, newest first
  /definitions scope all|this   which entries highlight here
  /definitions on|off           show or hide all highlights
  /definitions capture on|off   save new definitions or not
  /definitions user on|off      highlight your own messages or not
  /definitions color ${PRESETS.map(p => p.name.toLowerCase()).join('|')}
  /definitions delete <term>    remove one entry
  /definitions clear            remove every entry
  /definitions export [file]    write all entries as JSON (default definitions-export.json)
  /definitions import <file>    read entries from a JSON export`

type Site = { surface: string; requestId: string; viewport?: { columns: number } | undefined; props: { onScreen?: { first: number } | null } }

/** What a highlighting drawing needs, or undefined when there is nothing to do. */
async function ctxFor($: EngineInterface, e: Site) {
  const settings = await getSettings($)
  if (!settings.enabled) return undefined
  const m = await currentMatcher($, settings)
  if (m.isEmpty) return undefined
  const ctx: Ctx = {
    T: $.ui.resolve(e as never),
    m,
    accent: accentOf(settings.color),
    isTerminal: e.surface === 'terminal',
    cols: Math.max(20, (e.viewport?.columns ?? 80) - 4),
    scopeBase: scopeBaseFor(e.requestId),
    n: 0,
  }
  return { ctx, settings }
}


export const register: Register = on => {
  // The prompt that asked, for each entry's sourceMessageId.
  let lastPromptId = ''

  on('session.start', async ($, e, next) => {
    await hydrate($)
    const id = await $.session.id()
    await setConversation($, id)
    await $.command.register({
      name: 'definitions',
      description: 'Manage saved definitions: list, edit, delete, settings, export/import',
      argumentHint: '[list|scope all|this|on|off|capture on|off|user on|off|color <name>|delete <term>|clear|export [file]|import <file>]',
    })
    return next(e)
  })

  // The capture instruction, on every turn of every thread while Capture is on.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const settings = await getSettings($)
    if (!settings.capture) return composed
    return { sections: [...composed.sections.filter(s => s.id !== SECTION_ID), { id: SECTION_ID, text: INSTRUCTION, scope: 'session' as const }] }
  })

  // Save the hidden blocks of each finished reply, and note the prompt that asked.
  on('session.append', async ($, e, next) => {
    const stored = await next(e)
    if (e.agentId) return stored
    try {
      if (e.door === 'prompt' && e.message.role === 'user') lastPromptId = e.uuid
      if (e.door !== 'response' || e.message.role !== 'assistant') return stored
      const text = textOf(e.message.content)
      if (!text.includes('definition-entry')) return stored
      const settings = await getSettings($)
      if (!settings.capture) return stored
      const drafts: Draft[] = []
      for (const raw of findBlocks(text)) {
        try {
          drafts.push(...parseBlock(raw))
        } catch (err) {
          await logQuietly($, err instanceof Error ? err.message : 'unreadable', raw.json)
        }
      }
      if (drafts.length) {
        const origin = {
          conversationId: (await getConversation($)) || (await $.session.id()),
          sourceMessageId: lastPromptId,
          now: new Date(await $.clock.now()).toISOString(),
        }
        await changeEntries($, list => mergeDrafts(list, drafts, origin))
      }
    } catch (err) {
      await logQuietly($, err instanceof Error ? err.message : 'capture failed', '')
    }
    return stored
  })
    // A capture that fails never holds up the row: it is stored as made.
    .catch(($, e, next) => next(e))

  // Claude's replies: hide the entry blocks (mid-stream too) and highlight.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const text = stripBlocks(e.props.text)
    const passed = text === e.props.text ? e : { ...e, props: { ...e.props, text } }
    if (e.props.isSummary) return next(passed)
    // Subscribe to the entries so a new definition redraws earlier messages.
    await getEntries($)
    const got = await ctxFor($, e)
    if (!got) return next(passed)
    const tree = renderMarkdown(text, got.ctx)
    if (!tree) return next(passed)
    if (got.ctx.isTerminal && e.props.isFirstOfReply) {
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="row">
          <Text>⏺ </Text>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            {tree}
          </Box>
        </Box>
      )
    }
    return tree
  }).catch(($, e, next) => next({ ...e, props: { ...e.props, text: stripBlocks(e.props.text) } }))

  // The person's own messages, including the question that asked.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (e.props.from || e.props.task) return next(e)
    await getEntries($)
    const got = await ctxFor($, e)
    if (!got || !got.settings.highlightUser) return next(e)
    const tree = renderPlain(e.props.text, got.ctx)
    if (!tree) return next(e)
    if (!got.ctx.isTerminal) return tree
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row">
        <Text dimColor>{'> '}</Text>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {tree}
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => drawManager($, e))

  on('command.run', { command: 'definitions' }, async ($, e) => {
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    const arg = rest.join(' ').trim()
    const onOff = (v: string) => (v === 'on' ? true : v === 'off' ? false : undefined)
    switch (verb.toLowerCase()) {
      case '': {
        await $.ui.open({ id: PANE, title: 'Definitions' })
        return { text: 'Opened the definitions manager.' }
      }
      case 'help':
        return { text: HELP }
      case 'list': {
        const list = await getEntries($)
        const conv = await getConversation($)
        if (!list.length) return { text: 'No saved definitions yet.' }
        return {
          text: list
            .map(x => `${x.kind === 'term' ? x.term : `${x.name} (formula)`} · ${x.conversationId === conv ? 'this conversation' : x.conversationId.slice(0, 8)} · ${x.updatedAt.slice(0, 10)}`)
            .join('\n'),
        }
      }
      case 'scope': {
        const scope = arg === 'all' ? 'all' : arg === 'this' || arg === 'conversation' ? 'conversation' : undefined
        if (!scope) return { text: 'Use /definitions scope all or /definitions scope this.' }
        await changeSettings($, s => ({ ...s, scope }))
        return { text: scope === 'all' ? 'Highlighting definitions from all conversations.' : 'Highlighting only definitions made in this conversation.' }
      }
      case 'on':
      case 'off':
        await changeSettings($, s => ({ ...s, enabled: verb === 'on' }))
        return { text: verb === 'on' ? 'Highlights on.' : 'Highlights off. Saved definitions are kept.' }
      case 'capture':
      case 'user': {
        const v = onOff(arg)
        if (v === undefined) return { text: `Use /definitions ${verb} on or off.` }
        await changeSettings($, s => (verb === 'capture' ? { ...s, capture: v } : { ...s, highlightUser: v }))
        return { text: `${verb === 'capture' ? 'Capture' : 'Highlighting your messages'} ${v ? 'on' : 'off'}.${verb === 'capture' ? ' Takes effect in new conversations.' : ''}` }
      }
      case 'color': {
        const i = PRESETS.findIndex(p => p.name.toLowerCase() === arg.toLowerCase())
        if (i < 0) return { text: `Colors: ${PRESETS.map(p => p.name.toLowerCase()).join(', ')}.` }
        await changeSettings($, s => ({ ...s, color: i }))
        return { text: `Highlight color: ${PRESETS[i]?.name}.` }
      }
      case 'delete': {
        const key = arg.toLowerCase()
        let removed = 0
        await changeEntries($, list =>
          list.filter(x => {
            const hit = (x.kind === 'term' ? x.term : x.name.toLowerCase()) === key
            if (hit) removed++
            return !hit
          }),
        )
        return { text: removed ? `Deleted "${arg}".` : `No saved definition named "${arg}".` }
      }
      case 'clear': {
        const n = (await getEntries($)).length
        if (arg !== 'yes') return { text: `This deletes all ${n} saved definitions. Run /definitions clear yes to confirm.` }
        await changeEntries($, () => [])
        return { text: `Deleted ${n} definitions.` }
      }
      case 'export': {
        const path = arg || 'definitions-export.json'
        const list = await getEntries($)
        await $.fs.write(path, JSON.stringify({ version: 1, entries: list }, null, 2) + '\n')
        return { text: `Exported ${list.length} definitions to ${path}.` }
      }
      case 'import': {
        if (!arg) return { text: 'Use /definitions import <file>.' }
        let data: unknown
        try {
          data = JSON.parse(await $.fs.read(arg))
        } catch {
          return { text: `Couldn't read JSON from ${arg}.` }
        }
        const origin = {
          conversationId: await getConversation($),
          sourceMessageId: '',
          now: new Date(await $.clock.now()).toISOString(),
        }
        const { entries, skipped } = importEntries(data, origin)
        await changeEntries($, list => {
          const byId = new Map<string, Entry>(list.map(x => [x.id, x]))
          for (const x of entries) {
            const old = byId.get(x.id)
            if (!old || old.updatedAt <= x.updatedAt) byId.set(x.id, x)
          }
          return [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        })
        return { text: `Imported ${entries.length} definitions${skipped ? `, skipped ${skipped} that didn't parse` : ''}.` }
      }
      default:
        return { text: HELP }
    }
  })
}
