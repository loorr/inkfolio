import { parentPort, workerData } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

globalThis.process = Object.create(process, { [Symbol.toStringTag]: { value: 'browser' } })
const { href, origin, dist } = workerData
const target = new EventTarget()
globalThis.self = globalThis
globalThis.onmessage = null
globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, Array.isArray(transfer) ? transfer : transfer?.transfer)
globalThis.addEventListener = target.addEventListener.bind(target)
globalThis.removeEventListener = target.removeEventListener.bind(target)
globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input)
  const path = url.startsWith(origin) ? join(dist, decodeURIComponent(new URL(url).pathname)) : fileURLToPath(url)
  return new Response(readFileSync(path), { headers: { 'content-type': path.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream' } })
}
const early = []
let live = false
const deliver = (data) => {
  const e = Object.assign(new Event('message'), { data })
  globalThis.onmessage?.(e)
  target.dispatchEvent(e)
}
parentPort.on('message', (data) => (live ? deliver(data) : early.push(data)))
await import(href)
live = true
early.forEach(deliver)
