import type { EngineInterface, RenderElement, RenderInput, RenderNode } from 'claude-code'

import type { Entry, Settings } from '../types'
import { FormulaCard, PRESETS, accentOf } from './render'
import { changeEntries, changeSettings, getConversation, getEntries, getLog, getSettings, getView, setView } from './state'

export const PANE = 'definitions'

const day = (iso: string) => iso.slice(0, 10)

const nameOf = (e: Entry) => (e.kind === 'term' ? e.term : e.name)

/** The /definitions manager: settings, then every saved entry, newest first. */
export async function drawManager($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const T = $.ui.resolve(e)
  const { Box, Text, Button, Input } = T
  const [entries, settings, view, log, conv] = await Promise.all([
    getEntries($),
    getSettings($),
    getView($),
    getLog($),
    getConversation($),
  ])
  const accent = accentOf(settings.color)
  const set = (fn: (s: Settings) => Settings) => () => void changeSettings($, fn)
  const patchView = (patch: Partial<typeof view>) => () => void setView($, v => ({ ...v, ...patch }))

  const filter = view.filter.trim().toLowerCase()
  const shown = entries.filter(x => !filter || nameOf(x).toLowerCase().includes(filter))

  const toggle = (key: string, label: string, isOn: boolean, onPress: () => void) => (
    <Button key={key} plain onPress={onPress}>
      {label}: <Text color={isOn ? 'success' : 'inactive'}>{isOn ? 'On' : 'Off'}</Text>
    </Button>
  )

  const settingsRow = (
    <Box flexDirection="column">
      <Text weight="bold">Settings</Text>
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Button key="scope" plain onPress={set(s => ({ ...s, scope: s.scope === 'all' ? 'conversation' : 'all' }))}>
          Scope: <Text color={accent}>{settings.scope === 'all' ? 'All conversations' : 'This conversation only'}</Text>
        </Button>
        {toggle('enabled', 'Enabled', settings.enabled, set(s => ({ ...s, enabled: !s.enabled })))}
        {toggle('capture', 'Capture', settings.capture, set(s => ({ ...s, capture: !s.capture })))}
        {toggle('user', 'Highlight user messages', settings.highlightUser, set(s => ({ ...s, highlightUser: !s.highlightUser })))}
        <Button key="color" plain onPress={set(s => ({ ...s, color: (s.color + 1) % PRESETS.length }))}>
          Color: <Text color={accent}>{PRESETS[settings.color]?.name ?? PRESETS[0].name}</Text>
        </Button>
      </Box>
    </Box>
  )

  const row = (x: Entry): RenderNode => {
    const name = nameOf(x)
    const where = x.conversationId === conv ? 'this conversation' : `conversation ${x.conversationId.slice(0, 8)}`
    const isEditing = view.editing === x.id
    return (
      <Box key={`row-${x.id}`} flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            <Text weight="bold" color={accent}>
              {name}
            </Text>
            <Text dimColor>{`  ${x.kind === 'formula' ? 'formula · ' : ''}${where} · ${day(x.updatedAt)}`}</Text>
          </Text>
          <Box flexDirection="row" gap={1}>
            <Button key={`edit-${x.id}`} label={isEditing ? 'Done' : 'Edit'} onPress={patchView({ editing: isEditing ? null : x.id })} />
            <Button key={`del-${x.id}`} label="Delete" onPress={() => void changeEntries($, list => list.filter(y => y.id !== x.id))} />
          </Box>
        </Box>
        {x.kind === 'term' ? (
          isEditing ? (
            <Box flexDirection="column">
              <Input
                key={`summary-${x.id}`}
                label="Summary"
                value={x.summary}
                rows={4}
                submitLabel="Save"
                onSubmit={v => {
                  const summary = v.trim().replace(/\s*\n\s*/g, ' ')
                  if (summary) void changeEntries($, list => list.map(y => (y.id === x.id && y.kind === 'term' ? { ...y, summary, updatedAt: new Date().toISOString() } : y)))
                }}
              />
              <Input
                key={`forms-${x.id}`}
                label="Forms (comma-separated)"
                value={x.forms.join(', ')}
                submitLabel="Save"
                onSubmit={v => {
                  const forms = [...new Set(v.split(',').map(f => f.trim()).filter(f => f.length >= 2))].slice(0, 8)
                  void changeEntries($, list => list.map(y => (y.id === x.id && y.kind === 'term' ? { ...y, forms, updatedAt: new Date().toISOString() } : y)))
                }}
              />
            </Box>
          ) : (
            <Box flexDirection="column">
              <Text>{x.summary}</Text>
              {x.forms.length > 0 && <Text dimColor>Also matches: {x.forms.join(', ')}</Text>}
            </Box>
          )
        ) : isEditing ? (
          <Input
            key={`aliases-${x.id}`}
            label="Also called (comma-separated)"
            value={x.aliases.join(', ')}
            submitLabel="Save"
            onSubmit={v => {
              const aliases = [...new Set(v.split(',').map(f => f.trim()).filter(f => f.length >= 2))].slice(0, 5)
              void changeEntries($, list => list.map(y => (y.id === x.id && y.kind === 'formula' ? { ...y, aliases, updatedAt: new Date().toISOString() } : y)))
            }}
          />
        ) : (
          FormulaCard(T, x, accent, e.surface === 'terminal')
        )}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={1}>
      {settingsRow}
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Text weight="bold">
          Saved definitions <Text dimColor>({entries.length})</Text>
        </Text>
        <Box flexDirection="row" gap={1}>
          {view.isConfirmingClear ? (
            <Box flexDirection="row" gap={1}>
              <Text color="error">Delete all {entries.length}?</Text>
              <Button
                key="clear-yes"
                label="Delete all"
                onPress={() => {
                  void changeEntries($, () => [])
                  void setView($, v => ({ ...v, isConfirmingClear: false }))
                }}
              />
              <Button key="clear-no" label="Cancel" onPress={patchView({ isConfirmingClear: false })} />
            </Box>
          ) : (
            <Button key="clear" label="Clear all" onPress={patchView({ isConfirmingClear: true })} />
          )}
        </Box>
      </Box>
      {entries.length > 5 && (
        <Input key="filter" placeholder="Filter terms" value={view.filter} onInput={v => void setView($, s => ({ ...s, filter: v }))} onSubmit={() => {}} />
      )}
      {entries.length === 0 ? (
        <Text dimColor>No definitions yet. Ask Claude what a word means, or for a formula, and it will show up here.</Text>
      ) : (
        <Box flexDirection="column" gap={1}>
          {shown.map(row)}
        </Box>
      )}
      <Text dimColor size="footnote">
        Export or import with /definitions export [file] and /definitions import file.
      </Text>
      {log.length > 0 && (
        <Text dimColor size="footnote">
          Skipped {log.length} malformed {log.length === 1 ? 'entry' : 'entries'}; last: {log[0]?.reason}
        </Text>
      )}
    </Box>
  )
}
