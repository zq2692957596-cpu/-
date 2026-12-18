import type { ReactNode } from 'react'

/**
 * 轻量 Markdown 渲染器。
 *
 * 只覆盖 AI 回复里真实会出现的语法：标题、加粗、斜体、行内代码、
 * 有序/无序列表、表格、引用、分隔线与段落。
 *
 * 不引入第三方依赖，也不使用 dangerouslySetInnerHTML——
 * 文本按 React 节点输出，模型返回的内容无法注入 HTML。
 */

/** 行内标记：行内代码 → 粗体 → 斜体，按出现顺序匹配。 */
const INLINE_PATTERN = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)/g

const HEADING_PATTERN = /^(#{1,6})\s+(.*)$/
const LIST_PATTERN = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const DIVIDER_PATTERN = /^\s*([-*_])\1{2,}\s*$/
const QUOTE_PATTERN = /^\s*>\s?(.*)$/

/** 表格分隔行，例如 | --- | :---: | */
function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('-')) return false
  return /^\|?[\s|:-]+\|?$/.test(trimmed)
}

function splitRow(line: string): string[] {
  return line.trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: { level: number; text: string }[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'quote'; text: string }
  | { kind: 'divider' }

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let index = 0
  let paragraph: string[] = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') })
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { flushParagraph(); index += 1; continue }

    const heading = HEADING_PATTERN.exec(line)
    if (heading) {
      flushParagraph()
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2].trim() })
      index += 1
      continue
    }

    if (DIVIDER_PATTERN.test(line)) {
      flushParagraph()
      blocks.push({ kind: 'divider' })
      index += 1
      continue
    }

    const quote = QUOTE_PATTERN.exec(line)
    if (quote) {
      flushParagraph()
      const parts = [quote[1]]
      index += 1
      while (index < lines.length) {
        const next = QUOTE_PATTERN.exec(lines[index])
        if (!next) break
        parts.push(next[1])
        index += 1
      }
      blocks.push({ kind: 'quote', text: parts.join('\n') })
      continue
    }

    // 表格：当前行以竖线开头，且下一行是分隔行
    if (line.trim().startsWith('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      flushParagraph()
      const head = splitRow(line)
      const rows: string[][] = []
      index += 2
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        rows.push(splitRow(lines[index]))
        index += 1
      }
      blocks.push({ kind: 'table', head, rows })
      continue
    }

    const item = LIST_PATTERN.exec(line)
    if (item) {
      flushParagraph()
      const ordered = /\d/.test(item[2])
      const items: { level: number; text: string }[] = [
        { level: Math.floor(item[1].length / 2), text: item[3] },
      ]
      index += 1
      while (index < lines.length) {
        const next = LIST_PATTERN.exec(lines[index])
        if (!next) break
        items.push({ level: Math.floor(next[1].length / 2), text: next[3] })
        index += 1
      }
      blocks.push({ kind: 'list', ordered, items })
      continue
    }

    paragraph.push(line)
    index += 1
  }

  flushParagraph()
  return blocks
}

/** 行内标记拆成 React 节点。 */
function renderInline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  let index = 0
  INLINE_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    const token = match[0]
    const key = `${keyBase}-i${index}`
    if (token.startsWith('`')) nodes.push(<code key={key}>{token.slice(1, -1)}</code>)
    else if (token.startsWith('**')) nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    else nodes.push(<em key={key}>{token.slice(1, -1)}</em>)
    last = match.index + token.length
    index += 1
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

const HEADING_TAGS = ['h3', 'h4', 'h5', 'h6'] as const

function renderBlock(block: Block, key: string): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = HEADING_TAGS[Math.min(block.level, 4) - 1]
      return <Tag key={key}>{renderInline(block.text, key)}</Tag>
    }
    case 'paragraph':
      return <p key={key}>{renderInline(block.text, key)}</p>
    case 'quote':
      return <blockquote key={key}><p>{renderInline(block.text, key)}</p></blockquote>
    case 'divider':
      return <hr key={key} />
    case 'list':
      return block.ordered
        ? <ol key={key}>{block.items.map((item, index) => (
          <li key={`${key}-${index}`} style={item.level ? { marginLeft: item.level * 16 } : undefined}>
            {renderInline(item.text, `${key}-${index}`)}
          </li>
        ))}</ol>
        : <ul key={key}>{block.items.map((item, index) => (
          <li key={`${key}-${index}`} style={item.level ? { marginLeft: item.level * 16 } : undefined}>
            {renderInline(item.text, `${key}-${index}`)}
          </li>
        ))}</ul>
    case 'table':
      return <div className="chat-md-table" key={key}>
        <table>
          <thead>
            <tr>{block.head.map((cell, index) => (
              <th key={index}>{renderInline(cell, `${key}-h${index}`)}</th>
            ))}</tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>{row.map((cell, cellIndex) => (
                <td key={cellIndex}>{renderInline(cell, `${key}-${rowIndex}-${cellIndex}`)}</td>
              ))}</tr>
            ))}
          </tbody>
        </table>
      </div>
    default:
      return null
  }
}

/** 把一段 Markdown 文本渲染成 React 节点。 */
export function renderMarkdown(source: string): ReactNode {
  if (!source) return null
  return <div className="chat-md">{parseBlocks(source).map((block, index) => renderBlock(block, `b${index}`))}</div>
}
