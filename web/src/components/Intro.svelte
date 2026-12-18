<script lang="ts">
  /**
   * The short tour, once per phone (see lib/intro.svelte.ts). Four steps, Skip on every one. The point is the
   * badges: they're how a player gets back to the next pack.
   */
  import { badgeById, weeklyBadge, weekOf } from '@swaptoad/sdk'
  import { go } from '../lib/router.svelte'
  import { FLIES } from '../lib/store.svelte'
  import { markIntroSeen } from '../lib/intro.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  const week = weeklyBadge(weekOf(Date.now()))
  // `Get a "Burner Wallet" card` -> Burner Wallet
  const weekly = /"(.+)"/.exec(week.goal)?.[1] ?? 'this week’s toad'

  // First swap
  const FIRST = badgeById(7)?.flies ?? 15

  // derived: switching the language on the Me tab redraws the tour
  const steps = $derived([
    {
      art: ['🎴'],
      title: t('rip packs'),
      text: t('each pack costs {price} flies and contains a random toad plus {refund} flies.', { price: FLIES.pack, refund: FLIES.refund }),
    },
    {
      art: ['🐸', '⇄', '🐸'],
      title: t('swap toads'),
      text: t('trade toads with anyone you like and nobody watching the chain can tell who ended up with what.'),
    },
    {
      art: ['🔁', '🃏', '💎', '🌈'],
      title: t('farm badges'),
      text: t('every toad that’s ever been in your binder counts, even the ones you traded away. your first swap alone pays {n} flies, which is another pack.', { n: FIRST }),
    },
    {
      art: ['✨', '🐸', '✨'],
      title: t('toad of the week'),
      text: t('this week it’s {toad}, so grab one for {n} more flies. your phone does the proving, so the server never gets to see your binder.', { toad: weekly, n: week.flies }),
    },
  ])

  let i = $state(0)
  const last = $derived(i === steps.length - 1)
  let next: HTMLButtonElement | undefined = $state()

  function close(to?: string) {
    markIntroSeen()
    if (to) go(to)
  }

  function step(d: number) {
    const n = Math.min(steps.length - 1, Math.max(0, i + d))
    if (n !== i) buzz(6)
    i = n
  }

  // a swipe moves a step too
  let x0: number | null = null
  const down = (e: PointerEvent) => (x0 = e.clientX)
  function up(e: PointerEvent) {
    if (x0 === null) return
    const dx = e.clientX - x0
    x0 = null
    if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1)
  }

  $effect(() => {
    next?.focus()
  })
</script>

<svelte:window onkeydown={(e) => (e.key === 'Escape' ? close() : e.key === 'ArrowRight' ? step(1) : e.key === 'ArrowLeft' ? step(-1) : null)} />

<div class="veil a-pop" role="dialog" aria-modal="true" aria-labelledby="intro-title">
  <div class="card panel" onpointerdown={down} onpointerup={up} role="presentation">
    <button class="skip" onclick={() => close()}>{t('skip')}</button>

    {#key i}
      <div class="body a-pop">
        <div class="art" aria-hidden="true">
          {#each steps[i].art as a, k (k)}<span style="--k:{k}">{a}</span>{/each}
        </div>
        <h2 id="intro-title">{steps[i].title}</h2>
        <p>{steps[i].text}</p>
      </div>
    {/key}

    <div class="dots" role="tablist" aria-label={t('steps')}>
      {#each steps as s, k (k)}
        <button role="tab" aria-selected={k === i} aria-label={s.title} class:on={k === i} onclick={() => (i = k)}></button>
      {/each}
    </div>

    <div class="acts">
      {#if last}
        <button class="btn btn-lg btn-go" bind:this={next} onclick={() => close('/badges')}>{t('show me 🏅')}</button>
        <button class="btn btn-ghost" onclick={() => close()}>{t('later')}</button>
      {:else}
        <button class="btn btn-lg btn-go" bind:this={next} onclick={() => step(1)}>{t('next')}</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .veil {
    position: absolute;
    inset: 0;
    z-index: 80;
    display: grid;
    place-items: center;
    padding: calc(var(--safe-t) + 1rem) 1rem calc(var(--safe-b) + 1rem);
    background: rgba(36, 27, 18, 0.55);
    overflow-y: auto;
  }
  .card {
    position: relative;
    width: 100%;
    max-width: 24rem;
    padding: 1.4rem 1.2rem 1.2rem;
    background: var(--color-paper);
    touch-action: pan-y;
  }
  .skip {
    position: absolute;
    top: 0.6rem;
    right: 0.7rem;
    padding: 0.35rem 0.6rem;
    font-size: 0.85rem;
    font-weight: 800;
    color: var(--color-ink-2);
    background: none;
    border: 0;
  }
  .body {
    display: grid;
    justify-items: center;
    text-align: center;
    min-height: 15rem;
    align-content: start;
  }
  .art {
    display: flex;
    gap: 0.3rem;
    margin: 0.8rem 0 0.6rem;
    font-size: 2.6rem;
    line-height: 1;
  }
  .art span {
    animation: bob 2.4s ease-in-out infinite;
    animation-delay: calc(var(--k) * 160ms);
  }
  h2 {
    margin: 0.4rem 0 0.5rem;
    font-family: var(--font-display);
    font-size: 1.45rem;
  }
  p {
    margin: 0;
    max-width: 19rem;
    font-size: 0.95rem;
    line-height: 1.4;
    color: var(--color-ink-2);
  }
  .dots {
    display: flex;
    justify-content: center;
    gap: 0.45rem;
    margin: 1rem 0;
  }
  .dots button {
    width: 0.6rem;
    height: 0.6rem;
    padding: 0;
    background: var(--color-paper-2);
    border: 2px solid var(--ink);
    border-radius: 999px;
    transition: width 200ms ease;
  }
  .dots button.on {
    width: 1.5rem;
    background: var(--color-toad);
  }
  .acts {
    display: grid;
    gap: 0.4rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .art span {
      animation: none;
    }
  }
</style>
