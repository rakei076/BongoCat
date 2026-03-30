<script setup lang="ts">
import { convertFileSrc } from '@tauri-apps/api/core'
import { PhysicalSize } from '@tauri-apps/api/dpi'
import { Menu } from '@tauri-apps/api/menu'
import { sep } from '@tauri-apps/api/path'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { exists, readDir } from '@tauri-apps/plugin-fs'
import { useDebounceFn, useEventListener, useIntervalFn } from '@vueuse/core'
import { round } from 'es-toolkit'
import { nth } from 'es-toolkit/compat'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import { useAgentBusy } from '@/composables/useAgentBusy'
import { useAgentMonitors } from '@/composables/useAgentMonitors'
import { useDevice } from '@/composables/useDevice'
import { useGamepad } from '@/composables/useGamepad'
import { useModel } from '@/composables/useModel'
import { useSharedMenu } from '@/composables/useSharedMenu'
import { useWindowPosition } from '@/composables/useWindowPosition'
import { hideWindow, setAlwaysOnTop, setTaskbarVisibility, showWindow } from '@/plugins/window'
import { useCatStore } from '@/stores/cat'
import { useGeneralStore } from '@/stores/general.ts'
import { useModelStore } from '@/stores/model'
import { isImage } from '@/utils/is'
import { join } from '@/utils/path'
import { clearObject } from '@/utils/shared'

const { startListening } = useDevice()
useAgentBusy()
useAgentMonitors()
const appWindow = getCurrentWebviewWindow()
const { modelSize, handleLoad, handleDestroy, handleResize, handleKeyChange } = useModel()
const catStore = useCatStore()
const { getSharedMenu } = useSharedMenu()
const modelStore = useModelStore()
const generalStore = useGeneralStore()
const resizing = ref(false)
const backgroundImagePath = ref<string>()
const activityDotFrame = ref(0)
const { stickActive } = useGamepad()
const { isMounted, setWindowPosition } = useWindowPosition()

const animatedActivityLabel = computed(() => {
  if (!catStore.agent.busy || !catStore.agent.activityLabel) return ''

  const suffix = '.'.repeat((activityDotFrame.value % 3) + 1)

  return `${catStore.agent.activityLabel}${suffix}`
})

const compactTaskLabel = computed(() => {
  const task = catStore.agent.currentTask.trim()

  if (!task) return ''

  const cleaned = task
    .replace(/\s+/g, ' ')
    .replace(/^running\s+/i, '')
    .replace(/^执行[:：]?\s*/, '')

  if (cleaned.length <= 22) return cleaned

  return `${cleaned.slice(0, 22)}...`
})

onMounted(startListening)

onUnmounted(handleDestroy)

const { pause: pauseActivityPulse, resume: resumeActivityPulse } = useIntervalFn(() => {
  activityDotFrame.value = (activityDotFrame.value + 1) % 3
}, 420, { immediate: false })

const debouncedResize = useDebounceFn(async () => {
  await handleResize()

  await setWindowPosition()

  resizing.value = false
}, 100)

useEventListener('resize', () => {
  resizing.value = true

  debouncedResize()
})

watch(() => modelStore.currentModel, async (model) => {
  if (!model) return

  await handleLoad()

  const path = join(model.path, 'resources', 'background.png')
  const existed = await exists(path)

  backgroundImagePath.value = existed ? convertFileSrc(path) : void 0

  clearObject([modelStore.supportKeys, modelStore.pressedKeys])

  const resourcePath = join(model.path, 'resources')
  const groups = ['left-keys', 'right-keys']

  for await (const groupName of groups) {
    const groupDir = join(resourcePath, groupName)
    const files = await readDir(groupDir).catch(() => [])
    const imageFiles = files.filter(file => isImage(file.name))

    for (const file of imageFiles) {
      const fileName = file.name.split('.')[0]

      modelStore.supportKeys[fileName] = join(groupDir, file.name)
    }
  }

  setWindowPosition()
}, { deep: true, immediate: true })

watch([() => catStore.window.scale, modelSize], async ([scale, modelSize]) => {
  if (!modelSize) return

  const { width, height } = modelSize

  appWindow.setSize(
    new PhysicalSize({
      width: Math.round(width * (scale / 100)),
      height: Math.round(height * (scale / 100)),
    }),
  )
}, { immediate: true })

