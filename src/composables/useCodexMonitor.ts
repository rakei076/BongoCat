import { readDir, readTextFile, stat } from '@tauri-apps/plugin-fs'
import { onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAgentRuntime } from './useAgentRuntime'

const CODEX_SESSIONS_ROOT = '/Users/rakel/.codex/sessions'
const RECENT_DAY_WINDOW = 7
const POLL_INTERVAL = 1200
const ACTIVE_IDLE_TIMEOUT = 8000
const PENDING_TOOL_TIMEOUT = 30000

interface CodexEvent {
  timestamp?: string
  payload?: {
    type?: string
    message?: string
    name?: string
    phase?: string
    last_agent_message?: string
    arguments?: string
    output?: string
  }
}

interface SessionCursor {
  lineCount: number
  size: number
}

export function useCodexMonitor() {
  const { t } = useI18n()
  const { markActive, markIdle, markComplete: markSourceComplete, markNeedsAttention, markError } = useAgentRuntime()
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let sessionPath = ''
  let cursor: SessionCursor = { lineCount: 0, size: 0 }
  let lastActivityAt = 0
  let lastPendingToolAt = 0
  let pendingToolCalls = 0
  let isBootstrapped = false

  let lastTaskText = ''

  const handleComplete = () => {
    pendingToolCalls = 0
    lastPendingToolAt = 0
    markSourceComplete('codex', t('pages.main.bubble.codexComplete'))
  }

  const maybeSetIdle = () => {
    const now = Date.now()

    if (pendingToolCalls > 0) {
      if (now - lastPendingToolAt > PENDING_TOOL_TIMEOUT) {
        pendingToolCalls = 0
        markNeedsAttention('codex', t('pages.main.bubble.codexAttention'), lastTaskText)
      } else {
        return
      }
    }

    if (now - lastActivityAt > ACTIVE_IDLE_TIMEOUT) {
      markIdle('codex')
    }
  }

  const parseExecCommand = (argumentsText = '') => {
    try {
      const parsed = JSON.parse(argumentsText) as { cmd?: string }
      const cmd = parsed.cmd?.trim() ?? ''
      const lower = cmd.toLowerCase()

      if (!cmd) return { kind: 'thinking' as const, task: '' }

      if (/\brg\b|\bgrep\b|\bfind\b|\bglob\b|\bsearch\b/.test(lower)) {
        return { kind: 'searching' as const, task: cmd }
      }

      if (/\bpytest\b|\bjest\b|\bvitest\b|\bnpm test\b|\bpnpm test\b|\bgo test\b|\bcargo test\b/.test(lower)) {
        return { kind: 'testing' as const, task: cmd }
      }

      if (/\bcat\b|\bsed\b|\bhead\b|\btail\b|\bless\b|\bopen\b|\bcurl\b|\bwget\b|\bdocs?\b|\bmanual\b|\bgithub\b|\bapi\b/.test(lower)) {
        return { kind: 'researching' as const, task: cmd }
      }

      if (/apply_patch|write_stdin/.test(lower)) {
        return { kind: 'editing' as const, task: cmd }
      }

      if (/\bpnpm\b|\bnpm\b|\byarn\b|\bcargo\b|\btsc\b|\bvite\b|\beslint\b|\bprettier\b|\bgit\b|\bmake\b|\bcmake\b|\bnode\b|\bpython3?\b|\buv\b|\bbun\b|\bgradle\b|\bmvn\b/.test(lower)) {
        return { kind: 'coding' as const, task: cmd }
      }
    } catch {
      return { kind: 'thinking' as const, task: '' }
    }

    return { kind: 'thinking' as const, task: '' }
  }

  const classifyFunctionCall = (payload?: CodexEvent['payload']) => {
    const name = payload?.name

    if (name === 'exec_command') {
      return parseExecCommand(payload?.arguments)
    }

    if (name === 'write_stdin' || name === 'apply_patch') {
      return {
        kind: name === 'apply_patch' ? 'editing' as const : 'coding' as const,
        task: name,
      }
    }

    if (name === 'view_image') {
      return { kind: 'researching' as const, task: '查看图片' }
    }

    if (name === 'update_plan' || name === 'request_user_input') {
      return { kind: 'waiting' as const, task: '等待你的确认' }
    }

    return { kind: 'thinking' as const, task: name ?? '' }
  }

  const extractMessageText = (payload?: CodexEvent['payload']) => {
    return payload?.last_agent_message?.trim()
      || payload?.message?.trim()
      || ''
  }

  const handleEvent = (event: CodexEvent, { replay = false } = {}) => {
    const payload = event.payload
    const eventType = payload?.type

    switch (eventType) {
      case 'task_started':
      case 'user_message':
      case 'reasoning':
        lastActivityAt = Date.now()
        lastTaskText = extractMessageText(payload) || lastTaskText
        markActive('codex', eventType, 'thinking', lastTaskText)
        return
      case 'agent_message':
        lastActivityAt = Date.now()
        {
          const text = extractMessageText(payload)

          if (/error|failed|exception/i.test(text)) {
            markError('codex', t('pages.main.bubble.codexError'), text)
            return
          }

          lastTaskText = text || lastTaskText
          markActive('codex', eventType, 'thinking', lastTaskText)
        }
        return
      case 'function_call':
        pendingToolCalls += 1
        lastPendingToolAt = Date.now()
        lastActivityAt = Date.now()
        {
          const { kind, task } = classifyFunctionCall(payload)
          lastTaskText = task || lastTaskText
          markActive('codex', eventType, kind, lastTaskText)
        }
        return
      case 'function_call_output':
        pendingToolCalls = Math.max(0, pendingToolCalls - 1)
        if (pendingToolCalls === 0) {
          lastPendingToolAt = 0
        } else {
          lastPendingToolAt = Date.now()
        }
        lastActivityAt = Date.now()
        {
          const outputText = `${payload?.output ?? ''} ${payload?.message ?? ''}`.trim()

          if (/error|failed|exception|traceback/i.test(outputText)) {
            markError('codex', t('pages.main.bubble.codexError'), lastTaskText || outputText)
            return
          }

          markActive('codex', eventType, pendingToolCalls > 0 ? 'coding' : 'thinking', lastTaskText)
        }
        return
      case 'task_complete':
        if (!replay) {
          handleComplete()
        } else {
          pendingToolCalls = 0
          lastPendingToolAt = 0
          markIdle('codex', 'task_complete')
        }
        break
      default:
        break
    }
  }

  const parseLines = (lines: string[], { replay = false } = {}) => {
    for (const line of lines) {
      const trimmed = line.trim()

      if (!trimmed) continue

      try {
        const event = JSON.parse(trimmed) as CodexEvent

        handleEvent(event, { replay })
      } catch {
        continue
      }
    }
  }

  const getRecentDayPaths = () => {
    const paths: string[] = []

    for (let index = 0; index < RECENT_DAY_WINDOW; index += 1) {
      const date = new Date()
      date.setDate(date.getDate() - index)

      const year = String(date.getFullYear())
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')

      paths.push(`${CODEX_SESSIONS_ROOT}/${year}/${month}/${day}`)
    }

    return paths
  }

  const findLatestSessionFile = async () => {
    let latest: { path: string, mtime: number } | undefined

    for (const dirPath of getRecentDayPaths()) {
      const entries = await readDir(dirPath).catch(() => [])

      for (const entry of entries) {
        if (!entry.isFile || !entry.name.endsWith('.jsonl')) continue

        const path = `${dirPath}/${entry.name}`
        const info = await stat(path).catch(() => null)
        const mtime = info?.mtime?.getTime() ?? 0

        if (!latest || mtime > latest.mtime) {
          latest = { path, mtime }
        }
      }
    }

    return latest?.path
  }

  const bootstrapCurrentSession = async (path: string) => {
    const info = await stat(path).catch(() => null)

    if (!info?.isFile) return

    const content = await readTextFile(path).catch(() => '')
    const lines = content.split(/\r?\n/)

    parseLines(lines, { replay: true })

    sessionPath = path
    cursor = {
      lineCount: lines.length,
      size: info.size,
    }

    isBootstrapped = true
    maybeSetIdle()
  }

  const syncLatestSession = async () => {
    const latestPath = await findLatestSessionFile()

    if (!latestPath) {
      maybeSetIdle()
      return
    }

    if (latestPath !== sessionPath || !isBootstrapped) {
      await bootstrapCurrentSession(latestPath)
      return
    }

    const info = await stat(latestPath).catch(() => null)

    if (!info?.isFile) return

    if (info.size !== cursor.size) {
      const content = await readTextFile(latestPath).catch(() => '')
      const lines = content.split(/\r?\n/)
      const nextLines = cursor.lineCount > lines.length ? lines : lines.slice(cursor.lineCount)

      parseLines(nextLines)

      cursor = {
        lineCount: lines.length,
        size: info.size,
      }
    }

    maybeSetIdle()
  }

  onMounted(async () => {
    await syncLatestSession()

    pollTimer = setInterval(() => {
      void syncLatestSession()
    }, POLL_INTERVAL)
  })

  onUnmounted(() => {
    clearInterval(pollTimer)
  })
}
