import { computed, ref, type Ref } from 'vue'
import { dayKey, monthStart, periodStart, withSchedule, weekStart, type Note, type Period, type Schedule } from './notes'
import { confirmDelete, saveNote } from './storage'

// 日、周、月分别记住浏览位置，未指定周或月时跟随系统日期。
export function useCalendar(now: Ref<number>, category: () => string) {
  const day = ref(dayKey(now.value))
  const pickedWeek = ref('')
  const pickedMonth = ref('')
  const today = computed(() => dayKey(now.value))
  const week = computed(() => pickedWeek.value || weekStart(today.value))
  const month = computed(() => pickedMonth.value || monthStart(today.value))
  const period = computed<Period | null>(() => {
    const type = category()
    return type === 'month' || type === 'week' ? type : null
  })
  function dateFor(type: string): string {
    if (type === 'week') return week.value
    if (type === 'month') return month.value
    return type === 'todo' ? day.value : ''
  }
  const start = computed(() => dateFor(category()))
  const calendarInitial = computed<Schedule>(() => ({
    kind: period.value ?? 'todo', todo_date: start.value, deadline: null
  }))
  function selectDate(date: string) {
    if (!period.value) {
      day.value = date
      return
    }
    const picked = period.value === 'week' ? pickedWeek : pickedMonth
    const selected = periodStart(period.value, date)
    picked.value = selected === periodStart(period.value, today.value) ? '' : selected
  }
  return { day, week, month, period, start, dateFor, calendarInitial, selectDate }
}

// 三处列表共用左滑操作，搜索页在打开弹窗前收起键盘。
export function useCardActions(reload: () => void, beforeOpen?: () => void) {
  const openId = ref('')
  const target = ref<Note | null>(null)
  const initial = ref<Schedule>({ kind: 'todo', todo_date: null, deadline: null })

  function reveal(id: string) { openId.value = id }
  function closeActions() { openId.value = '' }

  // 写入成功后统一刷新数量和分组，失败时保留原卡片。
  function update(note: Note): boolean {
    try {
      saveNote({ ...note, updated_at: Date.now() })
      reload()
      return true
    } catch {
      uni.showToast({ title: '更新失败，请重试', icon: 'none' })
      return false
    }
  }
  function toggle(n: Note) {
    if (n.kind === 'note') return
    update({ ...n, completed_at: n.completed_at == null ? Date.now() : null })
  }
  function remove(n: Note) {
    beforeOpen?.()
    confirmDelete(n.id, reload)
  }

  function startSchedule(n: Note) {
    beforeOpen?.()
    initial.value = { kind: n.kind, todo_date: n.todo_date, deadline: n.deadline }
    target.value = n
  }

  function applyChange(value: Schedule) {
    const n = target.value
    if (n && update(withSchedule(n, value))) target.value = null
  }
  return { openId, reveal, closeActions, toggle, remove, target, initial, startSchedule, applyChange }
}
