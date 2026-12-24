import { computed, ref, type Ref } from 'vue'
import type { Note, NoteIndex } from './notes'

const OPEN_DURATION = 280
const CLOSE_DURATION = 220
const EXPAND_DURATION = 330
const COLLAPSE_DURATION = 280

type SourceBounds = { offsetX: number; top: number; height: number; scale: number; windowHeight: number }
export type SearchOrigin = { x: number; y: number; cut: number; scaleY: number }

function easeOutCubic(t: number): number {
  const r = 1 - t
  return 1 - r * r * r
}

function easeOutQuart(t: number): number {
  const r = 1 - t
  return 1 - r * r * r * r
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

// 在指定的动画区间内平滑淡入。
export function fade(p: number, start: number, end: number): number {
  const t = clamp((p - start) / (end - start), 0, 1)
  return t * t * (3 - 2 * t)
}

// 各列表独立保存动画与编辑状态，内嵌日程页使用自己的新建按钮。
export function usePageTransition(prefix: string, notes: Ref<NoteIndex[]>, list: () => Note[], createId = 'create-button') {
  const transitionTarget = ref('')
  const progress = ref(0)
  const sheetOpacity = ref(0)
  const searchOrigin = ref<SearchOrigin | null>(null)
  const card = ref<Note | null>(null)
  const ready = ref(false)
  const backRequest = ref(0)
  const editing = computed(() => transitionTarget.value === 'card' || transitionTarget.value === 'create')
  const bounds = ref<SourceBounds | null>(null)
  let frame = 0
  let closing = false

  // 没有可见来源时居中缩放淡出。
  const paperStyle = computed(() => {
    const p = progress.value
    if (p >= 1) {
      return {
        transform: 'none',
        opacity: 1,
        borderRadius: '0px'
      }
    }
    const r = 1 - p
    const s = Math.round((1 - 0.07 * r) * 10000) / 10000
    const o = Math.round(clamp(sheetOpacity.value, 0, 1) * 1000) / 1000
    return {
      transform: 'scale(' + s + ')',
      opacity: o,
      borderRadius: '18px'
    }
  })

  // 目录和编辑页共用上下边缘裁剪，内容始终等比缩放，保持全屏排版。
  const panelStyle = computed(() => {
    const box = bounds.value
    const p = progress.value
    if (!box || p >= 1) return { outer: paperStyle.value, inner: {}, content: {}, toolbarCut: 0, plus: null }
    const fromHeader = transitionTarget.value === 'notebooks' || transitionTarget.value === 'agenda'
    const creating = transitionTarget.value === 'create'
    const r = 1 - p
    const scale = p + box.scale * r
    const height = box.height * r + box.windowHeight * p
    const cut = Math.max(0, box.windowHeight - height / scale)
    // 新建页从圆形加号展开，圆角按屏幕上的实际尺寸计算。
    const radius = creating
      ? box.height / 2 * (1 - fade(p, 0.08, 1)) / scale + 'px'
      : (fromHeader ? 13 / scale : 18) * (1 - fade(p, 0.65, 1)) + 'px'
    const tint = creating ? 1 - fade(p, 0, 0.23) : 0
    const paperColor = tint > 0
      ? 'rgb(255, ' + Math.round(255 - 75 * tint) + ', ' + Math.round(255 * (1 - tint)) + ')'
      : '#ffffff'
    return {
      toolbarCut: Math.min(cut, 120),
      // 加号跟着面板中心移动，图标保持原尺寸，随黄色底色一起淡出。
      plus: tint > 0 ? {
        opacity: tint,
        transform: 'translate(' + box.offsetX * r + 'px, ' + (box.top * r + (height - box.windowHeight) / 2) + 'px)'
      } : null,
      outer: {
        transformOrigin: '50% 0%',
        transform: 'translate(' + box.offsetX * r + 'px, ' + box.top * r + 'px) scale(' + scale + ')',
        borderRadius: radius,
        opacity: creating ? 1 : fade(p, 0, 0.18)
      },
      inner: {
        transform: 'translateY(' + -cut + 'px)',
        borderRadius: radius,
        backgroundColor: fromHeader ? '#f3f4f6' : paperColor
      },
      content: {
        transform: 'translateY(' + cut + 'px)',
        opacity: creating ? fade(p, 0.15, 0.68) : fromHeader ? fade(p, 0.04, 0.65) : fade(p, 0.08, 0.52)
      }
    }
  })

  const scrimStyle = computed(() => ({
    opacity: Math.round(clamp(progress.value, 0, 1) * 140) / 1000
  }))

  // 开合前测量入口，动画帧内不读取布局。
  function measure() {
    bounds.value = null
    const info = uni.getWindowInfo()
    const w = info.windowWidth
    const h = info.windowHeight
    if (transitionTarget.value === 'search') {
      // 搜索页两侧各留 18px，右侧取消按钮占 48px，输入框中心距内容区顶部 29px。
      const entry = uni.getElementById('search-entry')?.getBoundingClientRect()
      const width = Math.min(w, 680)
      const left = (w - width) / 2 + 18
      const fieldWidth = width - 36 - 48
      searchOrigin.value = entry && entry.width > 0 && entry.height > 0 ? {
        x: entry.left - left,
        y: entry.top + entry.height / 2 - (info.statusBarHeight ?? 0) - 29,
        cut: Math.max(0, fieldWidth - entry.width),
        scaleY: entry.height / 46
      } : null
      return
    }
    const elementId = card.value ? prefix + card.value.id :
      transitionTarget.value === 'create' ? createId :
      transitionTarget.value === 'agenda' ? 'agenda-button' : 'notebook-button'
    const rect = uni.getElementById(elementId)?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0 || rect.top >= h || rect.bottom <= 0 || w <= 0 || h <= 0) return
    const top = Math.max(0, rect.top)
    const height = Math.min(h, rect.bottom) - top
    const offsetX = transitionTarget.value === 'card' ? 0 : rect.left + rect.width / 2 - w / 2
    bounds.value = { offsetX, top, height, scale: Math.max(height / h, rect.width / w), windowHeight: h }
  }

  // 软键盘收起时窗口会变高，加号也会随底边下移。
  function resizeCreate(height: number) {
    const box = bounds.value
    if (transitionTarget.value !== 'create' || !box || height <= 0 || height === box.windowHeight) return
    bounds.value = { ...box, top: box.top + height - box.windowHeight, windowHeight: height }
  }

  // 清理动画和临时笔记引用。
  function resetTransition() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    transitionTarget.value = ''
    ready.value = false
    card.value = null
    bounds.value = null
    searchOrigin.value = null
    progress.value = 0
    sheetOpacity.value = 0
    closing = false
  }

  // 开合共用一个几何进度，中途返回时从当前画面继续。
  function animate(expanding: boolean, waitMount: boolean) {
    if (frame) cancelAnimationFrame(frame)
    const from = progress.value
    const to = expanding ? 1 : 0
    const fromFade = sheetOpacity.value
    const hasSource = bounds.value !== null || transitionTarget.value === 'search'
    const fullDuration = hasSource
      ? (expanding ? EXPAND_DURATION : COLLAPSE_DURATION)
      : (expanding ? OPEN_DURATION : CLOSE_DURATION)
    const duration = Math.max(1, fullDuration * Math.abs(to - from))
    let start = -1
    const step = (ts?: number) => {
      const now = typeof ts === 'number' && ts > 0 ? ts : Date.now()
      if (start < 0) {
        if (waitMount) {
          start = now
          frame = requestAnimationFrame(step)
          return
        }
        start = now - 8
      }
      const t = clamp((now - start) / duration, 0, 1)
      const eased = hasSource
        ? (expanding ? 1 - (1 - t) ** 3 * (1 + 1.6 * t) : fade(t, 0, 1))
        : (expanding ? easeOutQuart(t) : easeOutCubic(t))
      progress.value = from + (to - from) * eased
      if (!hasSource) {
        sheetOpacity.value = expanding
          ? easeOutCubic(Math.min(1, t / 0.45))
          : fromFade * (1 - t) * (1 - t)
      }
      if (t < 1) {
        frame = requestAnimationFrame(step)
        return
      }
      frame = 0
      if (!expanding) resetTransition()
      else {
        progress.value = 1
        sheetOpacity.value = 1
        ready.value = true
      }
    }
    frame = requestAnimationFrame(step)
  }

  // 首页顶部入口直接在当前页面上方展开。
  function startTransition(target: 'search' | 'notebooks' | 'agenda') {
    if (transitionTarget.value) return
    transitionTarget.value = target
    measure()
    animate(true, true)
  }

  // 同一视图反向收起，连续返回也只执行一次。
  function closePanel() {
    if (closing || editing.value || !transitionTarget.value) return
    closing = true
    // 展开途中返回时沿用本次测量，避免反向的第一帧跳动。
    if (ready.value) measure()
    ready.value = false
    animate(false, false)
  }

  // 编辑器直接在列表上方展开，动画结束后无需再跳转或重新加载内容。
  function openEditor(id: string) {
    if (transitionTarget.value) return
    card.value = id ? list().find(item => item.id === id) ?? null : null
    if (id && !card.value) return
    transitionTarget.value = id ? 'card' : 'create'
    measure()
    animate(true, true)
  }

  // 列表有变更时等一帧再测量，未变更时立即收起；已移出列表的卡片居中淡出。
  function collapse(listChanged: boolean) {
    const startClose = () => {
      if (card.value && !list().some(item => item.id === card.value?.id)) {
        bounds.value = null
      } else measure()
      animate(false, false)
    }
    if (listChanged) frame = requestAnimationFrame(startClose)
    else startClose()
  }

  // 只回写成功保存或删除的单条数据，避免返回时同步读取整个数据库。
  function closeEditor(item: Note | null, deleted: boolean) {
    if (closing) return
    closing = true
    ready.value = false
    let listChanged = false
    if (item) {
      const index = notes.value.findIndex(n => n.id === item.id)
      if (deleted) {
        if (index >= 0) {
          notes.value = notes.value.filter(n => n.id !== item.id)
          listChanged = true
        }
      } else if (index < 0) {
        notes.value = [...notes.value, item]
        listChanged = true
      } else if (notes.value[index].updated_at !== item.updated_at) {
        const updated = notes.value.slice()
        updated[index] = item
        notes.value = updated
        listChanged = true
      }
    }
    collapse(listChanged)
  }

  // 搜索和日程先处理内部编辑器及弹层。
  function dismissTransition() {
    if (!transitionTarget.value) return false
    if (closing) return true
    if (transitionTarget.value === 'notebooks' || (!editing.value && !ready.value)) closePanel()
    else if (ready.value) backRequest.value++
    else {
      closing = true
      animate(false, false)
    }
    return true
  }

  return { transitionTarget, progress, searchOrigin, card, panelStyle, scrimStyle, startTransition, closePanel,
    resetTransition, editing, ready, backRequest, openEditor, closeEditor, dismissTransition, resizeCreate }
}
