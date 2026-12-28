/**
 * 给密钥加密后再存。加密用的钥匙由浏览器生成，不可导出，单独放在 IndexedDB 里，
 * 所以只翻看扩展的设置文件看不到密钥。防不住已经能控制这台电脑的程序。
 */
export interface Sealed {
  iv: string
  data: string
}

/** 单独一个库：主库的结构不用变，退回旧版本也能照常打开草稿。 */
export const SECRETS_DB = 'quokkadown-secrets'
const STORE = 'keys'
const ID = 'main'

const wait = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

/** 取出钥匙；create 为真时，没有就新建一把。 */
async function cryptoKey(create: boolean): Promise<CryptoKey | null> {
  const req = indexedDB.open(SECRETS_DB, 1)
  req.onupgradeneeded = () => void req.result.createObjectStore(STORE)
  const db = await wait(req)
  try {
    const old = await wait<CryptoKey | undefined>(db.transaction(STORE).objectStore(STORE).get(ID))
    if (old || !create) return old ?? null
    const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    // 两个标签页同时来建时，以先存进去的为准。
    const tx = db.transaction(STORE, 'readwrite')
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    const store = tx.objectStore(STORE)
    let key = made
    const first = store.get(ID)
    first.onsuccess = () => {
      if (first.result) key = first.result
      else store.put(made, ID)
    }
    await done
    return key
  } finally {
    db.close()
  }
}

const toBase64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''))
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export async function seal(value: unknown): Promise<Sealed> {
  const key = (await cryptoKey(true))!
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)))
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }
}

/** 解不开时返回 null，例如浏览器数据被清理过，钥匙没了。 */
export async function unseal(sealed: Sealed): Promise<unknown> {
  try {
    const key = await cryptoKey(false)
    if (!key) return null
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.data))))
  } catch {
    return null
  }
}
