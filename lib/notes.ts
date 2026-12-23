export type Period = 'week' | 'month'
export type Kind = 'note' | 'todo' | Period | 'plan'
export type Schedule = { kind: Kind; todo_date: string | null; deadline: number | null }
export type NoteIndex = Schedule & {
  id: string
  priority: number
  completed_at: number | null
  pinned_at: number | null
  folder_id: string | null
  created_at: number
  updated_at: number
}

export type Note = NoteIndex & { title: string; content: string }

export const priorities = ['无', '低', '中', '高']
export const colors = ['#8b9099', '#478aed', '#f49226', '#e85450']
export const tabs = ['全部笔记', '每日待办', '每周待办', '每月待办', '长期计划']
export const tabTypes = ['all', 'todo', 'week', 'month', 'plan']
export const pad = (value: number) => String(value).padStart(2, '0')

// 日期键固定用本地日历，避免 UTC 转换跨日。
export function dayKey(time = Date.now()): string {
  const d = new Date(time)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}

export function localDate(day: string, hour = 12, minute = 0): Date {
  const parts = day.split('-').map(Number)
  return new Date(parts[0], parts[1] - 1, parts[2], hour, minute)
}

export function shiftDay(day: string, amount: number): string {
  const d = localDate(day)
  d.setDate(d.getDate() + amount)
  return dayKey(d.getTime())
}

// 每周从本地日历的周一开始，跨月、跨年都按日历天运算。
export function weekStart(day: string): string {
  return shiftDay(day, -((localDate(day).getDay() + 6) % 7))
}

// 周范围默认保留起始年份，跨年时补全两端年份。
export function weekLabel(start: string, compact = false): string {
  const end = shiftDay(start, 6)
  const sameYear = start.slice(0, 4) === end.slice(0, 4)
  const first = compact && sameYear ? start.slice(5) : start
  return (first + ' – ' + (sameYear ? end.slice(5) : end)).replace(/-/g, '/')
}

// 月份统一从一号开始，避免月末切到较短月份时跳过一个月。
export function monthStart(day: string): string {
  return day.slice(0, 7) + '-01'
}

export function monthLabel(day: string): string {
  return day.slice(0, 4) + '年' + Number(day.slice(5, 7)) + '月'
}

export function periodStart(period: Period, day: string): string {
  return period === 'month' ? monthStart(day) : weekStart(day)
}

// 周按七天切换，月按自然月切换。
export function shiftPeriod(period: Period, start: string, step: number): string {
  if (period === 'week') return shiftDay(start, step * 7)
  const date = localDate(monthStart(start))
  date.setMonth(date.getMonth() + step)
  return dayKey(date.getTime())
}

export function periodSchedule(kind: Period, day: string): Schedule {
  return { kind, todo_date: periodStart(kind, day), deadline: null }
}

export function timeText(time: number): string {
  const d = new Date(time)
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}

export function scheduleText(n: Schedule): string {
  if (n.kind === 'month' && n.todo_date) return monthLabel(n.todo_date)
  if (n.kind === 'week' && n.todo_date) return weekLabel(n.todo_date)
  if (n.deadline != null) return dayKey(n.deadline).replace(/-/g, '/') + ' 截止'
  return n.todo_date?.replace(/-/g, '/') ?? '不设日期'
}

export function newNote(day: string, category = ''): Note {
  const now = Date.now()
  const schedule: Schedule = category === 'week' || category === 'month' ? periodSchedule(category, day || dayKey()) :
    { kind: day ? 'todo' : 'note', todo_date: day || null, deadline: null }
  return {
    id: now.toString(36) + '-' + Math.random().toString(36).slice(2),
    title: '', content: '', ...schedule,
    priority: 0, completed_at: null, folder_id: null, pinned_at: null, created_at: now, updated_at: now
  }
}

