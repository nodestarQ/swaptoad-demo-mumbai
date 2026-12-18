<script lang="ts">
  import type { Snippet } from 'svelte'
  import { fade } from 'svelte/transition'
  import Card from './Card.svelte'
  import Icon from './Icon.svelte'
  import { hold, motionAvailable, recenterMotion, release, startMotion, stopMotion, track } from '../lib/tilt'
  import { RARITY, VARIANT, cardOf } from '../lib/pool'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // the card alone on the screen. swipe: a finger anywhere steers the tilt, not only on the card. motion: the
  // phone's sensor does, see lib/tilt.ts. A toggle switches between them where there is a sensor. Either way a tap
  // on the card flips it
  let {
    id,
    onclose,
    back,
  }: {
    id: number
    onclose: () => void
    /** what the card shows when flipped (the card view's private note). Without it: the card's details, same look */
    back?: Snippet
  } = $props()

  let box = $state<HTMLElement>()
  let cardEl = $state<HTMLElement>()
  let flipped = $state(false)
  const def = $derived(cardOf(id))
  /** where the finger went down, to tell a tap from a drag */
  let from: { x: number; y: number } | null = null
  let w = $state(260)
  let mode = $state<'touch' | 'motion'>('touch')
  let failed = $state(false)
  // the toggle only where a sensor sends something (iOS: where the browser can ask for it)
  let canMotion = $state(false)
  motionAvailable().then((ok) => (canMotion = ok))

  /** a tap on the toggle: iOS shows its permission prompt only from a tap like this one */
  async function setMode(next: 'touch' | 'motion') {
    if (next === mode) return
    buzz(8)
    if (next === 'motion') {
      mode = 'motion'
      failed = !(await startMotion())
      if (failed) mode = 'touch'
    } else {
      stopMotion()
      mode = 'touch'
    }
  }

  /** over the phone frame, not inside the page: the page slides in with a transform, which traps position: fixed */
  function portal(node: HTMLElement) {
    ;(document.querySelector('.phone') ?? document.body).appendChild(node)
    return { destroy: () => node.remove() }
  }

  $effect(() => {
    // as big as the screen allows, with room for the back button and the hint
    const r = box!.getBoundingClientRect()
    w = Math.floor(Math.min(r.width - 48, ((r.height - 190) * 63) / 88, 420))
    // leaving: the sensor off and the cards flat again, whichever mode it was in
    return () => stopMotion()
  })

  function steer(e: PointerEvent) {
    if (mode !== 'touch') return
    const r = box!.getBoundingClientRect()
    // a finger halfway to the edge is a full lean: the whole screen is the handle, a short drag does a lot
    hold(((e.clientX - r.left) / r.width) * 4 - 2, ((e.clientY - r.top) / r.height) * 4 - 2)
  }
  function down(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return
    from = { x: e.clientX, y: e.clientY }
    box!.setPointerCapture(e.pointerId)
    steer(e)
  }
  function move(e: PointerEvent) {
    if (box!.hasPointerCapture(e.pointerId)) steer(e)
  }
  function up(e: PointerEvent) {
    if (mode === 'touch') release()
    // a tap, not a drag, and on the card: flip it
    const tap = from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 10
    from = null
    if (!tap || e.type !== 'pointerup' || !cardEl) return
    const r = cardEl.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return
    flipped = !flipped
    buzz(10)
  }

  function close() {
    buzz(8)
    onclose()
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} />

<div
  class="focus"
  bind:this={box}
  use:portal
  transition:fade={{ duration: 160 }}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  role="dialog"
  tabindex="-1"
  aria-label={t('card close up')}
