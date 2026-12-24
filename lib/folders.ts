import { computed, ref } from 'vue'
import { createFolder, readFolders, updateFolder, type Folder } from './storage'
import { inPeriod, onDay, tabs, tabTypes, type NoteIndex } from './notes'

const ORDER_KEY = 'todo.notebook-order.v1'
const NAMES_KEY = 'todo.category-names.v1'
export type NotebookItem = { key: string; name: string; index: number; folder?: Folder }
export type NotebookLayout = { names: Record<string, string>; order: string[] }

// 备份实际显示的顺序，排除本地设置中已删除的文件夹。
export function backupSettings(items: NotebookItem[]) {
  const names: Record<string, string> = {}
  for (const item of items) {
    if (!item.folder) names[tabTypes[item.index]] = item.name
  }
  const layout = { names, order: items.map(item => item.key) }
  const restoreLayout = items.length === tabs.length && items.every((item, i) =>
    item.index === i && item.name === tabs[i])
  return JSON.stringify({ layout, restoreLayout })
}

// 仅保存允许重命名的分类，沿用现有偏好设置。
export function restoreNotebookLayout(layout: NotebookLayout) {
  const aliases: Record<string, string> = {}
  tabTypes.forEach((type, i) => {
    if (canRenameCategory(type) && layout.names[type] !== tabs[i]) aliases[type] = layout.names[type]
  })
  uni.setStorageSync(NAMES_KEY, aliases)
  uni.setStorageSync(ORDER_KEY, layout.order)
}

// 仅允许修改这四个分类的显示名称，全部笔记始终使用原名。
export function canRenameCategory(type: string): boolean {
  return type === 'todo' || type === 'week' || type === 'month' || type === 'plan'
}

// index 始终对应原来的统计和分类逻辑，拖动只改变显示位置。
function orderedItems(folders: Folder[], order: string[], categoryNames: string[]): NotebookItem[] {
  const remaining = new Map<string, NotebookItem>()
  categoryNames.forEach((name, index) => {
    const key = 'type-' + tabTypes[index]
    remaining.set(key, { key, name, index })
  })
  folders.forEach((folder, i) => {
    const key = 'folder-' + folder.id
    remaining.set(key, { key, name: folder.name, index: tabs.length + i, folder })
  })
  const items: NotebookItem[] = []
  for (const key of order) {
    const item = remaining.get(key)
    if (!item) continue
    items.push(item)
    remaining.delete(key)
  }
  // 忽略已删除或重复的标识，新文件夹按创建顺序追加。
  remaining.forEach(item => items.push(item))
  return items
}

// 首页和独立管理页共用本地顺序，内嵌管理页直接使用首页的同一份数据。
export function useNotebooks() {
  const { folders, foldersFailed, categoryNames, reloadFolders, addFolder } = useFolders()
  const order = ref<string[]>([])
  const items = computed(() => orderedItems(folders.value, order.value, categoryNames.value))

  function reloadNotebooks() {
    reloadFolders()
    try {
      const saved = uni.getStorageSync(ORDER_KEY)
      order.value = Array.isArray(saved) ? saved : []
    } catch {
      foldersFailed.value = true
    }
  }

  // 落位后只写一次，保存失败时保留原顺序。
  function moveNotebook(from: number, to: number) {
    if (foldersFailed.value || from === to) return
    const keys = items.value.map(item => item.key)
    if (!keys[from] || !keys[to]) return
    keys.splice(to, 0, keys.splice(from, 1)[0])
    try {
      uni.setStorageSync(ORDER_KEY, keys)
      order.value = keys
    } catch {
      uni.showToast({ title: '排序保存失败，请重试', icon: 'none' })
    }
  }
  return { folders, foldersFailed, items, reloadNotebooks, addFolder, moveNotebook }
}

// 文件夹显示其中的全部笔记数，其余分类沿用未完成数统计。
export function tabCounts(notes: NoteIndex[], day: string, week: string, month: string, folders: Folder[]): number[] {
  return [
    notes.length,
    notes.filter(n => n.completed_at == null && onDay(n, day)).length,
    inPeriod(notes, 'week', week).filter(n => n.completed_at == null).length,
    inPeriod(notes, 'month', month).filter(n => n.completed_at == null).length,
    notes.filter(n => n.completed_at == null && n.kind === 'plan').length,
    ...folders.map(folder => notes.filter(n => n.folder_id === folder.id).length)
  ]
}

// 打开默认分类时沿用各自独立的日、周、月选择。
export function openCategory(index: number, day: string, week: string, month: string) {
  const type = tabTypes[index]
  const date = type === 'todo' ? day : type === 'week' ? week : type === 'month' ? month : ''
  uni.navigateTo({ url: '/pages/folder/index?type=' + type + (date ? '&day=' + date : '') })
}

// 分类名称与自建文件夹共用读取、校验和重命名逻辑。
export function useFolders() {
  const folders = ref<Folder[]>([])
  const foldersFailed = ref(false)
  const aliases = ref<Record<string, string>>({})
  const categoryNames = computed(() => tabs.map((name, index) => {
    const type = tabTypes[index]
    const alias = aliases.value[type]
    return canRenameCategory(type) && typeof alias === 'string' && alias.trim() ? alias : name
  }))

  // 预先读取文件夹，打开和关闭时无需访问存储。
  function reloadFolders() {
    try {
      folders.value = readFolders()
      const saved = uni.getStorageSync(NAMES_KEY)
      aliases.value = saved && typeof saved === 'object' ? saved : {}
      foldersFailed.value = false
    } catch { foldersFailed.value = true }
  }

  // 按当前显示名称查重，跳过正在改名的分类或文件夹。
  function nameError(name: string, ownType = '', ownId = ''): string {
    if (foldersFailed.value) return '读取失败，请重试'
    if (!name) return '请输入文件夹名称'
    if (categoryNames.value.some((label, i) => tabTypes[i] !== ownType && label === name)) return '名称与分类重复'
    if (folders.value.some(folder => folder.id !== ownId && folder.name === name)) return '文件夹已存在'
    return ''
  }

  // 分类按固定类型保存别名，只有自建文件夹才更新文件夹记录。
  function renameFolder(type: string, folder: Folder | null, rawName: string): boolean {
    if (type ? !canRenameCategory(type) : !folder) return false
    const name = rawName.trim()
    const error = nameError(name, type, folder?.id)
    if (error) {
      uni.showToast({ title: error, icon: 'none' })
      return false
    }
    try {
      if (type) {
        const updated = { ...aliases.value, [type]: name }
        uni.setStorageSync(NAMES_KEY, updated)
        aliases.value = updated
      } else if (folder) {
        updateFolder({ ...folder, name })
        reloadFolders()
      }
      return true
    } catch {
      uni.showToast({ title: '重命名失败，请重试', icon: 'none' })
      return false
    }
  }

  // 名称来自自绘弹窗，成功后刷新文件夹并返回是否创建成功。
  function addFolder(rawName: string): boolean {
    const name = rawName.trim()
    const error = nameError(name)
    if (error) {
      uni.showToast({ title: error, icon: 'none' })
      return false
    }
    try {
      createFolder(name)
      reloadFolders()
      return true
    } catch {
      uni.showToast({ title: '新建失败，请重试', icon: 'none' })
      return false
    }
  }

  return { folders, foldersFailed, categoryNames, reloadFolders, addFolder, renameFolder }
}
