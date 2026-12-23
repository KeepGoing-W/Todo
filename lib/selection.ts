import { computed, ref, shallowRef } from 'vue'
import type { NoteIndex } from './notes'

type SelectionItem = Pick<NoteIndex, 'id' | 'pinned_at'>

// 全选覆盖当前列表的完整索引，不受虚拟滚动窗口限制。
export function useSelection(scope: () => NoteIndex[], close: () => void) {
  // 只保留选中项的 ID 和置顶状态，长按时无需扫描整个列表。
  const items = shallowRef<SelectionItem[]>([])
  const selectedIds = computed(() => items.value.map(item => item.id))
  const selected = computed(() => new Set(selectedIds.value))
  const selecting = computed(() => items.value.length > 0)
  const allSelected = computed(() => selecting.value && items.value.length === scope().length)
  const allPinned = computed(() => selecting.value && items.value.every(item => item.pinned_at != null))
  const moving = ref(false)

  function enterSelecting({ id, pinned_at }: SelectionItem) {
    close()
    items.value = [{ id, pinned_at }]
  }
  function toggleSelected({ id, pinned_at }: SelectionItem) {
    items.value = selected.value.has(id)
      ? items.value.filter(item => item.id !== id) : [...items.value, { id, pinned_at }]
  }
  function clearSelection() {
    if (selecting.value) items.value = []
    moving.value = false
  }
  function toggleAll() {
    if (allSelected.value) clearSelection()
    else items.value = scope().map(({ id, pinned_at }) => ({ id, pinned_at }))
  }
  function dismissSelection() {
    if (moving.value) moving.value = false
    else if (selecting.value) clearSelection()
    else return false
    return true
  }
  return { selectedIds, selected, selecting, allSelected, allPinned, moving, enterSelecting,
    toggleSelected, clearSelection, toggleAll, dismissSelection }
}
