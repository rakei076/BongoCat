export type AgentSource = 'idle' | 'codex' | 'claude' | (string & {})

export type ActivityKind =
  | 'idle'
  | 'thinking'
  | 'coding'
  | 'researching'
  | 'searching'
  | 'editing'
  | 'testing'
  | 'waiting'
  | 'error'

export interface AgentAdapter {
  source: AgentSource
  start: () => Promise<void> | void
  stop: () => void
}