watch([modelStore.pressedKeys, stickActive], ([keys, stickActive]) => {
  const dirs = Object.values(keys).map((path) => {
    return nth(path.split(sep()), -2)!
  })

  const hasLeft = dirs.some(dir => dir.startsWith('left'))
  const hasRight = dirs.some(dir => dir.startsWith('right'))

  handleKeyChange(true, stickActive.left || hasLeft)
  handleKeyChange(false, stickActive.right || hasRight)
}, { deep: true })

watch(() => catStore.window.visible, async (value) => {
  value ? showWindow() : hideWindow()
})

watch(() => catStore.window.passThrough, (value) => {
  appWindow.setIgnoreCursorEvents(value)
}, { immediate: true })

watch(() => catStore.window.alwaysOnTop, setAlwaysOnTop, { immediate: true })

watch(() => generalStore.app.taskbarVisible, setTaskbarVisibility, { immediate: true })

watch(() => catStore.agent.busy, (busy) => {
  activityDotFrame.value = 0

  if (busy) {
    resumeActivityPulse()
  } else {
    pauseActivityPulse()
  }
}, { immediate: true })

function handleMouseDown() {
  appWindow.startDragging()
}

async function handleContextmenu(event: MouseEvent) {
  event.preventDefault()

  if (event.shiftKey) return

  const menu = await Menu.new({
    items: await getSharedMenu(),
  })

  menu.popup()
}

function handleMouseMove(event: MouseEvent) {
  const { buttons, shiftKey, movementX, movementY } = event

  if (buttons !== 2 || !shiftKey) return

  const delta = (movementX + movementY) * 0.5
  const nextScale = Math.max(10, Math.min(catStore.window.scale + delta, 500))

  catStore.window.scale = round(nextScale)
}
</script>

<template>
  <div
    v-show="isMounted"
    class="relative size-screen overflow-visible children:(absolute size-full)"
    :class="{ '-scale-x-100': catStore.model.mirror }"
    :style="{
      opacity: catStore.window.opacity / 100,
      borderRadius: `${catStore.window.radius}%`,
    }"
    @contextmenu="handleContextmenu"
    @mousedown="handleMouseDown"
    @mousemove="handleMouseMove"
  >
    <div
      v-if="catStore.agent.bubbleVisible"
      class="pointer-events-none absolute top-6 z-50 max-w-[12rem] w-max"
      :class="catStore.model.mirror ? 'left-3' : 'right-3'"
    >
      <div class="relative max-w-[12rem] border-[3px] border-black rounded-[18px] bg-white px-4 py-2 text-center text-[14px] text-black font-700 leading-snug shadow-[4px_4px_0_#000]">
        {{ catStore.agent.bubbleMessage }}
        <div
          class="absolute top-full h-4 w-4 rotate-45 border-b-[3px] border-r-[3px] border-black bg-white -translate-y-[11px]"
          :class="catStore.model.mirror ? 'left-5' : 'right-5'"
        />
      </div>
    </div>

    <div
      v-if="catStore.agent.busy && catStore.agent.activityLabel"
      class="pointer-events-none absolute top-6 z-40 max-w-[12rem] w-max"
      :class="catStore.model.mirror ? 'left-3' : 'right-3'"
    >
      <div class="relative max-w-[12rem] border-[3px] border-black rounded-[18px] bg-white px-4 py-2 text-center text-[14px] text-black font-700 leading-snug shadow-[4px_4px_0_#000]">
        {{ animatedActivityLabel }}
        <div
          v-if="compactTaskLabel"
          class="mt-1 text-[11px] font-500 leading-snug opacity-80"
        >
          {{ compactTaskLabel }}
        </div>
        <div
          class="absolute top-full h-4 w-4 rotate-45 border-b-[3px] border-r-[3px] border-black bg-white -translate-y-[11px]"
          :class="catStore.model.mirror ? 'left-5' : 'right-5'"
        />
      </div>
    </div>

    <img
      v-if="backgroundImagePath"
      class="object-cover"
      :src="backgroundImagePath"
    >

    <canvas id="live2dCanvas" />

    <img
      v-for="path in modelStore.pressedKeys"
      :key="path"
      class="object-cover"
      :src="convertFileSrc(path)"
    >

    <div
      v-show="resizing"
      class="flex items-center justify-center bg-black"
    >
      <span class="text-center text-[10vw] text-white">
        {{ $t('pages.main.hints.redrawing') }}
      </span>
    </div>
  </div>
</template>
