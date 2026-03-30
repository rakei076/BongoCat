import type { ActivityKind } from './agents/types'

import { readDir, readTextFile, stat } from '@tauri-apps/plugin-fs'
import { onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAgentRuntime } from './useAgentRuntime'

const CLAUDE_PROJECTS_ROOT = '/Users/rakel/.claude/projects'
const POLL_INTERVAL = 500
const ACTIVE_IDLE_TIMEOUT = 8000
const SESSION_SAMPLE_LINES = 40

interface SessionCursor {
  lineCount: number
  size: number
}

interface ClaudeContentItem {
  type?: string
  name?: string
  input?: Record<string, unknown>
  text?: string
  thinking?: string
}

interface ClaudeEvent {
  type?: string
  timestamp?: string
  cwd?: string
  entrypoint?: string
  message?: {
    role?: string
    stop_reason?: string
    cwd?: string
    content?: ClaudeContentItem[] | string
  }
}

interface SessionCandidate {
  path: string
  mtime: number
  score: number
}

export function useClaudeMonitor() {
  const { t } = useI18n()
  const { markActive, markIdle, markComplete, markNeedsAttention, markError } = useAgentRuntime()
  let pollTimer: ReturnType<typeof setInterval> | undefined
  let sessionPath = ''
  let cursor: SessionCursor = { lineCount: 0, size: 0 }
  let lastActivityAt = 0
  let isBootstrapped = false
  let lastTaskText = ''

  const maybeSetIdle = () => {
    if (Date.now() - lastActivityAt > ACTIVE_IDLE_TIMEOUT) {
      markIdle('claude')
    }
  }

  const classifyToolName = (name = '', input?: Record<string, unknown>) => {
    const lowerName = name.toLowerCase()
    const raw = JSON.stringify(input ?? {}).toLowerCase()

    if (/request_user_input|approval|confirm/.test(lowerName) || /confirm|approval/.test(raw)) {
      return { kind: 'waiting' as const, task: '等待你的确认' }
    }

    if (/read|grep|search|fetch|web|browser|curl|docs|open|find|glob|ls|cronlist|mcp__.*search/.test(lowerName) || /query|search|url|read|file|timeline|web/.test(raw)) {
      return { kind: /search|grep|find|glob/.test(lowerName) ? 'searching' as const : 'researching' as const, task: name }
    }

    if (/test|pytest|jest|vitest/.test(lowerName) || /pytest|jest|vitest|npm test|pnpm test|cargo test/.test(raw)) {
      return { kind: 'testing' as const, task: name }
    }

    if (/edit|write|patch|replace|multiedit/.test(lowerName)) {
      return { kind: 'editing' as const, task: name }
    }

    if (/bash|exec|command|notebook|create/.test(lowerName) || /apply_patch|pnpm|npm|yarn|cargo|git|bun|node|python|uv|tsc|vite|eslint/.test(raw)) {
      return { kind: 'coding' as const, task: name }
    }

    return { kind: 'thinking' as const, task: name }
  }

  const parseAssistantContent = (content: ClaudeContentItem[] | string | undefined, replay: boolean) => {
    if (!Array.isArray(content)) return

    let sawThinking = false
    let sawTool = false
    let sawText = false
    let currentKind: ActivityKind = 'thinking'
    let currentTask = ''

    for (const item of content) {
      switch (item.type) {
        case 'thinking':
          sawThinking = true
          currentKind = 'thinking'
          currentTask = item.thinking?.slice(0, 80) ?? currentTask
          break
        case 'tool_use':
          sawTool = true
          {
            const classified = classifyToolName(item.name, item.input)
            currentKind = classified.kind
            currentTask = classified.task || currentTask
          }
          break
        case 'text':
          sawText = true
          if (typeof item.text === 'string' && /error|failed|exception/i.test(item.text)) {
            markError('claude', t('pages.main.bubble.claudeError'), item.text)
            return
          }
          break
        default:
          break
      }
    }

    if (sawTool || sawThinking) {
      lastActivityAt = Date.now()
      lastTaskText = currentTask || lastTaskText

      if (currentKind === 'waiting') {
        markNeedsAttention('claude', t('pages.main.bubble.claudeAttention'), lastTaskText)
        return
      }

      markActive('claude', sawTool ? 'tool_use' : 'thinking', currentKind, lastTaskText)
      return
    }

    if (sawText && !replay) {
      markComplete('claude', t('pages.main.bubble.claudeComplete'))
      return
    }

    if (sawText && replay) {
      markIdle('claude', 'task_complete')
    }
  }

  const handleEvent = (event: ClaudeEvent, replay = false) => {
    switch (event.type) {
      case 'user':
        lastActivityAt = Date.now()
        lastTaskText = typeof event.message?.content === 'string' ? event.message.content.slice(0, 80) : lastTaskText
        markActive('claude', 'user_message', 'thinking', lastTaskText)
        break
      case 'assistant':
        parseAssistantContent(event.message?.content, replay)
        break
      case 'progress':
        lastActivityAt = Date.now()
        markActive('claude', 'progress', 'thinking', lastTaskText)
        break
      default:
        break
    }
  }

  const parseLines = (lines: string[], replay = false) => {
    for (const line of lines) {
      const trimmed = line.trim()

      if (!trimmed) continue

      try {
        handleEvent(JSON.parse(trimmed) as ClaudeEvent, replay)
      } catch {
        continue
      }
    }
  }

  const getSessionScore = async (path: string, dirName: string) => {
    let score = 0

    if (dirName.includes('claudecodeworkspace')) score += 120
    if (dirName === '-Users-rakel') score += 60
    if (dirName.includes('claude-vscode')) score += 40

    if (dirName.includes('claude-mem-observer-sessions')) score -= 240
    if (dirName.includes('observer')) score -= 180
    if (dirName.includes('claude-mem')) score -= 160
    if (dirName.includes('marketplaces')) score -= 80
    if (dirName.includes('plugins')) score -= 80

    const content = await readTextFile(path).catch(() => '')
    const lines = content.split(/\r?\n/).slice(0, SESSION_SAMPLE_LINES)

    for (const line of lines) {
      try {
        const event = JSON.parse(line) as ClaudeEvent
        const cwd = event.cwd ?? event.message?.cwd ?? ''
        const entrypoint = event.entrypoint ?? ''

        if (entrypoint === 'claude-vscode') score += 100
        if (entrypoint === 'cli') score += 40
        if (entrypoint === 'sdk-cli') score -= 20

        if (cwd.includes('/claudecodeworkspace')) score += 100
        if (cwd.includes('/.claude-mem/observer-sessions')) score -= 200
        if (cwd.includes('/.claude/plugins/')) score -= 100

        if (event.type === 'progress') score += 8
        if (event.type === 'assistant') score += 12
        if (event.type === 'user') score += 12
      } catch {
        continue
      }
    }

    return score
  }

  const findLatestSessionFile = async () => {
    const roots = await readDir(CLAUDE_PROJECTS_ROOT).catch(() => [])
    let best: SessionCandidate | undefined

    for (const rootEntry of roots) {
      if (!rootEntry.isDirectory) continue

      const entries = await readDir(`${CLAUDE_PROJECTS_ROOT}/${rootEntry.name}`).catch(() => [])

      for (const entry of entries) {
        if (!entry.isFile || !entry.name.endsWith('.jsonl')) continue

        const path = `${CLAUDE_PROJECTS_ROOT}/${rootEntry.name}/${entry.name}`
        const info = await stat(path).catch(() => null)
        const mtime = info?.mtime?.getTime() ?? 0
        const score = await getSessionScore(path, rootEntry.name)

        if (
          !best
          || score > best.score
          || (score === best.score && mtime > best.mtime)
        ) {
          best = { path, mtime, score }
        }
      }
    }

    return best?.path
  }

  const bootstrapCurrentSession = async (path: string) => {
    const info = await stat(path).catch(() => null)

    if (!info?.isFile) return

    const content = await readTextFile(path).catch(() => '')
    const lines = content.split(/\r?\n/)

    parseLines(lines, true)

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
