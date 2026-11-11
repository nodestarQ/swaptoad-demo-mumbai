/**
 * Foil shaders for the cards. Raw WebGL, no library.
 *
 *   layout: the Ultra Foil card layout (name bar, text box, border ring), a holo sheet across the card.
 *   art:    the Full Art foil. Reads the artwork, leaves dark tones matte and foils the rest with rainbow bands
 *           that follow the art's contours, a relief sheen from the image's own edges, and glitter.
 *
 * Browsers cap live WebGL contexts at around 16, and a binder can show dozens of foil cards. So there is one
 * hidden GL canvas: each frame it renders every visible target at that target's size and copies the result
 * into the target's own 2d canvas. Layout targets say where they sit on their card, so the pattern runs across
 * the card as one sheet.
 *
 * A target only redraws when the tilt moved, it changed size or its art arrived, so a still card costs nothing.
 *
 * No WebGL: holo() hides its canvas and the CSS foil underneath stays.
 */
import { tiltNow } from './tilt'

const VERT = `
attribute vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }
`

// highp where the GPU has it: phone GPUs really run mediump at ~3 digits, and hash() multiplies into the
// ten-thousands, so sparkles and noise came out as different patterns than on a desktop
const COMMON = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 res;     // target size in device px
uniform vec2 off;     // target top-left on the card, card px
uniform vec2 size;    // target size, card px
uniform vec2 card;    // card size, card px
uniform vec2 tilt;    // -1..1
uniform float seed;

float hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7)) + seed * 17.0) * 43758.5453); }
float noise(vec2 q) {
  vec2 i = floor(q), f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// thin-film colours: a hue wheel. b sets how pastel
vec3 film(float h, float b) { return b + (1.0 - b) * cos(6.2832 * (h + vec3(0.0, 0.33, 0.67))); }
// a point on the card in card px, and 0..1 across the card
vec2 cardPx() { return off + vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / res * size; }
// one sparkle per cell, each lights up at its own angle
float sparkle(vec2 px, float cellPx, float sharp) {
  vec2 cell = floor(px / cellPx);
  float r = hash(cell);
  vec2 d = fract(px / cellPx) - (0.25 + 0.5 * vec2(r, fract(r * 7.13)));
  float facing = pow(max(0.0, sin(r * 40.0 + tilt.x * 9.0 - tilt.y * 7.0)), sharp);
  return facing * smoothstep(0.22, 0.0, length(d));
}
`

const LAYOUT = `${COMMON}
void main() {
  vec2 px = cardPx();
  vec2 uv = px / card;
  vec2 light = vec2(0.5, 0.4) + tilt * 0.6;
  float angle = dot(uv - 0.5, vec2(0.8, 0.6));
  float wobble = noise(uv * vec2(3.0, 4.0) + seed) * 0.35;
  vec3 col = film(angle * 1.6 + tilt.x * 0.9 + tilt.y * 0.6 + wobble, 0.68);

  // fine diffraction lines, like a printed hologram
  col += (sin((px.x - px.y) * 2.2 + tilt.x * 10.0)) * 0.04;

  float d = distance(uv * vec2(1.0, card.y / card.x), light * vec2(1.0, card.y / card.x));
  col += vec3(1.0, 0.98, 0.92) * exp(-d * d * 9.0) * 0.55;
  col += sparkle(px, 5.0, 24.0) * 0.9;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

const ART = `${COMMON}
uniform sampler2D art;
uniform vec2 texel;   // one texel of the art, in uv

float lum(vec2 uv) { return dot(texture2D(art, uv).rgb, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 px = cardPx();
  vec2 uv = px / card;
  vec3 base = texture2D(art, uv).rgb;
  float l = dot(base, vec3(0.299, 0.587, 0.114));
  float lean = min(1.0, length(tilt));

  // the threshold: shadows and outlines stay matte, mid and light tones take the foil
  float foil = smoothstep(0.6, 0.8, l);

  // relief from the art's own edges, lit from where the card tilts
  vec2 e = texel * 2.0;
  float gx = lum(uv + vec2(e.x, 0.0)) - lum(uv - vec2(e.x, 0.0));
  float gy = lum(uv + vec2(0.0, e.y)) - lum(uv - vec2(0.0, e.y));
  vec3 n = normalize(vec3(-gx * 4.0, gy * 4.0, 1.0));
  vec3 L = normalize(vec3(tilt.x * 1.2, -tilt.y * 1.2, 1.0));
  // only edges catch the light: flat areas would all light up at once when the card lies flat
  float edge = smoothstep(0.02, 0.12, length(vec2(gx, gy)));
  float spec = pow(max(0.0, dot(reflect(-L, n), vec3(0.0, 0.0, 1.0))), 40.0) * edge;
  float rim = pow(1.0 - n.z, 0.6) * (0.5 + 0.5 * dot(normalize(n.xy + 1e-4), normalize(tilt + 1e-4)));

  // prism bands that follow the art's brightness contours, sliding as the card turns
  float h = l * 2.4 + dot(uv - 0.5, vec2(0.6, 0.8)) * 1.2 + tilt.x * 0.9 - tilt.y * 0.6
          + noise(uv * 6.0 + seed) * 0.25;
  vec3 prism = film(h, 0.6);

  // metallic: keep the art's shading, tint it with the prism, push the lights up
  vec3 metal = base * 0.62 + prism * 0.42 + vec3(0.04);
  float strength = 0.35 + lean * 0.6;
  vec3 col = mix(base, metal, foil * strength);

  // light: a broad sweep that follows the tilt, sharp highlights on edges, fine glitter
  vec2 light = vec2(0.5, 0.35) + tilt * 0.7;
  float d = distance(uv * vec2(1.0, card.y / card.x), light * vec2(1.0, card.y / card.x));
  col += foil * exp(-d * d * 7.0) * (0.18 + lean * 0.22);
  col += foil * (spec * 0.7 + rim * 0.25) * prism;
  col += foil * sparkle(px, 3.0, 30.0) * 0.8;
  col += foil * sparkle(px + 1.5, 7.0, 60.0) * vec3(1.0, 0.95, 0.85);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

export type HoloOpts = {
  /** varies noise and sparkles per card */
  seed: number
  /** set for the Full Art shader: the art to foil */
  art?: string
}

type Prog = { prog: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> }
type Tex = { tex: WebGLTexture | null; w: number; h: number; ready: boolean; users: number }

type Target = {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  face: HTMLElement
  seed: number
  art?: string
  visible: boolean
  /** needs a redraw even if the tilt stands still */
  dirty: boolean
  off: [number, number]
  size: [number, number]
  card: [number, number]
}

let gl: WebGLRenderingContext | null | undefined
let glc: HTMLCanvasElement
let layoutProg: Prog
let artProg: Prog
const textures = new Map<string, Tex>()
const targets = new Set<Target>()
let running = false
let lastTilt = { x: NaN, y: NaN }
const UNIFORMS = ['res', 'off', 'size', 'card', 'tilt', 'seed', 'art', 'texel']
const KEEP_TEXTURES = 10

function setup(): WebGLRenderingContext | null {
  glc = document.createElement('canvas')
  const g = glc.getContext('webgl', { premultipliedAlpha: false, antialias: false })
  if (!g) return null
  const shader = (type: number, src: string) => {
    const s = g.createShader(type)!
    g.shaderSource(s, src)
    g.compileShader(s)
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? 'holo shader')
    return s
  }
  const program = (frag: string): Prog => {
    const prog = g.createProgram()!
    g.attachShader(prog, shader(g.VERTEX_SHADER, VERT))
    g.attachShader(prog, shader(g.FRAGMENT_SHADER, frag))
    g.bindAttribLocation(prog, 0, 'p')
    g.linkProgram(prog)
    if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(prog) ?? 'holo link')
    const loc: Prog['loc'] = {}
    for (const u of UNIFORMS) loc[u] = g.getUniformLocation(prog, u)
    return { prog, loc }
  }
  layoutProg = program(LAYOUT)
  artProg = program(ART)
  const buf = g.createBuffer()
  g.bindBuffer(g.ARRAY_BUFFER, buf)
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW)
  g.enableVertexAttribArray(0)
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0)
  glc.addEventListener('webglcontextlost', () => {
    gl = null
    for (const t of targets) t.canvas.style.visibility = 'hidden'
  })
  return g
}

function texture(src: string): Tex {
  let t = textures.get(src)
  if (t) {
    t.users++
    return t
  }
  const g = gl!
  t = { tex: g.createTexture(), w: 1, h: 1, ready: false, users: 1 }
  textures.set(src, t)
  const img = new Image()
  img.decoding = 'async'
  img.onload = () => {
    if (!gl || !t!.tex) return
    gl.bindTexture(gl.TEXTURE_2D, t!.tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img)
    // the art is not a power of two: no mipmaps, clamp at the edges
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    t!.w = img.naturalWidth
    t!.h = img.naturalHeight
    t!.ready = true
    for (const x of targets) if (x.art === src) x.dirty = true
  }
  img.src = src
  return t
}

/** drop textures nobody shows, oldest first, once there are more than a handful */
function letGo(src: string) {
  const t = textures.get(src)
  if (t) t.users--
  if (textures.size <= KEEP_TEXTURES) return
  for (const [k, v] of textures) {
    if (v.users > 0) continue
    gl?.deleteTexture(v.tex)
    textures.delete(k)
    if (textures.size <= KEEP_TEXTURES) break
  }
}

/** where the target sits on its card, in layout px (ignores the 3D lean, which getBoundingClientRect would not) */
function measure(t: Target) {
  let x = 0
  let y = 0
  let el: HTMLElement | null = t.canvas
  while (el && el !== t.face) {
    x += el.offsetLeft
    y += el.offsetTop
    el = el.offsetParent as HTMLElement | null
  }
  t.off = [x, y]
  t.size = [t.canvas.clientWidth, t.canvas.clientHeight]
  t.card = [t.face.clientWidth, t.face.clientHeight]
  const dpr = Math.min(2, devicePixelRatio || 1)
  t.canvas.width = Math.max(1, Math.round(t.size[0] * dpr))
  t.canvas.height = Math.max(1, Math.round(t.size[1] * dpr))
  // resizing a canvas clears it
  t.dirty = true
}

function draw() {
  if (!gl || targets.size === 0) {
    running = false
    return
  }
  const tilt = tiltNow()
  const moved = Math.abs(tilt.x - lastTilt.x) > 0.001 || Math.abs(tilt.y - lastTilt.y) > 0.001 || Number.isNaN(lastTilt.x)
  lastTilt = { ...tilt }
  let current: Prog | null = null
  for (const t of targets) {
    if (!t.visible || (!moved && !t.dirty)) continue
    const tex = t.art ? textures.get(t.art) : undefined
    // until the art is in, the plain img and the CSS foil underneath show through the blank canvas
    if (t.art && !tex?.ready) continue
    const p = t.art ? artProg : layoutProg
    if (p !== current) {
      gl.useProgram(p.prog)
      current = p
    }
    const w = t.canvas.width
    const h = t.canvas.height
    if (glc.width < w || glc.height < h) {
      glc.width = Math.max(glc.width, w)
      glc.height = Math.max(glc.height, h)
    }
    gl.viewport(0, 0, w, h)
    gl.uniform2f(p.loc.res, w, h)
    gl.uniform2f(p.loc.off, t.off[0], t.off[1])
    gl.uniform2f(p.loc.size, t.size[0], t.size[1])
    gl.uniform2f(p.loc.card, t.card[0], t.card[1])
    gl.uniform2f(p.loc.tilt, tilt.x, tilt.y)
    gl.uniform1f(p.loc.seed, t.seed)
    if (tex) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex.tex)
      gl.uniform1i(p.loc.art, 0)
      gl.uniform2f(p.loc.texel, 1 / tex.w, 1 / tex.h)
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    // the viewport sits in the bottom-left corner of the GL canvas
    t.ctx.drawImage(glc, 0, glc.height - h, w, h, 0, 0, w, h)
    t.dirty = false
  }
  requestAnimationFrame(draw)
}

/** Svelte action for a canvas inside a card's .face */
export function holo(canvas: HTMLCanvasElement, opts: HoloOpts) {
  if (gl === undefined) {
    try {
      gl = setup()
    } catch (e) {
      console.warn(e)
      gl = null
    }
  }
  const face = canvas.closest('.face') as HTMLElement | null
  const ctx = canvas.getContext('2d')
  if (!gl || !face || !ctx) {
    canvas.style.visibility = 'hidden'
    return {}
  }

  const t: Target = {
    canvas,
    ctx,
    face,
    seed: (opts.seed % 997) / 997,
    art: opts.art,
    visible: false,
    dirty: true,
    off: [0, 0],
    size: [0, 0],
    card: [1, 1],
  }
  if (t.art) texture(t.art)
  measure(t)
  targets.add(t)

  const io = new IntersectionObserver(([e]) => {
    t.visible = e.isIntersecting
    if (t.visible) t.dirty = true
  })
  io.observe(canvas)
  const ro = new ResizeObserver(() => measure(t))
  ro.observe(canvas)
  ro.observe(face)

  if (!running) {
    running = true
    requestAnimationFrame(draw)
  }

  return {
    update(o: HoloOpts) {
      t.seed = (o.seed % 997) / 997
      if (o.art !== t.art) {
        if (o.art) texture(o.art)
        if (t.art) letGo(t.art)
        t.art = o.art
        ctx.clearRect(0, 0, canvas.width, canvas.height)
      }
      t.dirty = true
    },
    destroy() {
      targets.delete(t)
      io.disconnect()
      ro.disconnect()
      if (t.art) letGo(t.art)
    },
  }
}
