<script lang="ts">
  import Icon from './Icon.svelte'
  import { RARITY, artOf, cardOf } from '../lib/pool'
  import { hold, release, track } from '../lib/tilt'
  import { holo } from '../lib/holo'
  import { t } from '../lib/i18n.svelte'

  let {
    id,
    w = 130,
    selected = false,
    dim = false,
    locked = false,
    tilt = 0,
    onclick,
  }: {
    /** the ERC721 token id */
    id: number
    w?: number
    selected?: boolean
    dim?: boolean
    /** swaptoad lock: the card sits in an open offer */
    locked?: boolean
    tilt?: number
    onclick?: () => void
  } = $props()

  const def = $derived(cardOf(id))
  const meta = $derived(RARITY[def.rarity])
  const no = $derived(String(def.id).padStart(3, '0'))
  // below these widths the text would be a smudge, so the frame drops it
  const showName = $derived(w >= 84)
  const showBox = $derived(w >= 140)
  // big cards lean in 3D and can be tilted with a finger
  const big = $derived(w >= 180)
  // ultra foil draws its layout with the holo shader, the CSS gradient underneath is the fallback
  const ultra = $derived(def.variant === 'ultra')

  let dragFrom: { x: number; y: number } | null = null
  let dragged = false

  function steer(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    hold(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1)
  }
  function down(e: PointerEvent) {
    if (!big) return
    dragFrom = { x: e.clientX, y: e.clientY }
    dragged = false
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    steer(e)
  }
  function move(e: PointerEvent) {
    if (!dragFrom) return
    if (Math.hypot(e.clientX - dragFrom.x, e.clientY - dragFrom.y) > 8) dragged = true
    steer(e)
  }
  function up() {
    if (!dragFrom) return
    dragFrom = null
    release()
  }
  // a drag is not a tap: keep it from flipping the card or opening it
  function swallow(e: MouseEvent) {
    if (dragged) {
      e.stopPropagation()
      e.preventDefault()
      dragged = false
    }
  }
</script>

<svelte:element
  this={onclick ? 'button' : 'div'}
  class="tc v-{def.variant}"
  class:sel={selected}
  class:dim
  class:big
  style="--w:{w}px; --rar:{meta.color}; --tilt:{tilt}deg"
  {onclick}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onclickcapture={swallow}
  use:track
  role={onclick ? 'button' : undefined}
  type={onclick ? 'button' : undefined}