// 每日待办只显示指定日期的日卡片，长期计划按自己的类型展示。
export function onDay(n: NoteIndex, day: string): boolean {
  return n.kind === 'todo' && n.todo_date === day
}

// 周、月卡片分别保存周一和月初，列表、进度与分类计数都按类型和起始日匹配。
export function inPeriod<T extends NoteIndex>(notes: T[], period: Period, start: string): T[] {
  return notes.filter(n => n.kind === period && n.todo_date === start)
}

export function overdue(n: Note, now: number): boolean {
  const today = dayKey(now)
  if (n.kind === 'week' || n.kind === 'month') {
    return n.completed_at == null && n.todo_date != null && n.todo_date < periodStart(n.kind, today)
  }
  return n.completed_at == null && ((n.todo_date != null && n.todo_date < today) ||
    (n.deadline != null && dayKey(n.deadline) < today))
}

// 同批置顶沿用原列表顺序。
export function byPin(a: NoteIndex, b: NoteIndex) {
  return (b.pinned_at ?? 0) - (a.pinned_at ?? 0)
}

export function byNewest(a: NoteIndex, b: NoteIndex) {
  return byPin(a, b) || b.created_at - a.created_at
}

// 已排序的普通列表按置顶状态拆分，未置顶时省略标题。
export function pinGroups<T extends NoteIndex>(items: T[]) {
  const split = items.findIndex(n => n.pinned_at == null)
  const count = split < 0 ? items.length : split
  const groups: { id: string; heading: string; open: boolean; cards: T[] }[] = []
  if (count) groups.push({ id: 'pinned', heading: '置顶', open: true, cards: items.slice(0, count) })
  if (count < items.length) groups.push({ id: 'main', heading: count ? '其他笔记' : '', open: true, cards: items.slice(count) })
  return groups
}

// 列表默认按优先级、创建时间排序，按需将已完成项排到最后。
export function sortNotes<T extends NoteIndex>(list: T[], completedLast = false): T[] {
  return list.slice().sort((a, b) =>
    byPin(a, b) ||
    (completedLast ? (a.completed_at == null ? 0 : 1) - (b.completed_at == null ? 0 : 1) : 0) ||
    b.priority - a.priority || a.created_at - b.created_at
  )
}

// 编辑和左滑共用安排规则，转回普通笔记时清除完成状态。
export function withSchedule(note: Note, schedule: Schedule): Note {
  return { ...note, ...schedule, completed_at: schedule.kind === 'note' ? null : note.completed_at }
}

function cardDay(day: string, now: number): string {
  return day.slice(0, 4) === dayKey(now).slice(0, 4) ? day.slice(5) : day
}

const kindLabels: Record<Kind, string> = {
  note: '普通笔记', todo: '每日待办', week: '每周待办', month: '每月待办', plan: '长期计划'
}

// 预览只处理副本，保留原文空格及换行；卡片日期当年省略年份。
export function preview(n: Note, now = Date.now()) {
  const lines = n.content.split('\n').map(line => line.trim()).filter(Boolean)
  const title = n.title.trim() || lines.shift() || '无标题'
  let date: string
  if (n.kind === 'note') date = cardDay(dayKey(n.updated_at), now)
  else if (n.kind === 'month' && n.todo_date) {
    date = n.todo_date === monthStart(dayKey(now)) ? '本月' : monthLabel(n.todo_date)
  }
  else if (n.kind === 'week' && n.todo_date) {
    const today = dayKey(now)
    date = n.todo_date === weekStart(today) ? '本周' : weekLabel(n.todo_date, n.todo_date.slice(0, 4) === today.slice(0, 4))
  }
  else if (n.deadline != null) date = cardDay(dayKey(n.deadline), now) + ' 截止'
  else date = n.todo_date ? cardDay(n.todo_date, now) : '不设日期'
  return { title, detail: kindLabels[n.kind] + ' · ' + date + (lines.length ? '  ' + lines.join(' ') : '') }
}
