import { PhysicalPosition } from '@tauri-apps/api/dpi'
import { sep } from '@tauri-apps/api/path'
import { onUnmounted, watch } from 'vue'

import { useModel } from './useModel'

import { useCatStore } from '@/stores/cat'
import { useModelStore } from '@/stores/model'
import { getCursorMonitor } from '@/utils/monitor'

type Timer = ReturnType<typeof setTimeout>

export function useAgentBusy() {
  const catStore = useCatStore()
  const modelStore = useModelStore()
  const { handleMouseChange, handleMouseMove, handlePress, handleRelease } = useModel()
  const releaseTimers = new Map<string, Timer>()
  let busyTimer: Timer | undefined

  const getSupportedKeys = (side: 'left' | 'right') => {
    return Object.entries(modelStore.supportKeys)
      .filter(([, path]) => {
        const dirName = path.split(sep()).at(-2)

        return dirName?.startsWith(side)
      })
      .map(([key]) => key)
  }

  const getRandomItem = <T>(items: T[]) => {
    if (!items.length) return

    return items[Math.floor(Math.random() * items.length)]
  }

  const releaseAllInputs = () => {
    clearTimeout(busyTimer)
    busyTimer = void 0

    for (const timer of releaseTimers.values()) {
      clearTimeout(timer)
    }

    releaseTimers.clear()

    for (const key of Object.keys(modelStore.pressedKeys)) {
      handleRelease(key)
    }

    handleMouseChange('Left', false)
    handleMouseChange('Right', false)
  }

  const scheduleRelease = (key: string, duration: number) => {
    clearTimeout(releaseTimers.get(key))

    const timer = setTimeout(() => {
      handleRelease(key)
      releaseTimers.delete(key)
    }, duration)

    releaseTimers.set(key, timer)
  }

  const simulateKeyPress = (side: 'left' | 'right') => {
    const key = getRandomItem(getSupportedKeys(side))

    if (!key) return

    handlePress(key)
    scheduleRelease(key, 90 + Math.random() * 260)
  }

  const simulateMouseClick = () => {
    const button = Math.random() > 0.7 ? 'Right' : 'Left'

    handleMouseChange(button, true)

    setTimeout(() => {
      handleMouseChange(button, false)
    }, 60 + Math.random() * 140)
  }

  const simulateMouseMove = async () => {
    const monitor = await getCursorMonitor()

    if (!monitor) return

    const x = monitor.position.x + monitor.size.width * (0.3 + Math.random() * 0.4)
    const y = monitor.position.y + monitor.size.height * (0.25 + Math.random() * 0.35)

    handleMouseMove(new PhysicalPosition(Math.round(x), Math.round(y)))
  }

  const scheduleNextBeat = (min = 90, max = 420) => {
    clearTimeout(busyTimer)

    if (!catStore.agent.busy) return

    const delay = min + Math.random() * (max - min)

    busyTimer = setTimeout(runBeat, delay)
  }

  const runBeat = async () => {
    if (!catStore.agent.busy) return

    await simulateMouseMove()

    const pattern = Math.random()
    const kind = catStore.agent.activityKind

    if (kind === 'waiting') {
      if (Math.random() > 0.85) {
        simulateMouseClick()
      }
      scheduleNextBeat(900, 1800)
      return
    }

    if (kind === 'error') {
      if (Math.random() > 0.6) {
        simulateMouseClick()
      }
      scheduleNextBeat(700, 1300)
      return
    }

    if (kind === 'thinking') {
      if (pattern < 0.25) simulateKeyPress('left')
      if (Math.random() > 0.88) simulateMouseClick()
      scheduleNextBeat(260, 760)
      return
    }

    if (kind === 'researching' || kind === 'searching') {
      if (pattern < 0.35) simulateKeyPress('left')
      else if (pattern < 0.55) simulateKeyPress('right')
      if (Math.random() > 0.75) simulateMouseClick()
      scheduleNextBeat(kind === 'searching' ? 140 : 220, kind === 'searching' ? 420 : 650)
      return
    }

    if (kind === 'testing') {
      simulateKeyPress('left')
      simulateKeyPress('right')
      if (Math.random() > 0.55) simulateMouseClick()
      scheduleNextBeat(120, 300)
      return
    }

    if (kind === 'editing') {
      simulateKeyPress('left')
      if (Math.random() > 0.4) simulateKeyPress('right')
      scheduleNextBeat(100, 260)
      return
    }

    if (pattern < 0.2) {
      simulateKeyPress('left')
    } else if (pattern < 0.4) {
      simulateKeyPress('right')
    } else if (pattern < 0.82) {
      simulateKeyPress('left')
      simulateKeyPress('right')
    }

    if (Math.random() > 0.66) simulateMouseClick()

    if (Math.random() > 0.88) {
      scheduleNextBeat(520, 1100)
      return
    }

    scheduleNextBeat(90, 320)
  }

  watch(() => catStore.agent.busy, (busy) => {
    releaseAllInputs()

    if (busy) {
      runBeat()
    }
  }, { immediate: true })

  onUnmounted(releaseAllInputs)
}
