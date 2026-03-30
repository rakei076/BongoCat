import type { AgentAdapter } from './agents/types'

import { useClaudeMonitor } from './useClaudeMonitor'
import { useCodexMonitor } from './useCodexMonitor'

export function useAgentMonitors() {
  const adapters: AgentAdapter[] = [
    {
      source: 'codex',
      start: useCodexMonitor,
      stop: () => {},
    },
    {
      source: 'claude',
      start: useClaudeMonitor,
      stop: () => {},
    },
  ]

  for (const adapter of adapters) {
    adapter.start()
  }

  return {
    adapters,
  }
}
