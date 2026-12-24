import { computed, ref, shallowRef, watch } from 'vue'
import type { Note, NoteIndex } from './notes'
import { readNotePage } from './storage'

type Group = { id: string; heading: string; open: boolean; cards: NoteIndex[] }
type WindowGroup = Group & { before: number; after: number; rows: Note[] }

// 普通卡片含外边距高 92px，日程列表另传紧凑行高和空组占位。
const defaultSizes = { row: 92, header: 42, empty: 0 }
const STEP = 5

// 位置只在当前页面内保存，滚动时不把每一帧的偏移反写到视图。
export type ListPosition = { top: number; previous?: boolean; done?: boolean }
export type ListPositions = Map<string, ListPosition>

// 每滚动一小批才更新窗口，前后预留卡片，离屏区域用等高空白占位。
export function useCardWindow(key: () => string, source: () => Group[], close: () => void,
  positions: ListPositions, sizes = defaultSizes) {
  const { row: ROW, header: HEADER, empty } = sizes
  const swiping = ref(false)
  const initialTop = ref(positions.get(key())?.top ?? 0)
  const block = ref(Math.floor(initialTop.value / (STEP * ROW)))
  const height = ref(uni.getWindowInfo().windowHeight)
  const groups = shallowRef<WindowGroup[]>([])
  const failed = ref(false)
  let cache = new Map<NoteIndex, Note>()

  // 快速切换时忽略旧容器延迟送达的滚动事件。
  function scroll(event: { detail: { scrollTop: number }; currentTarget?: { id?: string } }) {
    const id = key()
    if (event.currentTarget?.id && event.currentTarget.id !== 'cards-' + id) return
    if (!swiping.value) close()
    const top = Math.max(0, event.detail.scrollTop)
    const saved = positions.get(id)
    if (saved) saved.top = top
    else if (top > 0) positions.set(id, { top })
    block.value = Math.floor(top / (STEP * ROW))
  }
  // 与新滚动容器同步定位，首次查询就读取上次浏览的卡片。
  watch(key, id => {
    initialTop.value = positions.get(id)?.top ?? 0
    block.value = Math.floor(initialTop.value / (STEP * ROW))
    close()
  })

  // 仅查询新进入窗口的记录，按原列表顺序组装，不依赖 SQLite 的返回顺序。
  function refresh() {
    if (failed.value) {
      initialTop.value = positions.get(key())?.top ?? 0
      block.value = Math.floor(initialTop.value / (STEP * ROW))
    }
    const all = source()
    // 分组收起或数据减少后，原来的滚动位置可能已超出列表。
    const total = all.reduce((sum, group) => sum + (group.heading ? HEADER : 0) +
      (group.open ? group.cards.length * ROW || empty : 0), 0)
    const saved = positions.get(key())
    if (saved && saved.top > total) saved.top = total
    if (initialTop.value > total) initialTop.value = saved?.top ?? 0
    const last = Math.floor(total / (STEP * ROW))
    if (block.value > last) block.value = last
    const top = Math.max(0, Math.min((block.value - 1) * STEP * ROW, total - height.value))
    const bottom = (block.value + 2) * STEP * ROW + height.value
    let y = 0
    const missing: NoteIndex[] = []
    const slices = all.map(group => {
      if (group.heading) y += HEADER
      const count = group.open ? group.cards.length : 0
      const first = Math.min(count, Math.max(0, Math.floor((top - y) / ROW)))
      const end = Math.min(count, Math.max(first, Math.ceil((bottom - y) / ROW)))
      if (group.open) y += count * ROW || empty
      const slice = group.cards.slice(first, end)
      for (const item of slice) {
        if (!('content' in item) && !cache.has(item)) missing.push(item)
      }
      return { ...group, before: first * ROW, after: (count - end) * ROW, slice }
    })
    try {
      const loaded = readNotePage(missing)
      const next = new Map<NoteIndex, Note>()
      groups.value = slices.map(group => {
        const rows = group.slice.map(item => {
          const note = 'content' in item ? item as Note : cache.get(item) ?? loaded.get(item.id)
          if (!note) throw new Error('笔记不存在')
          next.set(item, note)
          return note
        })
        return { ...group, rows }
      })
      cache = next
      failed.value = false
    } catch {
      groups.value = []
      cache.clear()
      failed.value = true
    }
  }
  watch([key, source, block, height], refresh, { immediate: true })
  const cards = computed(() => groups.value.flatMap(group => group.rows))
  return { groups, cards, failed, scroll, height, initialTop, swiping }
}
