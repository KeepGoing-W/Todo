export type ListKind = 'number' | 'bullet' | 'check'
const markers = { number: '1. ', bullet: '• ', check: '☐' }

// 切换格式和回车续写使用相同的行首识别规则。
function readMarker(line: string) {
  const match = /^(?:(\d+)\. |(• )|[☐☑])/.exec(line)
  if (!match) return null
  const kind: ListKind = match[1] ? 'number' : match[2] ? 'bullet' : 'check'
  return { kind, length: match[0].length, number: match[1] }
}

// 清单状态用单个字符保存，退格一次即可删除，字数和空白判断只算正文。
export function withoutChecks(text: string) {
  return text.replace(/^[☐☑]/gm, '')
}

// 对当前行切换标记，保留光标和正文前后的文本。
export function markLine(text: string, cursor: number, kind: ListKind) {
  const start = text.slice(0, cursor).lastIndexOf('\n') + 1
  const old = readMarker(text.slice(start))
  const body = start + (old?.length ?? 0)
  const marker = old?.kind === kind ? '' : markers[kind]
  return {
    text: text.slice(0, start) + marker + text.slice(body),
    cursor: start + marker.length + Math.max(0, cursor - body)
  }
}

// 仅处理单次回车，粘贴多行文字不改写内容。
export function continueLine(before: string, after: string, cursor: number) {
  if (after.length !== before.length + 1 || after[cursor - 1] !== '\n' ||
      before !== after.slice(0, cursor - 1) + after.slice(cursor)) return null
  const line = before.slice(0, cursor - 1).split('\n').pop() ?? ''
  const item = readMarker(line)
  if (!item) return null
  if (!line.slice(item.length).trim() && !after.slice(cursor).split('\n')[0].trim()) {
    const start = cursor - 1 - line.length
    return { text: after.slice(0, start) + after.slice(cursor), cursor: start }
  }
  const marker = item.kind === 'number' ? (Number(item.number) + 1) + '. ' : markers[item.kind]
  return { text: after.slice(0, cursor) + marker + after.slice(cursor), cursor: cursor + marker.length }
}
