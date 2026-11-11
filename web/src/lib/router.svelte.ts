const read = () => {
  const h = location.hash.replace(/^#/, '')
  return h || '/'
}

export const R = $state({
  path: read(),
  dir: 1 as 1 | -1,
  depth: 0,
})

let ignore = false

window.addEventListener('hashchange', () => {
  if (ignore) {
    ignore = false
    return
  }
  R.dir = 1
  R.path = read()
})

export function go(path: string, opts: { replace?: boolean; back?: boolean } = {}) {
  if (path === R.path) return
  R.dir = opts.back ? -1 : 1
  R.depth = Math.max(0, R.depth + (opts.back ? -1 : opts.replace ? 0 : 1))
  R.path = path
  // replaceState fires no hashchange, so only a real hash assignment may set the ignore flag
  if (opts.replace) history.replaceState(null, '', `#${path}`)
  else {
    ignore = true
    location.hash = path
  }
}

export const back = (fallback = '/collection') => {
  if (R.depth > 0) {
    history.back()
    R.dir = -1
    R.depth--
  } else {
    go(fallback, { back: true })
  }
}

/** '/card/abc?x=1' -> ['card', 'abc'] */
export const seg = (p: string = R.path) => p.split('?')[0].split('/').filter(Boolean)
export const query = (k: string) => new URLSearchParams(R.path.split('?')[1] ?? '').get(k)
export const at = (root: string) => seg()[0] === root