>
  <button class="bk" onclick={close} aria-label={t('back')}><Icon n="left" size={22} w={2.6} /></button>

  <!-- the front leans by itself (Card.svelte). The back has no lean of its own, so while flipped the whole card leans -->
  <div class="card" class:on={flipped} style="width:{w}px" bind:this={cardEl} use:track>
    <div class="lean">
      <div class="inner">
        <div class="face front"><Card {id} {w} /></div>
        <div class="face rear">
          {#if back}
            {@render back()}
          {:else}
            <div class="info">
              <p class="label">{t('swaptoad card')}</p>
              <p class="nm">{def.name}</p>
              <dl>
                <div><dt>{t('design')}</dt><dd class="mono">{String(def.id).padStart(3, '0')}/032</dd></div>
                <div><dt>{t('rarity')}</dt><dd>{t(RARITY[def.rarity].label)}</dd></div>
                <div><dt>{t('variant')}</dt><dd>{t(VARIANT[def.variant].label)} · {t('{serial} of {of}', { serial: def.serial, of: def.of })}</dd></div>
                <div><dt>{t('token')}</dt><dd class="mono">Swaptoad #{id}</dd></div>
              </dl>
              <p class="warn">“{t(def.subtitle)}”</p>
            </div>
          {/if}
          <i class="glare"></i>
        </div>
      </div>
    </div>
  </div>

  <div class="hint">
    {#if canMotion}
      <div class="modes" role="radiogroup" aria-label={t('how to tilt')}>
        <button role="radio" aria-checked={mode === 'touch'} class:on={mode === 'touch'} onclick={() => setMode('touch')}>
          <Icon n="hand" size={15} /> {t('swipe')}
        </button>
        <button role="radio" aria-checked={mode === 'motion'} class:on={mode === 'motion'} onclick={() => setMode('motion')}>
          <Icon n="tilt" size={15} /> {t('motion')}
        </button>
      </div>
    {/if}
    {#if failed}
      <p>{t("This phone didn't let us read its motion sensor.")}</p>
    {:else if mode === 'touch'}
      <p>{t('drag anywhere to tilt it, tap the card to flip it')}</p>
    {:else}
      <p>
        {t('tilt your phone, tap the card to flip it')} ·
        <button class="re" onclick={() => { recenterMotion(); buzz(10) }}>{t('hold it like this')}</button>
      </p>
    {/if}
  </div>
</div>

<style>
  .focus {
    position: absolute;
    inset: 0;
    z-index: 90;
    display: grid;
    place-items: center;
    grid-template-rows: 1fr auto;
    padding: 4.5rem 1.5rem 2rem;
    /* the card view's own paper, so both sides look as they do there */
    background: var(--color-paper);
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  /* the card only shows, the whole screen takes the finger. The flip is the card view's */
  .card {
    position: relative;
    aspect-ratio: 63 / 88;
    perspective: 1100px;
    pointer-events: none;
  }
  .inner {
    position: absolute;
    inset: 0;
    transform-style: preserve-3d;
    /* symmetric, so the half turn is at exactly half the time: that's when the sides swap, see below */
    transition: transform 520ms cubic-bezier(0.45, 0, 0.55, 1);
  }
  .card.on .inner {
    transform: rotateY(180deg);
  }
  .face {
    position: absolute;
    inset: 0;
    backface-visibility: hidden;
    -webkit-backface-visibility: hidden;
  }
  .rear {
    transform: rotateY(180deg);
    overflow: hidden;
    border-radius: 13px;
    /* the shadow falls away from the lean, as the front's does */
    box-shadow: calc(3px - var(--tx, 0) * 7px) calc(3px + var(--ty, 0) * 7px) 0 var(--ink);
  }
  /*
   * backface-visibility alone isn't enough: the front card leans on a GPU layer of its own, and Chrome draws that
   * through the turned away face, a light card behind the note. So each side also hides at the half turn
   */
  .rear,
  .card.on .front {
    visibility: hidden;
  }
  .card.on .rear {
    visibility: visible;
  }
  /* the side coming in shows a little before the half turn, the one going out hides a little after: edge on, the
     overlap can't be seen, a frame with neither side would flicker */
  .card.on .rear,
  .card:not(.on) .front {
    transition: visibility 0s 245ms;
  }
  .card.on .front,
  .card:not(.on) .rear {
    transition: visibility 0s 275ms;
  }
  /* flipped: the lean the front does itself, here for the whole card. Card.svelte's numbers */
  .card.on:global([data-live]) .lean {
    transform: rotateY(calc(var(--tx, 0) * 20deg)) rotateX(calc(var(--ty, 0) * -20deg));
  }
  .lean {
    position: absolute;
    inset: 0;
    transform-style: preserve-3d;
    transition: transform 120ms linear;
  }
  /* light on the back that moves with the lean, so it doesn't feel dead */
  .glare {
    position: absolute;
    inset: -60%;
    background: radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.16), transparent 32%);
    transform: translate(calc(var(--tx, 0) * 25%), calc(var(--ty, 0) * 25%));
    pointer-events: none;
  }
  /* the card's details, made like the card view's private note */
  .info {
    height: 100%;
    padding: 1rem 0.9rem;
    background: var(--ink);
    color: #fff8ec;
    border: 2.5px solid var(--ink);
    text-align: left;
  }
  .info .label {
    margin: 0 0 0.4rem;
    color: var(--color-toad-lite);
  }
  .nm {
    margin: 0 0 0.9rem;
    font-family: var(--font-display);
    font-size: 1.2rem;
  }
  dl {
    margin: 0;
    display: grid;
    gap: 0.5rem;
  }
  dt {
    font-size: 0.6rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.55;
  }
  dd {
    margin: 0;
    font-size: 0.8rem;
  }
  .warn {
    margin: 0.9rem 0 0;
    font-size: 0.7rem;
    font-style: italic;
    opacity: 0.6;
  }
  .bk {
    position: absolute;
    top: 1rem;
    left: 1rem;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--ink);
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 50%;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .hint {
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    color: var(--color-ink-3);
    font-size: 0.85rem;
    text-align: center;
  }
  .hint p {
    margin: 0;
  }
  /* swipe or motion, one pill with two halves */
  .modes {
    display: inline-flex;
    padding: 3px;
    background: #fff;
    border: 2px solid var(--ink);
    border-radius: 999px;
    box-shadow: 2px 2px 0 var(--ink);
  }
  .modes button {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.25rem 0.75rem;
    font-size: 0.8rem;
    color: var(--color-ink-2);
    background: none;
    border: 0;
    border-radius: 999px;
    transition:
      background 160ms ease,
      color 160ms ease;
  }
  .modes button.on {
    color: #fff8ec;
    background: var(--ink);
  }
  .re {
    padding: 0;
    font: inherit;
    color: var(--color-toad-deep);
    text-decoration: underline;
    background: none;
    border: 0;
  }
</style>
