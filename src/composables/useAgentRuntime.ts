import type { ActivityKind, AgentSource } from './agents/types'

import { onUnmounted } from 'vue'

import { i18n } from '@/locales'
import { useCatStore } from '@/stores/cat'

interface SourceState {
  busy: boolean
  lastActivityAt: number
  activityKind: ActivityKind
  currentTask: string
  lastEventType?: string
}

const sourceStates = new Map<AgentSource, SourceState>()
let bubbleTimer: ReturnType<typeof setTimeout> | undefined

function ensureSourceState(source: AgentSource) {
  const existing = sourceStates.get(source)

  if (existing) return existing

  const next: SourceState = {
    busy: false,
    lastActivityAt: 0,
    activityKind: 'idle',
    currentTask: '',
    lastEventType: void 0,
  }

  sourceStates.set(source, next)

  return next
}

function getActivityLabel(source: AgentSource, kind: ActivityKind) {
  if (kind === 'idle' || source === 'idle') return ''

  const scopedKey = `pages.main.status.${source}.${kind}`
  const fallbackKey = `pages.main.status.${kind}`
  const scoped = i18n.global.t(scopedKey)

  if (scoped !== scopedKey) return scoped

  const fallback = i18n.global.t(fallbackKey)

  return fallback === fallbackKey ? '' : fallback
}

export function useAgentRuntime() {
  const catStore = useCatStore()

  const syncStore = () => {
    const active = [...sourceStates.entries()]
      .filter(([, state]) => state.busy)
      .sort((a, b) => b[1].lastActivityAt - a[1].lastActivityAt)[0]

    if (!active) {
      catStore.agent.busy = false
      catStore.agent.source = 'idle'
      catStore.agent.activityKind = 'idle'
      catStore.agent.activityLabel = ''
      catStore.agent.currentTask = ''
      catStore.agent.lastEventType = 'idle'
      return
    }

    const [source, state] = active

    catStore.agent.busy = true
    catStore.agent.source = source
    catStore.agent.activityKind = state.activityKind
    catStore.agent.activityLabel = getActivityLabel(source, state.activityKind)
    catStore.agent.currentTask = state.currentTask
    catStore.agent.lastEventType = state.lastEventType
  }

  const pushMessage = (source: AgentSource, text: string) => {
    catStore.agent.recentMessages.unshift({
      id: `${source}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      source,
      text,
      timestamp: Date.now(),
    })

    catStore.agent.recentMessages = catStore.agent.recentMessages.slice(0, 3)
  }

  const markActive = (source: AgentSource, eventType: string, activityKind: ActivityKind, currentTask = '') => {
    const state = ensureSourceState(source)

    state.busy = true
    state.lastActivityAt = Date.now()
    state.activityKind = activityKind
    state.currentTask = currentTask
    state.lastEventType = eventType

    syncStore()
  }

  const markIdle = (source: AgentSource, eventType = 'idle') => {
    const state = ensureSourceState(source)

    state.busy = false
    state.activityKind = 'idle'
    state.currentTask = ''
    state.lastEventType = eventType

    syncStore()
  }

  const showBubble = (message: string, duration = 10000) => {
    clearTimeout(bubbleTimer)

    catStore.agent.bubbleMessage = message
    catStore.agent.bubbleVisible = true

    bubbleTimer = setTimeout(() => {
      catStore.agent.bubbleVisible = false
    }, duration)
  }

  const markComplete = (source: AgentSource, message: string) => {
    markIdle(source, 'task_complete')
    pushMessage(source, message)
    showBubble(message)
  }

  const markNeedsAttention = (source: AgentSource, message: string, currentTask = '') => {
    markActive(source, 'needs_attention', 'waiting', currentTask)
    pushMessage(source, message)
    showBubble(message)
  }

  const markError = (source: AgentSource, message: string, currentTask = '') => {
    markActive(source, 'task_error', 'error', currentTask)
    pushMessage(source, message)
    showBubble(message)
  }

  onUnmounted(() => {
    clearTimeout(bubbleTimer)
  })

  return {
    markActive,
    markIdle,
    markComplete,
    markNeedsAttention,
    markError,
    showBubble,
  }
}
