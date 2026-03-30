import type { ActivityKind, AgentSource } from '@/composables/agents/types'

import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'

export interface CatStore {
  agent: {
    busy: boolean
    source: AgentSource
    lastEventType?: string
    activityKind: ActivityKind
    activityLabel: string
    currentTask: string
    bubbleMessage: string
    bubbleVisible: boolean
    recentMessages: Array<{
      id: string
      source: AgentSource
      text: string
      timestamp: number
    }>
  }
  model: {
    mirror: boolean
    single: boolean
    mouseMirror: boolean
    autoReleaseDelay: number
  }
  window: {
    visible: boolean
    passThrough: boolean
    alwaysOnTop: boolean
    scale: number
    opacity: number
    radius: number
    hideOnHover: boolean
    position: 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'
  }
}

export const useCatStore = defineStore('cat', () => {
  /* ------------ 废弃字段（后续删除） ------------ */

  /** @deprecated 请使用 `model.mirror` */
  const mirrorMode = ref(false)

  /** @deprecated 请使用 `model.single` */
  const singleMode = ref(false)

  /** @deprecated 请使用 `model.mouseMirror` */
  const mouseMirror = ref(false)

  /** @deprecated 请使用 `window.passThrough` */
  const penetrable = ref(false)

  /** @deprecated 请使用 `window.alwaysOnTop` */
  const alwaysOnTop = ref(true)

  /** @deprecated 请使用 `window.scale` */
  const scale = ref(100)

  /** @deprecated 请使用 `window.opacity` */
  const opacity = ref(100)

  /** @deprecated 用于标识数据是否已迁移，后续版本将删除 */
  const migrated = ref(false)

  const agent = reactive<CatStore['agent']>({
    busy: false,
    source: 'idle',
    lastEventType: void 0,
    activityKind: 'idle',
    activityLabel: '',
    currentTask: '',
    bubbleMessage: '',
    bubbleVisible: false,
    recentMessages: [],
  })

  const model = reactive<CatStore['model']>({
    mirror: false,
    single: false,
    mouseMirror: false,
    autoReleaseDelay: 3,
  })

  const window = reactive<CatStore['window']>({
    visible: true,
    passThrough: false,
    alwaysOnTop: false,
    scale: 100,
    opacity: 100,
    radius: 0,
    hideOnHover: false,
    position: 'bottomRight',
  })

  const init = () => {
    if (migrated.value) return

    model.mirror = mirrorMode.value
    model.single = singleMode.value
    model.mouseMirror = mouseMirror.value

    window.visible = true
    window.passThrough = penetrable.value
    window.alwaysOnTop = alwaysOnTop.value
    window.scale = scale.value
    window.opacity = opacity.value

    migrated.value = true
  }

  return {
    migrated,
    agent,
    model,
    window,
    init,
  }
})
