import { computed, ref } from 'vue'

const LEAVE_DURATION = 100
const ENTER_DURATION = 160
const SHIFT = 24

function easeInQuad(t: number): number {
  return t * t
}

function easeOutCubic(t: number): number {
  const r = 1 - t
  return 1 - r * r * r
}

// 首页分类共用一个内容区，切换时旧列表先淡出，再让新列表淡入。
export function useTabTransition(position: (index: number) => number) {
  const tab = ref(0)
  const shownTab = ref(0)
  const opacity = ref(1)
  const offset = ref(0)
  let frame = 0

  const bodyStyle = computed(() => {
    if (opacity.value === 1 && offset.value === 0) return {}
    return {
      opacity: Math.round(opacity.value * 1000) / 1000,
      transform: 'translateX(' + (Math.round(offset.value * 100) / 100) + 'px)'
    }
  })

  // 从当前画面继续，动画中途再次切换不会跳回起始透明度。
  function animate(toOpacity: number, toOffset: number, duration: number,
    ease: (t: number) => number, done?: () => void) {
    if (frame) cancelAnimationFrame(frame)
    const fromOpacity = opacity.value
    const fromOffset = offset.value
    const start = Date.now()
    const step = () => {
      frame = 0
      const t = Math.min(1, (Date.now() - start) / duration)
      const eased = ease(t)
      opacity.value = fromOpacity + (toOpacity - fromOpacity) * eased
      offset.value = fromOffset + (toOffset - fromOffset) * eased
      if (t < 1) {
        frame = requestAnimationFrame(step)
        return
      }
      opacity.value = toOpacity
      offset.value = toOffset
      if (done) done()
    }
    frame = requestAnimationFrame(step)
  }

  function leave() {
    const target = tab.value
    const direction = position(target) >= position(shownTab.value) ? 1 : -1
    animate(0, -direction * SHIFT, LEAVE_DURATION, easeInQuad, () => {
      shownTab.value = target
      // 旧内容完全透明后再换成新内容，从另一侧滑入。
      opacity.value = 0
      offset.value = direction * SHIFT
      animate(1, 0, ENTER_DURATION, easeOutCubic)
    })
  }

  function switchTab(index: number) {
    if (position(index) < 0 || index === tab.value) return
    tab.value = index
    leave()
  }

  // 从笔记本列表选分类时直接定位，首页浮层收起后立即显示目标内容。
  function selectTab(index: number) {
    if (position(index) < 0) return
    tab.value = index
    finishSwitch()
  }

  // 页面隐藏或重新显示时直接停在目标分类，避免残留半截动画。
  function finishSwitch() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    shownTab.value = tab.value
    opacity.value = 1
    offset.value = 0
  }

  return { tab, shownTab, bodyStyle, switchTab, selectTab, finishSwitch }
}
