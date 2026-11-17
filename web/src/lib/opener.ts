/**
 * The inbox's trial decryption in a worker (opener.worker.ts), so a long scan doesn't hold up the screen. Falls back
 * to the main thread if the worker can't start or fails: slower and a bit choppy, but the same result
 */
import { openNote, type MessageOpener } from '@swaptoad/sdk'
import type { Note } from '@swaptoad/sdk'

let worker: Worker | null = null
let broken = false
let seq = 0
const waiting = new Map<number, { ok: (n: (Note | null)[]) => void; fail: (e: Error) => void }>()

function start(): Worker | null {
  if (broken) return null
  if (worker) return worker
  try {
    worker = new Worker(new URL('./opener.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; notes?: (Note | null)[]; error?: string }>) => {
      const w = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      if (!w) return
      if (e.data.notes) w.ok(e.data.notes)
      else w.fail(new Error(e.data.error ?? 'the worker failed'))
    }
    worker.onerror = () => {
      broken = true
      worker?.terminate()
      worker = null
      for (const w of waiting.values()) w.fail(new Error('the worker stopped'))
      waiting.clear()
    }
    return worker
  } catch {
    broken = true
    return null
  }
}

const here: MessageOpener = async (messages, keys) => messages.map((m) => openNote(m, keys))

export const workerOpener: MessageOpener = async (messages, keys) => {
  const w = start()
  if (!w) return here(messages, keys)
  const id = ++seq
  try {
    return await new Promise<(Note | null)[]>((ok, fail) => {
      waiting.set(id, { ok, fail })
      w.postMessage({ id, messages, keys })
    })
  } catch {
    return here(messages, keys)
  }
}
