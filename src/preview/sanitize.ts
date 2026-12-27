/** 清洗文档自带的 HTML。 */
import DOMPurify from 'dompurify'

const STYLES = new Set(['color', 'background-color', 'text-align', 'width', 'height', 'max-width', 'font-weight', 'font-style', 'text-decoration', 'vertical-align', 'border', 'border-collapse', 'padding'])

let purify: typeof DOMPurify | null = null

function setup() {
  const p = DOMPurify(window)
  p.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName === 'style') {
      // 只留排版类属性。position、z-index 之类可以用来伪造界面，url() 可以外连。
      data.attrValue = data.attrValue
        .split(';')
        .map((d) => d.split(/:(.*)/s))
        .filter(([k, v]) => k && v && STYLES.has(k.trim().toLowerCase()) && !/url|expression|var\(|\\/i.test(v))
        .map(([k, v]) => `${k.trim()}: ${v.trim()}`)
        .join('; ')
      if (!data.attrValue) data.keepAttr = false
    }
    // 加前缀，避免和界面自身的 id 冲突。
    if ((data.attrName === 'id' || data.attrName === 'name') && node.nodeName !== 'INPUT') data.attrValue = 'u-' + data.attrValue
  })
  p.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'IMG' && node.hasAttribute('src')) {
      node.setAttribute('data-src', node.getAttribute('src')!)
      node.removeAttribute('src')
      node.removeAttribute('srcset')
    }
    if (node.nodeName === 'INPUT' && node.getAttribute('type') !== 'checkbox') node.remove()
  })
  return p
}

export function sanitize(html: string): DocumentFragment {
  purify ??= setup()
  return purify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true, svg: false, mathMl: false },
    FORBID_TAGS: ['style', 'form', 'textarea', 'select', 'option', 'dialog', 'audio', 'video', 'source', 'track', 'iframe', 'object', 'embed', 'base', 'link', 'meta'],
    FORBID_ATTR: ['srcset', 'action', 'formaction', 'ping', 'autofocus', 'contenteditable', 'draggable', 'background', 'poster'],
    ADD_ATTR: ['data-src', 'data-math', 'data-offset', 'data-task', 'data-l', 'data-fn', 'data-heading', 'data-toc', 'data-copy', 'data-diagram', 'align'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file):|data:image\/|blob:|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  }) as unknown as DocumentFragment
}

let svgPurify: typeof DOMPurify | null = null

/** 图表的 SVG。Mermaid 自己已经转义过，这里再过一遍：只留图形和文字，不许引用外部资源。 */
export function sanitizeSvg(svg: string): SVGSVGElement | null {
  if (!svgPurify) {
    svgPurify = DOMPurify(window)
    svgPurify.addHook('uponSanitizeAttribute', (node, data) => {
      const local = data.attrValue.trim().startsWith('#')
      if (/^(xlink:)?href$/.test(data.attrName)) data.keepAttr = node.nodeName.toLowerCase() === 'a' ? /^(https?:|mailto:|#|[^:]*$)/i.test(data.attrValue.trim()) : local
      else if (/url\((?!\s*["']?#)/i.test(data.attrValue)) data.keepAttr = false
    })
  }
  const box = svgPurify.sanitize(svg, { RETURN_DOM_FRAGMENT: true, USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['style', 'foreignObject', 'image', 'use', 'animate', 'set'], ADD_ATTR: ['dominant-baseline'] }) as unknown as DocumentFragment
  return box.querySelector('svg')
}
