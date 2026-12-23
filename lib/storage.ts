import type { Note, NoteIndex } from './notes'
import { accessNotes } from '@/uni_modules/todo-sqlite'

export type Folder = { id: string; name: string; created_at: number }

// 只开放固定操作，不向页面暴露任意 SQL。
function access(action: string, value: string): string {
  const result = accessNotes(action, value)
  if (!result || result === 'error') throw new Error('无法访问本地笔记')
  return result
}

export function readNotes(): Note[] {
  return JSON.parse(access('list', '')) as Note[]
}

// 首页只用元数据排序和计数，按可见范围分批读取完整笔记。
export function readNoteIndex(): NoteIndex[] {
  return JSON.parse(access('index', '')) as NoteIndex[]
}

// 首页各分类共用内存缓存，按最近使用顺序淘汰，同时限制长正文占用。
const MAX_NOTES = 300
const MAX_CHARS = 2 * 1024 * 1024
const recent = new Map<string, Note>()
let cachedChars = 0

// 写入和删除都通过这里移除旧版本，保持字符计数一致。
function forgetNote(id: string) {
  const old = recent.get(id)
  if (!old) return
  cachedChars -= old.title.length + old.content.length
  recent.delete(id)
}

function rememberNote(note: Note) {
  forgetNote(note.id)
  const size = note.title.length + note.content.length
  if (size > MAX_CHARS) return
  recent.set(note.id, note)
  cachedChars += size
  while (recent.size > MAX_NOTES || cachedChars > MAX_CHARS) {
    const oldest = recent.keys().next()
    if (oldest.done) break
    forgetNote(oldest.value)
  }
}

// 移动文件夹不会修改更新时间，命中时还需核对归属。
export function readNotePage(items: NoteIndex[]): Map<string, Note> {
  const page = new Map<string, Note>()
  const missing: string[] = []
  for (const item of items) {
    const cached = recent.get(item.id)
    if (cached && cached.updated_at === item.updated_at && cached.folder_id === item.folder_id && cached.pinned_at === item.pinned_at) {
      recent.delete(item.id)
      recent.set(item.id, cached)
      page.set(item.id, cached)
    } else {
      missing.push(item.id)
    }
  }
  for (let i = 0; i < missing.length; i += 100) {
    const ids = missing.slice(i, i + 100)
    const rows = JSON.parse(access('page', JSON.stringify(ids))) as Note[]
    for (const note of rows) {
      rememberNote(note)
      page.set(note.id, note)
    }
  }
  return page
}

export function saveNote(n: Note) {
  access('save', JSON.stringify(n))
  rememberNote({ ...n })
}

export function readFolders(): Folder[] {
  return JSON.parse(access('folders', '')) as Folder[]
}

export function createFolder(name: string) {
  const folder: Folder = {
    id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
    name,
    created_at: Date.now()
  }
  access('saveFolder', JSON.stringify(folder))
}

export function updateFolder(folder: Folder) {
  access('saveFolder', JSON.stringify(folder))
}

// 删除文件夹前由原生层把其中的笔记改为未归类，笔记本身保留。
export function removeFolder(id: string) {
  access('deleteFolder', id)
}

export function deleteNotes(ids: string[]) {
  if (ids.length === 0) return
  access('deleteNotes', JSON.stringify(ids))
  ids.forEach(forgetNote)
}

// 置顶不改变正文的修改时间。
export function pinNotes(ids: string[], pin: boolean) {
  if (!ids.length) return
  access('pinNotes', JSON.stringify({ ids, pin }))
  ids.forEach(forgetNote)
}

// 原生层会再次确认目标存在于普通文件夹表中。
export function moveNotes(ids: string[], folderId: string) {
  if (ids.length === 0) return
  access('moveNotes', JSON.stringify({ ids, folder_id: folderId }))
}

// 列表和编辑页共用删除确认，空白草稿没有入库时直接结束编辑。
export function confirmDelete(id: string | null, afterDelete: () => void) {
  uni.showModal({
    title: '删除这条笔记？',
    content: '删除后无法恢复。',
    confirmText: '删除',
    confirmColor: '#d94242',
    success: res => {
      if (!res.confirm) return
      try {
        if (id != null) {
          access('delete', id)
          forgetNote(id)
        }
      } catch {
        uni.showToast({ title: '删除失败，请重试', icon: 'none' })
        return
      }
      afterDelete()
    }
  })
}
