<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import Icon from '../components/Icon.svelte'
  import CardFocus from '../components/CardFocus.svelte'
  import { CATALOGUE, DESIGNS, RARITY, SUPPLY, VARIANT, type Rarity, type Variant } from '../lib/pool'
  import { bigCardWidth, buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // staff/dev view of every design in every variant, straight from pool.ts. Needs no wallet and no chain

  let variant = $state<Variant>('standard')
  let rarity = $state<Rarity | 'all'>('all')
  /** index into `list` of the card being looked at, null for the grid */
  let open = $state<number | null>(null)
  /** the full size view of the card being looked at */
  let inspect = $state(false)

  const list = $derived(DESIGNS.filter((d) => rarity === 'all' || d.rarity === rarity))
  const shown = $derived(open === null ? null : list[open])
  const copies = $derived(
    shown ? CATALOGUE.filter((c) => c.id === shown.id && c.variant === variant).map((c) => c.tokenId) : [],
  )

  /** the first token id of a design in the chosen variant, which is all Card needs to draw it */
  const tokenOf = (design: number) => CATALOGUE.find((c) => c.id === design && c.variant === variant)!.tokenId

  function step(by: number) {
    if (open === null) return
    open = (open + by + list.length) % list.length
    buzz(8)
  }

  // a drag on the card itself tilts it, so only swipes beside it flip through
  let startX = NaN
  const down = (e: PointerEvent) => (startX = (e.target as Element).closest('.tc') ? NaN : e.clientX)
  const up = (e: PointerEvent) => {
    const dx = e.clientX - startX
    if (Number.isNaN(dx)) return
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1)
  }

  const big = bigCardWidth()
</script>

<Screen showBack backTo="/" title={t('All cards')} sub={t('{d} designs · {n} tokens', { d: DESIGNS.length, n: SUPPLY })}>
  <div class="filters no-bar">
    {#each Object.entries(VARIANT) as [k, v]}
      <button class="chip" class:on={variant === k} onclick={() => (variant = k as Variant)}>{t(v.label)}</button>
    {/each}
  </div>

  {#if shown}
    <div class="viewer" onpointerdown={down} onpointerup={up} role="presentation">
      <div class="nav">
        <button class="btn btn-sm rnd" onclick={() => step(-1)} aria-label={t('Previous')}><Icon n="left" size={20} /></button>
        <span class="mono pos">{open! + 1} / {list.length}</span>
        <button class="btn btn-sm rnd" onclick={() => step(1)} aria-label={t('Next card')}><Icon n="right" size={20} /></button>
      </div>
      {#key `${shown.id}-${variant}`}
        <div class="big"><Card id={tokenOf(shown.id)} w={big} onclick={() => { inspect = true; buzz(8) }} /></div>
      {/key}
      <h2>{shown.name}</h2>
      <p class="flav">“{t(shown.subtitle)}”</p>
      <div class="meta">
        <span class="chip" style="background:{RARITY[shown.rarity].color}; color:#fff">{t(RARITY[shown.rarity].label)}</span>
        <span class="chip mono">{String(shown.id).padStart(3, '0')}/032</span>
        <span class="chip">{copies.length} {t(VARIANT[variant].label)}</span>
        <span class="chip mono">#{copies[0]}{copies.length > 1 ? `–${copies[copies.length - 1]}` : ''}</span>
      </div>
      <p class="hint">{t('Tap the card to inspect it. Swipe beside it or use the arrows to flip through.')}</p>
      {#if inspect}<CardFocus id={tokenOf(shown.id)} onclose={() => (inspect = false)} />{/if}
      <button class="btn w" onclick={() => (open = null)}>{t('Back to all cards')}</button>
    </div>
  {:else}
    <div class="filters no-bar">
      <button class="chip" class:on={rarity === 'all'} onclick={() => (rarity = 'all')}>{t('All')}</button>
      {#each Object.entries(RARITY) as [k, r]}
        <button class="chip" class:on={rarity === k} onclick={() => (rarity = k as Rarity)}>
          <i class="dot" style="background:{r.color}"></i>{t(r.label)}
        </button>
      {/each}
    </div>

    <div class="grid">
      {#each list as d, i (d.id)}
        <Card id={tokenOf(d.id)} w={148} onclick={() => { buzz(8); open = i }} />
      {/each}
    </div>
  {/if}
</Screen>

<style>
  .filters {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    padding-bottom: 0.5rem;
    margin-bottom: 0.6rem;
  }
  .chip.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 999px;
    border: 1.5px solid var(--ink);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 1rem 0.6rem;
    justify-items: center;
    padding-bottom: 2rem;
  }
  .viewer {
    display: grid;
    justify-items: center;
    gap: 0.6rem;
    padding-bottom: 2rem;
    touch-action: pan-y;
  }
  .nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
  }
  .pos {
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .big {
    margin: 0.4rem 0 0.6rem;
  }
  h2 {
    margin: 0;
    text-align: center;
  }
  .flav {
    margin: 0;
    text-align: center;
    font-style: italic;
    color: var(--color-ink-2);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: center;
  }
  .hint {
    margin: 0.2rem 0 0.4rem;
    font-size: 0.75rem;
    color: var(--color-ink-3);
    text-align: center;
  }
  .w {
    width: 100%;
  }
</style>