>
  <div class="face">
    <img
      class="art"
      src={artOf(def.id, w <= 150)}
      srcset="{artOf(def.id, true)} 300w, {artOf(def.id)} 720w"
      sizes="{w}px"
      alt={def.name}
      loading="lazy"
      decoding="async"
      draggable="false"
    />
    {#if def.variant !== 'standard'}<i class="foil"></i><i class="foil2"></i><i class="glare"></i><i class="streak"></i>{/if}
    <!-- full art: the shader foils the art itself, matte in the dark tones. Covers the CSS foil once it draws -->
    {#if def.variant === 'fullart'}<canvas class="artgl" use:holo={{ seed: id, art: artOf(def.id, w <= 150) }}></canvas>{/if}

    {#if def.variant !== 'fullart'}
      <div class="frame">
        {#if ultra}<span class="ring"><canvas class="holo" use:holo={{ seed: id }}></canvas></span>{/if}
        <div class="plate top">
          {#if ultra}<canvas class="holo" use:holo={{ seed: id }}></canvas>{/if}
          {#if showName}<span class="nm">{def.name}</span>{/if}
          <span class="gem"></span>
        </div>
        {#if showBox}
          <div class="plate box">
            {#if ultra}<canvas class="holo" use:holo={{ seed: id }}></canvas>{/if}
            <p class="sub">{t(def.subtitle)}</p>
            <div class="foot mono">
              <span>{no}/032 · {meta.label[0]}</span>
              <span>#{String(id).padStart(4, '0')}</span>
            </div>
          </div>
        {/if}
      </div>
    {/if}

    {#if locked}<span class="lk">{t('on offer')}</span>{/if}
  </div>
  {#if selected}<span class="tick"><Icon n="check" size={15} w={3} /></span>{/if}
</svelte:element>

<style>
  .tc {
    --r: calc(var(--w) * 0.055);
    --line: max(1.5px, calc(var(--w) * 0.012));
    position: relative;
    display: block;
    width: var(--w);
    aspect-ratio: 63 / 88;
    flex: 0 0 auto;
    padding: 0;
    background: var(--ink);
    border: 2.5px solid var(--ink);
    border-radius: var(--r);
    /*
     * every card leans with the tilt (a finger dragging a big card, the mouse on a laptop), its shadow falls the other way.
     * Small cards lean less so they stay clear of their neighbours in a grid. --lift and --press are the
     * selected and pressed states, folded into the one transform so the lean never drops out.
     */
    --lean: 12deg;
    --lift: 0px;
    --press: 0px;
    --sh: 3px;
    text-align: left;
    transform: rotate(var(--tilt)) translate(var(--press), calc(var(--press) + var(--lift)));
    box-shadow: calc(var(--sh) - var(--tx, 0) * var(--sh) * 2.5) calc(var(--sh) + var(--ty, 0) * var(--sh) * 2.5) 0
      var(--ink);
    /* no transition on transform: the tilt updates every frame and a transition would drag behind it */
    transition: filter 160ms ease;
  }
  /* on screen (lib/tilt.ts sets data-live): the 3D lean. Off screen cards stay flat, so a list of a thousand
     cards doesn't turn into a thousand GPU layers */
  .tc:global([data-live]) {
    transform: perspective(700px) rotate(var(--tilt)) translate(var(--press), calc(var(--press) + var(--lift)))
      rotateY(calc(var(--tx, 0) * var(--lean))) rotateX(calc(var(--ty, 0) * var(--lean) * -1));
    will-change: transform;
  }
  button.tc:active {
    --press: 2px;
    --sh: 1px;
  }
  .tc.dim {
    filter: saturate(0.25) opacity(0.5);
  }
  .tc.sel {
    --lift: -4px;
    box-shadow:
      0 0 0 3px var(--color-toad),
      calc(3px - var(--tx, 0) * 7px) calc(3px + var(--ty, 0) * 7px) 0 var(--ink);
  }

  .face {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: calc(var(--r) - 2px);
    /* keeps the foil blend modes inside the card */
    isolation: isolate;
    /* Safari skips the rounded clip for children on their own GPU layer (the foil sheets, the shader canvas),
       so their square corners poke out. A mask makes it clip them properly */
    -webkit-mask-image: -webkit-radial-gradient(white, black);
    mask-image: radial-gradient(white, black);
  }
  /* big cards lean further, and a finger on them steers the tilt instead of scrolling */
  .tc.big {
    --lean: 20deg;
    touch-action: none;
    /* a finger resting on text (the "on offer" pill, the subtitle) would start a text selection or the long-press
       menu, and the browser cancels the drag for it */
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  button.tc.big:active {
    --press: 0px;
    --sh: 3px;
  }

  .art {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    user-select: none;
    -webkit-user-drag: none;
  }

  /*
   * foil: rainbow sheets over the artwork that slide as the card tilts. The frame sits on top, so only the art
   * shines. Each sheet is three cards wide and moves with transform, which the GPU does without repainting.
   * Moving background-position instead repainted every blend layer every frame.
   */
  .foil,
  .foil2,
  .glare,
  .streak {
    position: absolute;
    inset: -100%;
    pointer-events: none;
    will-change: transform, opacity;
  }
  .foil {
    background:
      repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.07) 0 1px, transparent 1px 3px),
      repeating-linear-gradient(
        115deg,
        hsl(330 100% 72%) 0%,
        hsl(45 100% 70%) 8%,
        hsl(140 90% 68%) 16%,
        hsl(195 100% 70%) 24%,
        hsl(265 100% 76%) 32%,
        hsl(330 100% 72%) 40%
      );
    transform: translate3d(calc(var(--tx, 0) * -30%), calc(var(--ty, 0) * -30%), 0);
    mix-blend-mode: overlay;
    /* shines more the further the card leans */
    opacity: calc(0.45 + var(--tm, 0) * 0.35);
  }
  /* second, finer rainbow running the other way: color-dodge makes it read as metal, the filter keeps it from bleaching */
  .foil2 {
    background: repeating-linear-gradient(
      65deg,
      hsl(200 100% 60%) 0%,
      hsl(290 100% 65%) 6.67%,
      hsl(350 100% 62%) 13.33%,
      hsl(50 100% 58%) 20%,
      hsl(130 90% 55%) 26.67%,
      hsl(200 100% 60%) 33.33%
    );
    transform: translate3d(calc(var(--tx, 0) * 30%), calc(var(--ty, 0) * 30%), 0);
    mix-blend-mode: color-dodge;
    filter: brightness(0.4) contrast(2) saturate(1.8);
    opacity: calc(0.15 + var(--tm, 0) * 0.4);
  }
  .glare {
    background: radial-gradient(
      circle at 50% 46.7%,
      rgba(255, 255, 255, 0.95),
      rgba(255, 255, 255, 0.25) 11%,
      transparent 24%
    );
    transform: translate3d(calc(var(--tx, 0) * 23%), calc(var(--ty, 0) * 23%), 0);
    mix-blend-mode: overlay;
    opacity: calc(0.45 + var(--tm, 0) * 0.45);
  }
  /* a streak of light that slides across as the card turns */
  .streak {
    background: linear-gradient(
      105deg,
      transparent 38%,
      rgba(255, 255, 255, 0.7) 48%,
      rgba(255, 255, 255, 0.9) 50%,
      rgba(255, 255, 255, 0.7) 52%,
      transparent 62%
    );
    transform: translate3d(calc(var(--tx, 0) * -33%), 0, 0);
    mix-blend-mode: soft-light;
    opacity: calc(0.25 + var(--tm, 0) * 0.75);
  }
  .v-ultra .foil {
    opacity: calc(0.6 + var(--tm, 0) * 0.3);
  }
  .v-ultra .foil2 {
    opacity: calc(0.25 + var(--tm, 0) * 0.45);
  }

  /* the card layout over the art */
  .frame {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: calc(var(--w) * 0.04);
    pointer-events: none;
    /* thin cream border inside the black edge, like a printed card */
    box-shadow: inset 0 0 0 calc(var(--w) * 0.022) #fff8ec;
    border-radius: inherit;
  }
  .plate {
    position: relative;
    overflow: hidden;
    background: #fff8ec;
    border: var(--line) solid var(--ink);
    color: var(--ink);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 0.35em;
    min-height: calc(var(--w) * 0.12);
    padding: calc(var(--w) * 0.018) calc(var(--w) * 0.04);
    border-radius: 999px;
    box-shadow: 0 calc(var(--w) * 0.012) 0 rgba(36, 27, 18, 0.35);
  }
  .nm {
    flex: 1;
    min-width: 0;
    font-family: var(--font-display);
    font-weight: 600;
    font-size: calc(var(--w) * 0.074);
    line-height: 1.1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .gem {
    width: calc(var(--w) * 0.07);
    height: calc(var(--w) * 0.07);
    flex: 0 0 auto;
    margin-left: auto;
    border-radius: 999px;
    background: var(--rar);
    border: var(--line) solid var(--ink);
  }
  .box {
    padding: calc(var(--w) * 0.03) calc(var(--w) * 0.045) calc(var(--w) * 0.025);
    border-radius: calc(var(--w) * 0.04);
    background: rgba(255, 248, 236, 0.94);
  }
  .sub {
    margin: 0 0 0.35em;
    font-size: calc(var(--w) * 0.052);
    font-style: italic;
    font-weight: 600;
    line-height: 1.25;
  }
  .foot {
    display: flex;
    justify-content: space-between;
    gap: 0.4em;
    font-size: calc(var(--w) * 0.042);
    line-height: 1;
    opacity: 0.7;
    white-space: nowrap;
  }

  /* ultra foil: the layout itself turns into rainbow foil on top of the foiled art */
  .v-ultra .plate {
    /* same Safari clip fix as .face, for the holo canvas. Only here: the mask also cuts off the plate's shadow */
    -webkit-mask-image: -webkit-radial-gradient(white, black);
    mask-image: radial-gradient(white, black);
    background-image: linear-gradient(
      115deg,
      #ffb3d6 0%,
      #ffe873 17%,
      #9bf5bb 34%,
      #9ddcff 51%,
      #d0b3ff 68%,
      #ffb3d6 85%,
      #ffe873 100%
    );
    background-size: 300% 300%;
  }
  .v-ultra .frame {
    box-shadow: inset 0 0 0 calc(var(--w) * 0.022) #ffe9a8;
  }
  .artgl {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  /* shader canvases sit behind the text */
  .holo {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 0;
  }
  .plate > :not(.holo) {
    position: relative;
    z-index: 1;
  }
  /* the border ring: a full-card canvas masked down to the strip inside the black edge */
  .ring {
    position: absolute;
    inset: 0;
    padding: calc(var(--w) * 0.022);
    border-radius: inherit;
    -webkit-mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    mask-composite: exclude;
  }

  .lk {
    position: absolute;
    pointer-events: none;
    top: 50%;
    left: 50%;
    translate: -50% -50%;
    padding: 0.2em 0.55em;
    font-family: var(--font-display);
    font-size: max(8px, calc(var(--w) * 0.075));
    letter-spacing: 0.08em;
    text-transform: uppercase;
    line-height: 1;
    white-space: nowrap;
    color: #fff;
    background: var(--color-pink);
    border: 1.5px solid var(--ink);
    border-radius: 999px;
  }

  .tick {
    position: absolute;
    top: -9px;
    right: -9px;
    width: 26px;
    height: 26px;
    display: grid;
    place-items: center;
    border-radius: 999px;
    background: var(--color-toad);
    color: #fff;
    border: 2.5px solid var(--ink);
    font-size: 14px;
    font-weight: 800;
  }
</style>
