import { beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_CONFIG } from '../src/translate/config'
import { needsConsent, receiverOf, setConsent } from '../src/translate/consent'

let data: Record<string, unknown>
beforeEach(() => {
  data = {}
  vi.stubGlobal('chrome', { storage: { local: { get: async (k: string) => ({ [k]: data[k] }), set: async (v: object) => void Object.assign(data, v) } } })
})
const google = { ...DEFAULT_CONFIG, service: 'google' as const, google: { key: 'k' } }
const llm = (baseUrl: string) => ({ ...DEFAULT_CONFIG, service: 'llm' as const, llm: { ...DEFAULT_CONFIG.llm, baseUrl, model: 'm' } })

test('本机处理的不用问：自带的翻译、没填密钥时的替代、本机模型', async () => {
  expect(await needsConsent(DEFAULT_CONFIG)).toBe(false)
  expect(await needsConsent({ ...google, google: { key: '' } })).toBe(false)
  for (const u of ['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:8080']) expect(await needsConsent(llm(u)), u).toBe(false)
  expect(receiverOf(llm('不是网址'))).toBeNull()
})
test('内网和像本机的域名也要问', async () => {
  for (const u of ['http://192.168.1.5/v1', 'https://localhost.example.com/v1', 'https://api.deepseek.com']) expect(await needsConsent(llm(u)), u).toBe(true)
})
test('按接收方记录，可以撤回；记录损坏时重新询问', async () => {
  await setConsent(receiverOf(google)!, true)
  expect(await needsConsent(google)).toBe(false)
  const a = llm('https://api.deepseek.com/v1')
  expect(await needsConsent(a)).toBe(true)
  await setConsent(receiverOf(a)!, true)
  expect(await needsConsent(llm('https://api.deepseek.com/beta'))).toBe(false)
  expect(await needsConsent(llm('https://other.test/v1'))).toBe(true)
  await setConsent(receiverOf(google)!, false)
  expect([await needsConsent(google), await needsConsent(a)]).toEqual([true, false])
  data.sendConsent = 'x'
  expect(await needsConsent(a)).toBe(true)
})
