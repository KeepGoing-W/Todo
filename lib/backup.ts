import { ref } from 'vue'
import { transferNotes } from '@/uni_modules/todo-sqlite'
import { backupSettings, restoreNotebookLayout, type NotebookItem, type NotebookLayout } from './folders'

type BackupResult = { count: number; skipped: number; folders: number; layout?: NotebookLayout }

// 选择器取消时保持原页，只有成功导入才刷新首页和管理页。
export function useBackup(items: () => NotebookItem[], imported: () => void) {
  const progress = ref('')

  function finish(importing: boolean, result: string) {
    progress.value = ''
    if (result === 'cancel') return
    if (!result.startsWith('{')) {
      let content = importing ? '请确认所选文件是完整的 ToDo 备份 ZIP，并检查剩余空间。' : '请检查保存位置和剩余空间后重试。'
      if (result === 'unavailable') content = '无法打开系统文件选择器或访问所选文件。'
      if (result === 'limit') content = '备份解压后不能超过 256 MB，单条笔记或文件夹信息不能超过 8 MB。'
      uni.showModal({ title: importing ? '导入失败' : '导出失败', content, showCancel: false })
      return
    }
    const data = JSON.parse(result) as BackupResult
    if (!importing) {
      uni.showToast({ title: '已导出 ' + data.count + ' 条笔记', icon: 'none' })
      return
    }
    let content = '新增 ' + data.count + ' 条笔记、' + data.folders + ' 个文件夹。'
    if (data.skipped) content += '已跳过 ' + data.skipped + ' 条本机已有的笔记。'
    if (data.layout) {
      try { restoreNotebookLayout(data.layout) }
      catch { content += '分类名称或排序未能完整恢复。' }
    }
    imported()
    uni.showModal({ title: '导入完成', content, showCancel: false })
  }

  function transfer(importing: boolean) {
    if (progress.value) return
    uni.showModal({
      title: importing ? '导入数据' : '导出数据',
      content: importing
        ? '选择 ToDo 导出的 ZIP。相同 ID 的笔记保留本机版本，同名文件夹合并。'
        : '所有笔记、待办、文件夹和分类设置将保存为未加密的 ZIP，请妥善保管。',
      confirmText: importing ? '选择文件' : '选择位置',
      success: res => {
        if (!res.confirm) return
        progress.value = importing ? '正在导入…' : '正在导出…'
        try {
          transferNotes(importing, backupSettings(items()), result => finish(importing, result))
        } catch { finish(importing, 'unavailable') }
      }
    })
  }
  return { progress, transfer }
}
