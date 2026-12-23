import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { NotebookItem } from './folders'

const HOLD = 320
const SLOP = 8
const SETTLE = 180

// 两个入口共用一维拖动，长按前让 scroll-view 正常处理滑动。
export function useNotebookDrag(horizontal: boolean, items: () => NotebookItem[],
  reorder: (from: number, to: number) => void) {
  const listId = horizontal ? 'home-tabs' : 'notebook-rows'
  const frozen = shallowRef<NotebookItem[] | null>(null)
  const rows = computed(() => frozen.value ?? items())
  const active = ref(-1)
  const offsets = ref<number[]>([])
  let hold = 0
  let frame = 0
  let startX = 0
  let startY = 0
  let pointer = 0
  let target = -1
  let settling = false
  let suppressUntil = 0
  let slots: number[] = []
  let stride = 0
  let scrollDelta = 0
  let minDrag = 0
  let maxDrag = 0

  function transform(i: number) {
    return (horizontal ? 'translateX(' : 'translateY(') + (offsets.value[i] ?? 0) + 'px)'
  }

  function clearHold() {
    clearTimeout(hold)
    hold = 0
  }

  function reset() {
    clearHold()
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    settling = false
    active.value = -1
    frozen.value = null
    offsets.value = []
  }

  // 跨过相邻落点的中线才换位，反向拖回时沿用同一条分界线。
  function follow() {
    const distance = pointer - (horizontal ? startX : startY)
    const delta = Math.max(minDrag, Math.min(distance, maxDrag)) + scrollDelta
    const x = Math.max(slots[0], Math.min(delta, slots[slots.length - 1]))
    offsets.value[active.value] = x
    while (target + 1 < slots.length && x > (slots[target] + slots[target + 1]) / 2) target++
    while (target > 0 && x < (slots[target] + slots[target - 1]) / 2) target--
  }

  function destination(i: number) {
    const from = active.value
    if (i === from) return slots[target]
    if (i > from && i <= target) return -stride
    if (i < from && i >= target) return stride
    return 0
  }

  // 仅在长按成立时测量一次。向前插入对齐左边缘，向后插入对齐右边缘。
  function lift(from: number) {
    hold = 0
    const view = uni.getElementById(listId)
    const entries = items()
    if (!view || !entries[from] || entries.length < 2) return
    const box = view.getBoundingClientRect()
    const begin = horizontal ? box.left : box.top
    const size = horizontal ? box.width : box.height
    if (size <= 0) return
    const starts: number[] = []
    const ends: number[] = []
    for (const item of entries) {
      const rect = uni.getElementById(listId + '-' + item.key)?.getBoundingClientRect()
      if (!rect || rect.width <= 0 || rect.height <= 0) return
      starts.push(horizontal ? rect.left : rect.top)
      ends.push(horizontal ? rect.right : rect.bottom)
    }
    slots = starts.map((start, i) => i <= from ? start - starts[from] : ends[i] - ends[from])
    stride = ends[from] - starts[from] + starts[1] - ends[0]
    // 手指滑出列表时把拖动项留在边缘，原本只露出一部分的标签也不会突然跳位。
    minDrag = Math.min(0, begin - starts[from])
    maxDrag = Math.max(0, begin + size - ends[from])
    const initial = horizontal ? view.scrollLeft : view.scrollTop
    const limit = Math.max(initial, ends[ends.length - 1] - starts[0] - size)
    let scroll = initial
    scrollDelta = 0
    offsets.value = slots.map(() => 0)
    target = from
    active.value = from
    frozen.value = entries
    let last = Date.now()
    const edge = Math.min(48, size / 4)
    // 边缘滚速随手指靠近边界而增大，滚动距离同时补到跟手位移上。
    const step = () => {
      const now = Date.now()
      const dt = Math.min(34, now - last)
      last = now
      const p = pointer - begin
      const speed = p < edge ? p / edge - 1 : p > size - edge ? (p - size) / edge + 1 : 0
      if (speed && Math.abs(pointer - (horizontal ? startX : startY)) > SLOP) {
        const next = Math.max(0, Math.min(limit, scroll + Math.max(-1, Math.min(1, speed)) * dt * 0.55))
        if (next !== scroll) {
          scroll = next
          if (horizontal) view.scrollLeft = scroll
          else view.scrollTop = scroll
          scrollDelta = scroll - initial
          follow()
        }
      }
      // 从当前位移接着让位，快速反向时无需等上一段动画结束。
      const ease = 1 - Math.exp(-dt / 46)
      offsets.value.forEach((value, i) => {
        if (i === from) return
        const to = destination(i)
        if (value !== to) offsets.value[i] = Math.abs(to - value) < 0.3 ? to : value + (to - value) * ease
      })
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  function start(event: any, i: number) {
    if (event.touches.length !== 1) return cancel()
    if (active.value >= 0) return
    clearHold()
    suppressUntil = 0
    if (items().length < 2) return
    const point = event.touches[0]
    startX = point.clientX
    startY = point.clientY
    pointer = horizontal ? startX : startY
    hold = setTimeout(() => lift(i), HOLD)
  }

  function move(event: any) {
    if (event.touches.length !== 1) return cancel()
    const point = event.touches[0]
    if (active.value < 0) {
      if (Math.max(Math.abs(point.clientX - startX), Math.abs(point.clientY - startY)) > SLOP) {
        clearHold()
        suppressUntil = Date.now() + 350
      }
      return
    }
    event.preventDefault()
    if (settling) return
    pointer = horizontal ? point.clientX : point.clientY
    follow()
  }

  // 松手立即保存。旧布局保留至吸附完成，避免重新排版造成跳帧。
  function end() {
    clearHold()
    const from = active.value
    if (from < 0 || settling) return
    settling = true
    suppressUntil = Date.now() + 350
    cancelAnimationFrame(frame)
    if (from !== target) reorder(from, target)
    const start = Date.now()
    const before = offsets.value.slice()
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / SETTLE)
      if (t >= 1) return reset()
      const ease = 1 - Math.pow(1 - t, 3)
      before.forEach((value, i) => {
        const to = destination(i)
        if (value !== to) offsets.value[i] = value + (to - value) * ease
      })
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  function cancel() {
    if (settling) return
    target = active.value
    suppressUntil = Date.now() + 350
    end()
  }

  function allowClick() {
    return Date.now() >= suppressUntil && active.value < 0
  }

  watch(items, () => { if (!settling) reset() })
  onBeforeUnmount(reset)
  return { listId, rows, active, transform, start, move, end, cancel, allowClick, reset }
}
