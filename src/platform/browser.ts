/** 正在哪个浏览器里运行。界面上的名称和步骤跟着变；其他 Chromium 浏览器按 Chrome 处理。 */
import { msg } from './i18n'
export interface Browser {
  name: string
  /** 应用程序的全名，在系统的“打开方式”里显示 */
  app: string
  exe: string
  folder: string
  extensions: string
  /** 扩展详情页里那个开关的名称 */
  fileSwitch: string
  /** 从哪个版本起自带翻译 */
  translator: number
  /** 自带翻译的模型是谁提供的 */
  model: string
}

const CHROME: Browser = {
  name: 'Chrome', app: 'Google Chrome', exe: 'chrome.exe', folder: 'C:\\Program Files\\Google\\Chrome\\Application',
  extensions: 'chrome://extensions/', fileSwitch: msg('允许访问文件网址'), translator: 138, model: msg('谷歌提供的模型'),
}
const EDGE: Browser = {
  name: 'Edge', app: 'Microsoft Edge', exe: 'msedge.exe', folder: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application',
  extensions: 'edge://extensions/', fileSwitch: msg('允许访问文件 URL'), translator: 148, model: msg('浏览器内置的模型'),
}

export const detect = (userAgent: string): Browser => (/\bEdg\//.test(userAgent) ? EDGE : CHROME)
export const BROWSER = detect(globalThis.navigator?.userAgent ?? '')
