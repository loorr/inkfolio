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
    ADD_ATTR: ['data-src', 'data-math', 'data-offset', 'data-task', 'data-l', 'data-fn', 'data-heading', 'data-toc', 'data-copy', 'align'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file):|data:image\/|blob:|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  }) as unknown as DocumentFragment
}
