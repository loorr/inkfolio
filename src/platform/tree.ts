/** 扫描文件夹，得到其中的 Markdown 文件树。只读目录，不读文件内容。 */
import { isMarkdown } from './files'
import { msg } from './i18n'

export interface FileNode {
  kind: 'file'
  name: string
  /** 相对项目根目录的路径，用 / 连接 */
  path: string
  handle: FileSystemFileHandle
}
export interface DirNode {
  kind: 'dir'
  name: string
  path: string
  children: TreeNode[]
}
export type TreeNode = FileNode | DirNode

export interface Scan {
  root: DirNode
  files: number
  /** 文件太多或层级太深，没有列全 */
  truncated: boolean
}

/** 依赖包和隐藏文件夹里的 Markdown 不是用户的文档。 */
const SKIP = (name: string) => name.startsWith('.') || name === 'node_modules' || name === '__pycache__'
export const LIMITS = { files: 5000, entries: 60_000, depth: 16 }

/** 自然排序：第 2 章排在第 10 章前面；文件夹在前。 */
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const order = (a: TreeNode, b: TreeNode) => (a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === 'dir' ? -1 : 1)

export async function scanFolder(dir: FileSystemDirectoryHandle, stopped: () => boolean = () => false, limits = LIMITS): Promise<Scan> {
  let files = 0
  let entries = 0
  let truncated = false
  const walk = async (d: FileSystemDirectoryHandle, path: string, depth: number): Promise<TreeNode[]> => {
    const out: TreeNode[] = []
    const dirs: FileSystemDirectoryHandle[] = []
    try {
      for await (const h of d.values()) {
        if (stopped()) return out
        if (++entries > limits.entries || files >= limits.files) {
          truncated = true
          break
        }
        if (h.kind === 'directory') {
          if (!SKIP(h.name)) dirs.push(h)
        } else if (isMarkdown(h.name) && !h.name.startsWith('.')) {
          files++
          out.push({ kind: 'file', name: h.name, path: path + h.name, handle: h })
        }
      }
    } catch {
      // 没有权限读的子文件夹跳过，不影响其余部分。
      if (!depth) throw new Error(msg('读不到这个文件夹'))
    }
    if (depth >= limits.depth) {
      truncated ||= dirs.length > 0
      return out.sort(order)
    }
    // 先列完上层再往下走：文件太多时，离根目录近的优先。
    for (const h of dirs) {
      const children = await walk(h, `${path}${h.name}/`, depth + 1)
      // 不含 Markdown 的文件夹不显示。
      if (children.length) out.push({ kind: 'dir', name: h.name, path: path + h.name, children })
    }
    return out.sort(order)
  }
  const children = await walk(dir, '', 0)
  return { root: { kind: 'dir', name: dir.name, path: '', children }, files, truncated }
}

/** 按文件名或路径筛选；空格分开的几个词都要出现。 */
export function filterTree(root: DirNode, query: string): DirNode {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return root
  const pick = (d: DirNode): DirNode => ({
    ...d,
    children: d.children.flatMap((n): TreeNode[] => {
      if (n.kind === 'file') return words.every((w) => n.path.toLowerCase().includes(w)) ? [n] : []
      const next = pick(n)
      return next.children.length ? [next] : []
    }),
  })
  return pick(root)
}

export function countFiles(d: DirNode): number {
  return d.children.reduce((n, c) => n + (c.kind === 'file' ? 1 : countFiles(c)), 0)
}
