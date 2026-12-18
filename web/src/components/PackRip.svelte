<script lang="ts" module>
  import type { PackStep } from '@swaptoad/sdk'

  /** what the pack screen shows. join: the invite's first pack joins first. reveal: the card is ours */
  export type Stage = 'idle' | 'join' | PackStep | 'reveal'
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import Card from './Card.svelte'
  import Burst from './Burst.svelte'
  import { RARITY, VARIANT, cardOf, isShiny } from '../lib/pool'
  import { buzz } from '../lib/util'
  import { track } from '../lib/tilt'
  import { t } from '../lib/i18n.svelte'

  let {
    stage,
    tokenId = null,
    invite = false,
    canOpen = true,
    onopen,
    cta = '',
    top,
    below,
    after,
    cardW = 220,
  }: {
    stage: Stage
    /** the pulled card, needed from `reveal` on */
    tokenId?: number | null
    /** a join comes first, the bar plans for it */
    invite?: boolean
    canOpen?: boolean
    onopen: () => void
    /** the line under the idle pack */
    cta?: string
    /** above the pack while idle (the purse) */
    top?: Snippet
    /** under the idle pack (earn more flies) */
    below?: Snippet
    /** under the card once it's face up */
    after?: Snippet
    /** how wide the card is from the flip on, px. The pack lab's recording mode shows it as big as the screen allows */
    cardW?: number
  } = $props()

  // seconds each step usually takes, for the bar only. Unmeasured on most phones: the bar slows down towards the
  // end of a step instead of stopping, so a slow phone never sees it stuck or full too early
  const EST: Record<PackStep | 'join', number> = { join: 14, flies: 20, shop: 3, prove: 20, confirm: 14 }

  const LABEL: Record<PackStep | 'join', { title: string; sub: string }> = {
    join: { title: 'Joining the pond', sub: 'your invite turns into welcome flies' },
    flies: { title: 'Gathering your flies', sub: 'putting your flies into one note first' },
    shop: { title: 'Asking the shop for a toad', sub: 'a random card gets set aside for you' },
    prove: { title: 'Proving it on your phone', sub: 'a zk proof, so nobody sees what you pulled' },
    confirm: { title: 'Sealing it on chain', sub: 'waiting for the next block' },
  }
  // what the toad mutters while the proof grinds. LABEL and LINES are English keys, t() translates them at render
  const LINES = [
    'counting warts',
    'shuffling the pond',
    'whispering to the merkle tree',
    'checking nobody is looking',
    'licking the envelope',
    'hiding the evidence',
  ]

  const working = $derived(stage !== 'idle' && stage !== 'reveal')

  // the steps this pull goes through. `flies` only shows up when it happens
  let sawFlies = $state(false)
  const plan = $derived<(PackStep | 'join')[]>([
    ...(invite ? (['join'] as const) : []),
    ...(sawFlies ? (['flies'] as const) : []),
    'shop',
    'prove',
    'confirm',
  ])

  let now = $state(Date.now())
  let stepAt = $state(Date.now())
  let startAt = $state(Date.now())
  let shown = $state(0)

  let wasWorking = false
  $effect(() => {
    // a new step: restart its clock. The first step of a pull restarts the whole pull's clock too
    const s = stage
    const w = s !== 'idle' && s !== 'reveal'
    if (s === 'flies') sawFlies = true
    if (s === 'idle') {
      sawFlies = false
      shown = 0
    }
    stepAt = Date.now()
    now = stepAt
    if (w && !wasWorking) startAt = stepAt
    if (w) buzz(12)
    wasWorking = w
  })
  $effect(() => {
    if (!working) return
    const id = setInterval(() => (now = Date.now()), 100)
    return () => clearInterval(id)
  })

  // where the bar is: finished steps in full, the current one easing towards its end
  const progress = $derived.by(() => {
    if (stage === 'reveal') return 1
    if (!working) return 0
    const cur = stage as PackStep | 'join'
    const i = plan.indexOf(cur)
    const total = plan.reduce((n, s) => n + EST[s], 0)
    const done = plan.slice(0, Math.max(0, i)).reduce((n, s) => n + EST[s], 0)
    const secs = (now - stepAt) / 1000
    const within = EST[cur] * 0.92 * (1 - Math.exp(-secs / EST[cur]))
    return Math.min(0.97, (done + within) / total)
  })
  // never backwards, also when `flies` slips into the plan
  $effect(() => {
    if (progress > shown || stage === 'idle') shown = progress
  })

  const elapsed = $derived(Math.max(0, (now - startAt) / 1000))
  const label = $derived(working ? LABEL[stage as PackStep | 'join'] : null)
  const line = $derived(LINES[Math.floor((now - stepAt) / 2200) % LINES.length])
  const stepNo = $derived(working ? plan.indexOf(stage as PackStep | 'join') + 1 : 0)

  // ---- the reveal: the top tears off, the card rises face down, glows in its rarity, flips on a tap

  let rv = $state<'tear' | 'back' | 'flip' | 'front'>('tear')
  const def = $derived(tokenId != null ? cardOf(tokenId) : null)
  const rar = $derived(def ? RARITY[def.rarity] : null)
  const tier = $derived(def ? RARITY[def.rarity].order : 0)
  const shiny = $derived(def ? isShiny(def) || tier >= 2 : false)

  $effect(() => {
    if (stage !== 'reveal') {
      rv = 'tear'
      return
    }
    rv = 'tear'
    buzz([20, 40, 30])
    // then it waits for the tap: the flip is the player's moment
    const a = setTimeout(() => (rv = 'back'), 650)
    return () => clearTimeout(a)
  })

  // ---- the swipe: a finger across the pack cuts it open, like tearing the top off a real booster. A tap still works

  let box: HTMLDivElement | undefined = $state()
  let packEl: HTMLButtonElement | undefined = $state()
  /** the finger's last few points, in the box's pixels: the blade trail */
  let trail = $state<{ x: number; y: number; t: number }[]>([])
  /** the cut that opened it, drawn once on top */
  let cut = $state<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  let drag: { id: number; x0: number; y0: number; minX: number; maxX: number; from: { x: number; y: number } } | null = null
  // the click that follows a swipe isn't a second tap
  let swiped = false
  const armed = $derived(stage === 'idle' && canOpen)
  const TRAIL_MS = 160

  function at(e: PointerEvent) {
    const r = box!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() }
  }
  function sdown(e: PointerEvent) {
    if (!armed || !box) return
    const p = at(e)
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, minX: e.clientX, maxX: e.clientX, from: p }
    trail = [p]
  }
  function smove(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    drag.minX = Math.min(drag.minX, e.clientX)
    drag.maxX = Math.max(drag.maxX, e.clientX)
    // sideways: this is a swipe, keep the finger even when it leaves the pack
    if (Math.abs(e.clientX - drag.x0) > 10 && !box!.hasPointerCapture(e.pointerId)) box!.setPointerCapture(e.pointerId)
    const p = at(e)
    trail = [...trail.filter((q) => p.t - q.t < TRAIL_MS), p]
  }
  function sup(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    const d = drag
    drag = null
    const w = packEl?.getBoundingClientRect().width ?? 178
    const span = d.maxX - d.minX
    const dy = Math.abs(e.clientY - d.y0)
    // most of the way across and more sideways than up or down
    if (armed && span > w * 0.55 && dy < span * 0.7) {
      // the whole stroke, from where the finger came down
      const b = at(e)
      cut = { x1: d.from.x, y1: d.from.y, x2: b.x, y2: b.y }
      swiped = true
      buzz([8, 30, 18])
      onopen()
      setTimeout(() => (cut = null), 520)
      setTimeout(() => (swiped = false), 400)
    }
    setTimeout(() => (trail = []), 60)
  }
  const trailPts = $derived(trail.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '))

  // where the epic sparks rise from, along the bottom edge, and when
  const SPARKS = Array.from({ length: 12 }, (_, i) => ({ x: 6 + ((i * 37) % 88), d: (i * 173) % 1400, s: 0.6 + ((i * 7) % 5) / 10 }))

  function flip() {
    if (rv !== 'back') return
    rv = 'flip'
    setTimeout(() => {
      rv = 'front'
      buzz(shiny ? [40, 60, 120] : 30)
    }, 230)
  }
</script>

{#snippet sheet()}
  <span class="sheet">
    <span class="base"></span>
    <span class="crinkle"></span>
    <span class="foil"></span>
    <span class="foil2"></span>
    <span class="glare"></span>
    <span class="streak"></span>
    <span class="pillow"></span>
    <span class="seal t"></span>
    <span class="seal b"></span>
    <span class="mark"><img src="{import.meta.env.BASE_URL}warptoad.webp" alt="" draggable="false" /></span>
  </span>
{/snippet}

<div class="stage" style="--c:{rar?.color ?? 'var(--color-toad)'}; --p:{shown}">
  {#if stage !== 'reveal' || rv === 'tear'}
    <div class="wrap">
      {#if stage === 'idle' && top}{@render top()}{/if}

      <div
        class="packbox"
        class:hot={working}
        class:armed
        bind:this={box}
        onpointerdown={sdown}
        onpointermove={smove}
        onpointerup={sup}
        onpointercancel={() => ((drag = null), (trail = []))}
        role="presentation"
      >
        <span class="aura"></span>
        <button
          bind:this={packEl}
          class="pack"
          class:cutnow={!!cut}
          class:work={working}
          class:late={stage === 'confirm'}
          class:torn={stage === 'reveal'}
          onclick={() => swiped || onopen()}
          disabled={!canOpen || stage !== 'idle'}
          aria-label={t('open a pack')}
        >
          <span class="lean" use:track>
            <!-- the same foil twice, cut at the tear line: the top piece comes off on the reveal -->
            <span class="piece top">{@render sheet()}</span>
            <span class="piece rest">{@render sheet()}</span>
            <span class="tear"><i></i></span>
          </span>
        </button>
        {#if trail.length > 1}
          <svg class="blade" aria-hidden="true"><polyline points={trailPts} /></svg>
        {/if}
        {#if cut}
          <svg class="blade slash" aria-hidden="true"><line x1={cut.x1} y1={cut.y1} x2={cut.x2} y2={cut.y2} /></svg>
        {/if}
      </div>

      {#if working && label}
        <div class="progress" role="status" aria-live="polite">
          <div class="head">
            <b>{t(label.title)}</b>
            <span class="mono">{stepNo}/{plan.length}</span>
          </div>
          <div class="bar"><i style="width:{(shown * 100).toFixed(1)}%"></i></div>
          <p class="sub">
            {stage === 'prove' ? `${t(line)}…` : t(label.sub)}
            <span class="mono secs">{elapsed.toFixed(0)}s</span>
          </p>
          {#if elapsed > 25}
            <p class="hint">{t('Still going. The proof runs on your phone, keep this screen open.')}</p>
          {/if}
        </div>
      {:else if stage === 'idle'}
        <p class="cta">{cta}</p>
        {#if below}{@render below()}{/if}
      {/if}
    </div>
  {:else if def && rar}
    <div class="reveal" style="--cw:{cardW}px">
      {#if rv === 'front' && tier >= 1}<div class="rays" class:big={tier >= 2}></div>{/if}
      {#if rv === 'front'}
        <div class="flash"></div>
        <Burst emoji={shiny ? ['✨', '🌟', '💫', '🎉'] : ['✨', '💚']} n={shiny ? 24 : 14} />
      {/if}

      <div class="flipper" class:out={rv === 'flip'} class:in={rv === 'front'}>
        {#if rv === 'front'}
          <Card id={tokenId!} w={cardW} />
        {:else}
          <!-- the tell: an uncommon or better gives itself away before the flip. Light runs around the edge,
               rares throw beams from behind, epics shed sparks -->
          <div class="tell t{tier}">
            {#if tier >= 2}<span class="beams"></span>{/if}
            {#if tier >= 1}<span class="rim"></span>{/if}
            {#if tier >= 3}
              {#each SPARKS as k}<i class="spark" style="--x:{k.x}%; --d:{k.d}ms; --s:{k.s}"></i>{/each}
            {/if}
            <button class="back" onclick={flip} aria-label={t('flip the card')}>
              <span class="pattern"></span>
              <img src="{import.meta.env.BASE_URL}warptoad.webp" alt="" draggable="false" />
              {#if tier >= 1}<span class="sheen"></span>{/if}
            </button>
          </div>
        {/if}
      </div>

      {#if rv !== 'front'}
        <p class="tap">{t('tap to flip')}</p>
      {:else}
        <p class="rar">{t(rar.label)}{def.variant === 'standard' ? '' : ` · ${t(VARIANT[def.variant].label)}`}</p>
        <div class="after">{#if after}{@render after()}{/if}</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .stage {
    display: grid;
    place-items: center;
    min-height: 100%;
    padding-bottom: 2rem;
    text-align: center;
  }
  .wrap {
    display: grid;
    justify-items: center;
    gap: 1.1rem;
    width: 100%;
  }

  /* ---- the pack ---- */
  .packbox {
    position: relative;
    display: grid;
    place-items: center;
    padding: 1.4rem 2rem 0.6rem;
  }
  /* a sideways swipe is ours, up and down still scrolls */
  .packbox.armed {
    touch-action: pan-y;
  }
  /* the finger's trail, and the cut once it counts */
  .blade {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    z-index: 5;
  }
  .blade polyline,
  .blade line {
    fill: none;
    stroke: #fff;
    stroke-width: 6;
    stroke-linecap: round;
    stroke-linejoin: round;
    filter: drop-shadow(0 0 4px #fff) drop-shadow(0 0 10px var(--color-sun));
  }
  .slash line {
    stroke-width: 9;
    stroke-dasharray: 600;
    stroke-dashoffset: 600;
    animation: slash 480ms cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
  }
  @keyframes slash {
    40% {
      stroke-dashoffset: 0;
      opacity: 1;
    }
    to {
      stroke-dashoffset: 0;
      opacity: 0;
      stroke-width: 2;
    }
  }
  /* the cut lands: the pack jolts once, then the working jitter takes over. Doubled class: beats .pack.work */
  .pack.cutnow.cutnow {
    animation: cut-jolt 320ms ease-out;
  }
  @keyframes cut-jolt {
    30% {
      transform: translateX(-4px) rotate(-2deg) scale(1.03);
    }
    60% {
      transform: translateX(3px) rotate(1.2deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .slash line,
    .pack.cutnow.cutnow {
      animation: none;
    }
  }

  /* the glow behind it: faint while idle, it grows with the bar */
  .aura {
    position: absolute;
    inset: -10% -20%;
    background: radial-gradient(closest-side, rgba(255, 213, 90, 0.9), rgba(123, 224, 160, 0.6) 45%, rgba(123, 224, 160, 0) 75%);
    opacity: 0.3;
    transform: scale(0.85);
    transition:
      opacity 600ms ease,
      transform 600ms ease;
    pointer-events: none;
  }
  .hot .aura {
    opacity: calc(0.6 + var(--p) * 0.4);
    transform: scale(calc(0.95 + var(--p) * 0.5));
    animation: breathe 1.6s ease-in-out infinite;
  }
  @keyframes breathe {
    50% {
      filter: brightness(1.25);
    }
  }

  /*
   * a sealed foil booster: square corners, flat seals top and bottom, a pillow of metallic green with the
   * card foil's rainbow sheets on top. Those follow the tilt like on a card and drift on their own, since a phone
   * only tilts under a finger
   */
  .pack {
    --cut: 11%;
    position: relative;
    width: 178px;
    aspect-ratio: 0.64;
    padding: 0;
    border: 0;
    background: none;
    /* an ink outline that follows the zig zag teeth, then the hard shadow */
    filter: drop-shadow(0 -2px 0 var(--ink)) drop-shadow(0 2px 0 var(--ink)) drop-shadow(-2px 0 0 var(--ink))
      drop-shadow(2px 0 0 var(--ink)) drop-shadow(5px 5px 0 var(--ink));
    animation: bob 2.8s ease-in-out infinite;
    -webkit-tap-highlight-color: transparent;
  }
  .pack:disabled:not(.work):not(.torn) {
    filter: drop-shadow(0 -2px 0 var(--ink)) drop-shadow(0 2px 0 var(--ink)) drop-shadow(-2px 0 0 var(--ink))
      drop-shadow(2px 0 0 var(--ink)) drop-shadow(5px 5px 0 var(--ink)) grayscale(0.8);
    opacity: 0.55;
    animation: none;
  }
  .pack:active:not(:disabled) {
    transform: scale(0.97);
  }
  /* working: a steady jitter, harder once the tx is out */
  .pack.work {
    animation: jitter 380ms linear infinite;
  }
  .pack.late {
    animation-duration: 220ms;
  }
  @keyframes jitter {
    0%,
    100% {
      transform: translate(0, 0) rotate(0);
    }
    25% {
      transform: translate(-1.5px, 0.5px) rotate(-0.8deg);
    }
    50% {
      transform: translate(1px, -1px) rotate(0.6deg);
    }
    75% {
      transform: translate(1.5px, 0.5px) rotate(1deg);
    }
  }
  .lean {
    position: absolute;
    inset: 0;
    display: block;
  }
  .lean:global([data-live]) {
    transform: perspective(700px) rotateY(calc(var(--tx, 0) * 16deg)) rotateX(calc(var(--ty, 0) * -16deg));
    will-change: transform;
  }

  .piece {
    position: absolute;
    inset: 0;
    display: block;
  }
  .piece.top {
    clip-path: inset(0 0 calc(100% - var(--cut)) 0);
    transform-origin: 15% var(--cut);
  }
  .piece.rest {
    clip-path: inset(var(--cut) 0 0 0);
  }
  /* the foil itself */
  .sheet {
    position: absolute;
    inset: 0;
    display: block;
    overflow: hidden;
    border-radius: 3px;
    isolation: isolate;
    background: #1c7a43;
  }
  .sheet > :global(*) {
    position: absolute;
    pointer-events: none;
  }
  /* brushed metal: bright bands across a deep green, the way a foil wrapper catches light */
  .base {
    inset: 0;
    background: linear-gradient(
      100deg,
      #0e5630 0%,
      #1f8a4c 14%,
      #7fe6a8 24%,
      #2a9a58 32%,
      #12603a 50%,
      #2fa85f 66%,
      #b8f7d2 74%,
      #268f52 82%,
      #0e5630 100%
    );
  }
  /* the pillow: a sealed pouch bulges in the middle and falls off dark towards the sides */
  .pillow {
    inset: 0;
    background:
      radial-gradient(ellipse 60% 45% at 45% 45%, rgba(255, 255, 255, 0.22), transparent 70%),
      linear-gradient(90deg, rgba(0, 0, 0, 0.35), transparent 10%, transparent 88%, rgba(0, 0, 0, 0.4));
  }
  /* creases in the foil, faint */
  .crinkle {
    inset: 0;
    background:
      repeating-linear-gradient(78deg, rgba(255, 255, 255, 0.06) 0 1px, transparent 1px 11px),
      repeating-linear-gradient(-14deg, rgba(0, 0, 0, 0.06) 0 1px, transparent 1px 17px);
    mix-blend-mode: overlay;
  }
  .foil,
  .foil2,
  .glare,
  .streak {
    inset: -100%;
    will-change: transform, opacity;
    animation: drift 7s ease-in-out infinite alternate;
  }
  .work .foil,
  .work .foil2,
  .work .glare,
  .work .streak {
    animation-duration: 1.4s;
  }
  /* the card foil from Card.svelte, a little stronger: a booster is all foil */
  .foil {
    background:
      repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.08) 0 1px, transparent 1px 3px),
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
    opacity: calc(0.6 + var(--tm, 0) * 0.3);
  }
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
    opacity: calc(0.25 + var(--tm, 0) * 0.4);
    animation-direction: alternate-reverse;
  }
  .glare {
    background: radial-gradient(circle at 50% 46.7%, rgba(255, 255, 255, 0.95), rgba(255, 255, 255, 0.25) 11%, transparent 24%);
    transform: translate3d(calc(var(--tx, 0) * 23%), calc(var(--ty, 0) * 23%), 0);
    mix-blend-mode: overlay;
    opacity: calc(0.5 + var(--tm, 0) * 0.45);
  }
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
    opacity: calc(0.4 + var(--tm, 0) * 0.6);
  }
  /* `translate` and `transform` add up: the tilt keeps steering while this sways */
  @keyframes drift {
    from {
      translate: -9% -4%;
    }
    to {
      translate: 9% 4%;
    }
  }
  /* the heat seals: a flat pressed strip, a shade darker, with a fine line where the seal ends */
  .seal {
    left: 0;
    right: 0;
    height: 6%;
    background: linear-gradient(180deg, rgba(0, 0, 0, 0.22), rgba(0, 0, 0, 0.12));
  }
  .seal.t {
    top: 0;
    box-shadow: 0 1px 0 rgba(255, 255, 255, 0.35);
  }
  .seal.b {
    bottom: 0;
    box-shadow: 0 -1px 0 rgba(255, 255, 255, 0.35);
  }
  .mark {
    inset: 0;
    display: grid;
    place-items: center;
    line-height: 0;
  }
  .mark img {
    width: 124px;
    height: auto;
    aspect-ratio: 1;
    filter: drop-shadow(0 4px 0 rgba(0, 0, 0, 0.3));
  }

  /* the tear line: dashed while idle, cut open from the left as the bar fills */
  .tear {
    position: absolute;
    top: calc(var(--cut) - 7px);
    left: 0;
    right: 0;
    height: 14px;
    /* the glow stays on the pack */
    overflow: hidden;
    background: repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.7) 0 6px, transparent 6px 11px) center / 100% 2px
      no-repeat;
    z-index: 2;
  }
  .tear i {
    position: absolute;
    top: 4.5px;
    left: 0;
    height: 5px;
    width: calc(var(--p) * 100%);
    background: #fff;
    border-radius: 3px;
    box-shadow:
      0 0 8px #fff,
      0 0 16px var(--color-sun);
    transition: width 300ms linear;
  }
  .torn .tear {
    opacity: 0;
  }
  .torn {
    animation: none;
  }
  .torn .piece.top {
    animation: flap-off 600ms cubic-bezier(0.3, 0.6, 0.4, 1) forwards;
  }
  .torn .piece.rest {
    animation: body-drop 600ms 120ms ease-in forwards;
  }
  @keyframes flap-off {
    to {
      transform: translate(70px, -120px) rotate(38deg);
      opacity: 0;
    }
  }
  @keyframes body-drop {
    to {
      transform: translateY(40px) scale(0.92);
      opacity: 0;
    }
  }

  /* ---- progress ---- */
  .progress {
    width: min(100%, 17rem);
    padding: 0.75rem 0.9rem 0.7rem;
    text-align: left;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
    animation: pop-in 320ms cubic-bezier(0.2, 1.3, 0.4, 1) both;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 0.5rem;
  }
  .head b {
    font-family: var(--font-display);
    font-size: 1rem;
  }
  .head span {
    font-size: 0.7rem;
    color: var(--color-ink-3);
  }
  .bar {
    position: relative;
    height: 12px;
    margin: 0.5rem 0 0.4rem;
    overflow: hidden;
    background: var(--color-paper-2);
    border: 2px solid var(--ink);
    border-radius: 999px;
  }
  .bar i {
    position: absolute;
    inset: 0 auto 0 0;
    background: repeating-linear-gradient(
        -45deg,
        rgba(255, 255, 255, 0.35) 0 6px,
        transparent 6px 12px
      ),
      linear-gradient(90deg, var(--color-toad), var(--color-toad-lite));
    background-size:
      17px 17px,
      100% 100%;
    border-right: 2px solid var(--ink);
    transition: width 300ms linear;
    animation: stripes 700ms linear infinite;
  }
  @keyframes stripes {
    to {
      background-position:
        17px 0,
        0 0;
    }
  }
  .progress .sub {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .secs {
    flex: none;
    color: var(--color-ink-3);
  }
  .hint {
    margin: 0.45rem 0 0;
    font-size: 0.75rem;
    color: var(--color-toad-deep);
  }
  .cta {
    margin: 0;
    font-size: 0.9rem;
    color: var(--color-ink-2);
  }

  /* ---- reveal ---- */
  .reveal {
    position: relative;
    display: grid;
    justify-items: center;
    gap: 0.35rem;
    padding: 1rem 0;
    width: 100%;
  }
  .flipper {
    position: relative;
    z-index: 2;
    perspective: 900px;
    animation: rise-up 520ms cubic-bezier(0.2, 1.3, 0.35, 1) both;
  }
  .flipper.out .back {
    transform: rotateY(90deg) scale(1.05);
  }
  .flipper.in {
    animation: flip-in 380ms cubic-bezier(0.2, 1.4, 0.4, 1) both;
  }
  @keyframes rise-up {
    from {
      transform: translateY(90px) scale(0.75);
      opacity: 0;
    }
  }
  @keyframes flip-in {
    from {
      transform: perspective(900px) rotateY(-90deg) scale(1.05);
    }
  }

  .back {
    position: relative;
    display: grid;
    place-items: center;
    width: var(--cw, 220px);
    aspect-ratio: 63 / 88;
    padding: 0;
    overflow: hidden;
    border: 2.5px solid var(--ink);
    border-radius: 12px;
    /* almost midnight purple, far darker than the toad's cape */
    background: linear-gradient(160deg, #140726, #2a1248 50%, #140726);
    box-shadow: 4px 4px 0 var(--ink);
    transition: transform 230ms ease-in;
    animation: wobble 2.8s ease-in-out infinite;
  }
  .back img {
    position: relative;
    width: calc(var(--cw, 220px) * 0.44);
    height: calc(var(--cw, 220px) * 0.44);
    filter: drop-shadow(0 3px 0 rgba(0, 0, 0, 0.3));
  }
  .pattern {
    position: absolute;
    inset: 10px;
    border: 2px solid rgba(255, 255, 255, 0.5);
    border-radius: 8px;
    background: repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.08) 0 8px, transparent 8px 16px);
  }
  /* ---- the tell ---- */
  .tell {
    position: relative;
    isolation: isolate;
  }
  /* a comet of light that runs around the edge: a conic sweep behind the card, only its rim shows */
  .rim {
    position: absolute;
    inset: -5px;
    z-index: -1;
    border-radius: 16px;
    background: conic-gradient(
      from var(--spin),
      transparent 0 62%,
      color-mix(in srgb, var(--c) 60%, transparent) 72%,
      #fff 76%,
      var(--c) 79%,
      transparent 90%
    );
    filter: blur(3px);
    animation: orbit 6s linear infinite;
  }
  /* a softer, wider copy of the same light */
  .rim::after {
    content: '';
    position: absolute;
    inset: -8px;
    border-radius: 22px;
    background: inherit;
    filter: blur(14px);
    opacity: 0.8;
  }
  .t2 .rim {
    animation-duration: 5s;
  }
  /* epic: two comets chasing each other */
  .t3 .rim {
    background: repeating-conic-gradient(
      from var(--spin),
      transparent 0 26%,
      color-mix(in srgb, var(--c) 60%, transparent) 36%,
      #fff 40%,
      var(--c) 43%,
      transparent 50%
    );
    animation-duration: 8s;
  }
  @property --spin {
    syntax: '<angle>';
    inherits: false;
    initial-value: 0deg;
  }
  @keyframes orbit {
    to {
      --spin: 360deg;
    }
  }
  /* rare and up: light breaks out from behind the card */
  .beams {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 440px;
    height: 440px;
    translate: -50% -50%;
    z-index: -2;
    background: repeating-conic-gradient(from 0deg, var(--c) 0 5deg, transparent 5deg 20deg);
    -webkit-mask: radial-gradient(closest-side, #000 25%, transparent 80%);
    mask: radial-gradient(closest-side, #000 25%, transparent 80%);
    opacity: 0.3;
    animation:
      spin-slow 14s linear infinite,
      swell 2.2s ease-in-out infinite;
  }
  .t3 .beams {
    opacity: 0.45;
  }
  @keyframes swell {
    50% {
      scale: 1.12;
      filter: brightness(1.3);
    }
  }
  /* epic: sparks drifting up past the card */
  .spark {
    position: absolute;
    bottom: 4%;
    left: var(--x);
    z-index: 1;
    width: calc(6px * var(--s));
    height: calc(6px * var(--s));
    border-radius: 50%;
    background: #fff;
    box-shadow:
      0 0 4px 1px #fff,
      0 0 10px 3px var(--c);
    pointer-events: none;
    opacity: 0;
    animation: rise-spark 1.6s var(--d) ease-out infinite;
  }
  @keyframes rise-spark {
    0% {
      transform: translate(0, 0) scale(0.4);
      opacity: 0;
    }
    15% {
      opacity: 1;
    }
    100% {
      transform: translate(calc((var(--s) - 0.8) * 60px), -300px) scale(1);
      opacity: 0;
    }
  }
  /* on the back itself: the frame line takes the colour, a sheen in it sweeps across */
  .tell:not(.t0) .pattern {
    border-color: color-mix(in srgb, var(--c) 65%, #fff);
  }
  .sheen {
    position: absolute;
    inset: -20% -60%;
    background: linear-gradient(
      105deg,
      transparent 40%,
      color-mix(in srgb, var(--c) 45%, transparent) 47%,
      rgba(255, 255, 255, 0.55) 50%,
      color-mix(in srgb, var(--c) 45%, transparent) 53%,
      transparent 60%
    );
    mix-blend-mode: screen;
    pointer-events: none;
    animation: sheen 5s ease-in-out infinite;
  }
  .t3 .sheen {
    animation-duration: 3.8s;
  }
  @keyframes sheen {
    0%,
    30% {
      transform: translateX(-45%);
    }
    100% {
      transform: translateX(45%);
    }
  }
  .t3 .back {
    animation-duration: 2.2s;
  }
  @keyframes wobble {
    0%,
    100% {
      rotate: -1.2deg;
    }
    50% {
      rotate: 1.2deg;
    }
  }
  .tap {
    margin: 0.9rem 0 0;
    font-family: var(--font-display);
    font-size: 0.95rem;
    color: var(--color-ink-2);
    animation: bob 1.4s ease-in-out infinite;
  }

  .flash {
    position: absolute;
    inset: -20%;
    z-index: 3;
    background: radial-gradient(closest-side, #fff, color-mix(in srgb, var(--c) 60%, transparent) 60%, transparent);
    pointer-events: none;
    animation: flash 700ms ease-out forwards;
  }
  @keyframes flash {
    from {
      opacity: 0.95;
      transform: scale(0.4);
    }
    to {
      opacity: 0;
      transform: scale(1.3);
    }
  }
  .rays {
    position: absolute;
    /* behind the middle of the card */
    top: calc(1rem + var(--cw, 220px) * 44 / 63);
    left: 50%;
    width: calc(var(--cw, 220px) * 2.1);
    height: calc(var(--cw, 220px) * 2.1);
    translate: -50% -50%;
    background: repeating-conic-gradient(var(--c) 0 7deg, transparent 7deg 24deg);
    mask: radial-gradient(closest-side, #000 30%, transparent);
    opacity: 0.22;
    animation: spin-slow 18s linear infinite;
    z-index: 0;
    pointer-events: none;
  }
  .rays.big {
    opacity: 0.4;
    animation-duration: 9s;
  }
  .rar {
    position: relative;
    z-index: 2;
    margin: 0.9rem 0 0;
    font-family: var(--font-display);
    font-size: 1.05rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--c);
    -webkit-text-stroke: 0.6px var(--ink);
    animation: pop-in 360ms 120ms cubic-bezier(0.2, 1.3, 0.4, 1) both;
  }
  .after {
    position: relative;
    z-index: 2;
    display: grid;
    justify-items: center;
    gap: 0.35rem;
    animation: fade-up 420ms 320ms ease-out both;
  }
  @keyframes fade-up {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }
</style>
