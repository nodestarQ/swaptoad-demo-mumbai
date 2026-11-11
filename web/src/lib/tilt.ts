/**
 * Card tilt as CSS variables: --tx left/right and --ty forward/back, both -1..1, and --tm how far it leans at all,
 * 0..1. A finger dragging a big card steers it with hold() until release(), on a laptop the mouse does. The values
 * go only on the elements that ask with use:track and are on screen: writing them on <html> made the browser
 * restyle the whole page every frame. The holo shader reads the same numbers through tiltNow().
 *
 * The phone's motion sensor drives it only when asked, from the card view's tilt button (startMotion): browsers
 * want a tap before they hand it out, iOS asks the user, and plenty of laptops say they have one but send nothing.
 */
// share of the way to the target per frame: snappy, but no jumps
const FOLLOW = 0.35

let target = { x: 0, y: 0 }
let now = { x: 0, y: 0 }
const tracked = new Map<HTMLElement, boolean>() // element -> on screen
let io: IntersectionObserver | null = null
let started = false
let held = false

const clamp = (v: number) => Math.max(-1, Math.min(1, v))

export const tiltNow = () => now

function onPointer(e: PointerEvent) {
  if (e.pointerType !== 'mouse' || held) return
  target = { x: clamp((e.clientX / innerWidth) * 2 - 1), y: clamp((e.clientY / innerHeight) * 2 - 1) }
}

function frame() {
  const dx = target.x - now.x
  const dy = target.y - now.y
  if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
    now = { x: now.x + dx * FOLLOW, y: now.y + dy * FOLLOW }
    for (const [el, visible] of tracked) if (visible) paint(el)
  }
  requestAnimationFrame(frame)
}

function paint(el: HTMLElement) {
  el.style.setProperty('--tx', now.x.toFixed(3))
  el.style.setProperty('--ty', now.y.toFixed(3))
  el.style.setProperty('--tm', Math.min(1, Math.hypot(now.x, now.y)).toFixed(3))
}

/** Svelte action: this element gets --tx/--ty/--tm and data-live while it is on screen. Pass false to opt out */
export function track(el: HTMLElement, on = true) {
  io ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      const el = e.target as HTMLElement
      if (!tracked.has(el)) continue
      tracked.set(el, e.isIntersecting)
      // a data attribute, because Svelte rewrites the class attribute of its elements
      el.toggleAttribute('data-live', e.isIntersecting)
      if (e.isIntersecting) paint(el)
    }
  })
  const start = () => {
    tracked.set(el, false)
    io!.observe(el)
  }
  const stop = () => {
    tracked.delete(el)
    io!.unobserve(el)
    el.removeAttribute('data-live')
  }
  if (on) start()
  return {
    update(next = true) {
      if (next && !tracked.has(el)) start()
      if (!next && tracked.has(el)) stop()
    },
    destroy: stop,
  }
}

/** a finger on a card steers the tilt, x and y -1..1 */
export function hold(x: number, y: number) {
  held = true
  target = { x: clamp(x), y: clamp(y) }
}

/** let go: the card settles back flat */
export function release() {
  held = false
  target = { x: 0, y: 0 }
}

export function startTilt() {
  if (started || typeof window === 'undefined') return
  started = true
  addEventListener('pointermove', onPointer, { passive: true })
  requestAnimationFrame(frame)
}

// ---- the motion sensor, see startMotion

type Orientation = { beta: number | null; gamma: number | null }
type DOEStatic = { requestPermission?: () => Promise<'granted' | 'denied'> }

/** degrees of phone tilt for a full lean of the card */
const MOTION_RANGE = 22

let onMotion: ((e: Orientation) => void) | null = null
let base: { b: number; g: number } | null = null
let available: Promise<boolean> | null = null

const doe = () => (typeof window !== 'undefined' ? (window as unknown as { DeviceOrientationEvent?: DOEStatic }).DeviceOrientationEvent : undefined)

/**
 * can this device tilt cards with its motion sensor? A real reading within a second: yes. A reading of nulls: no,
 * that's a laptop saying it has the event but no sensor (desktop Chrome does that once). Nothing at all, where the
 * browser can ask for permission: yes, that's iOS, which sends nothing before the user agrees. Chrome has
 * requestPermission too nowadays, so that alone says nothing
 */
export function motionAvailable(): Promise<boolean> {
  available ??= new Promise((resolve) => {
    const D = doe()
    if (!D || !isSecureContext) return resolve(false)
    const done = (ok: boolean) => {
      clearTimeout(timer)
      removeEventListener('deviceorientation', probe)
      resolve(ok)
    }
    const probe = (e: Orientation) => done(e.beta != null && e.gamma != null)
    const timer = setTimeout(() => done(typeof D.requestPermission === 'function'), 1200)
    addEventListener('deviceorientation', probe)
  })
  return available
}

/**
 * the phone's tilt steers the cards until stopMotion. Call it from a tap: iOS shows its permission prompt only then.
 * The way the phone is held when it starts counts as flat. False: no sensor, or the user said no
 */
export async function startMotion(): Promise<boolean> {
  const D = doe()
  if (!D) return false
  if (typeof D.requestPermission === 'function') {
    try {
      if ((await D.requestPermission()) !== 'granted') return false
    } catch {
      return false
    }
  }
  stopMotion()
  base = null
  onMotion = (e) => {
    if (e.beta == null || e.gamma == null) return
    base ??= { b: e.beta, g: e.gamma }
    held = true
    target = { x: clamp((e.gamma - base.g) / MOTION_RANGE), y: clamp((e.beta - base.b) / MOTION_RANGE) }
  }
  addEventListener('deviceorientation', onMotion)
  return true
}

/** however the phone is held right now counts as flat */
export function recenterMotion() {
  base = null
}

export function stopMotion() {
  if (onMotion) removeEventListener('deviceorientation', onMotion)
  onMotion = null
  release()
}
