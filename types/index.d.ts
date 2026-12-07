export type EntryMeta = {
  /** `term:<term>` or `formula:<name>`, lowercase. */
  id: string
  conversationId: string
  createdAt: string
  updatedAt: string
  sourceMessageId: string
}

export type TermEntry = EntryMeta & {
  kind: 'term'
  /** Lowercase, as matched. */
  term: string
  summary: string
  forms: string[]
}

export type FormulaVariable = {
  symbol: string
  meaning: string
  units?: string
  constant?: boolean
}

export type FormulaEntry = EntryMeta & {
  kind: 'formula'
  name: string
  aliases: string[]
  latex: string
  variants: string[]
  variables: FormulaVariable[]
}

export type Entry = TermEntry | FormulaEntry

export type Scope = 'all' | 'conversation'

export type Settings = {
  scope: Scope
  enabled: boolean
  capture: boolean
  highlightUser: boolean
  /** Index into the color presets. */
  color: number
}

export type CaptureLog = { at: string; reason: string; sample: string }

export type ManagerView = {
  /** Entry id being edited, or null. */
  editing: string | null
  /** Text filter over the list. */
  filter: string
  /** Asks before clearing everything. */
  isConfirmingClear: boolean
}

declare module 'claude-code' {
  interface PluginState {
    definitions: {
      entries: Shaped<Entry[]>
      prefs: Shaped<Settings>
      log: CaptureLog[]
      view: ManagerView
      conversationId: string
    }
  }
}
