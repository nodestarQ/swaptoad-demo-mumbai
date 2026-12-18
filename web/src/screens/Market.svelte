<script lang="ts">
  import { onMount } from 'svelte'
  import { decodeOffer, type MarketListing } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import Side from '../components/Side.svelte'
  import Icon from '../components/Icon.svelte'
  import { go } from '../lib/router.svelte'
  import { S, fliesSpendable, marketList, marketPeek, owned, wallet } from '../lib/store.svelte'
  import { cardOf, VARIANT } from '../lib/pool'
  import { idMatches, timeAgo } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  let listings = $state<MarketListing[] | null>(null)
  let failed = $state(false)
  let kind = $state<'all' | 'sale' | 'bid'>('all')
  let canTakeOnly = $state(false)
  let typed = $state('')

  async function load() {
    try {
      listings = await marketList()
      failed = false
    } catch {
      failed = true
    }
  }
  onMount(() => {
    load()
    const timer = setInterval(load, 10_000)
    return () => clearInterval(timer)
  })

  // a bid: the maker locked Flies and wants a card. Otherwise the maker gives a card, for a card or for Flies
  const rows = $derived.by(() => {
    if (!listings) return []
    const plain = new Set(owned().filter((c) => c.lockIndex === undefined).map((c) => c.tokenId))
    const flies = fliesSpendable()
    return listings.map((l) => {
      const { offer } = decodeOffer(l.payload)
      const bid = !!offer.listingFlies
      const canTake = offer.paymentFlies ? flies >= offer.paymentFlies : plain.has(offer.paymentTokenId)
      // the card the tile is about: what you'd get, or for a bid what they want
      const shown = bid ? offer.paymentTokenId : offer.listingTokenId
      return { l, offer, bid, canTake, shown, mine: S.wallet ? wallet().ownsListing(l.payload) : false }
    })
  })

  const shownRows = $derived.by(() => {
    const q = typed.trim().toLowerCase()
    return rows.filter((r) => {
      if (kind === 'sale' && r.bid) return false
      if (kind === 'bid' && !r.bid) return false
      if (canTakeOnly && (!r.canTake || r.mine)) return false
      if (!q) return true
      const ids = [r.offer.listingTokenId, r.offer.paymentTokenId].filter(Boolean)
      return ids.some((id) => idMatches(id, q) || cardOf(id).name.toLowerCase().includes(q))
    })
  })

  function open(r: (typeof rows)[number]) {
    if (r.mine) return go('/trade')
    marketPeek(r.l.id)
    go(`/t/${r.l.payload}`)
  }

  const id4 = (id: number) => `#${String(id).padStart(4, '0')}`
</script>

<Screen tabs title={t('Market')} sub={t("Offers anyone here can take. Nobody's name is on them.")}>
  <div class="filters no-bar">
    <button class="chip" class:on={kind === 'all'} onclick={() => (kind = 'all')}>{t('All')}</button>
    <button class="chip" class:on={kind === 'sale'} onclick={() => (kind = 'sale')}>{t('Cards on offer')}</button>
    <button class="chip" class:on={kind === 'bid'} onclick={() => (kind = 'bid')}>{t('Bids')}</button>
    <button class="chip" class:on={canTakeOnly} onclick={() => (canTakeOnly = !canTakeOnly)}>
      {#if canTakeOnly}<Icon n="check" size={14} />{/if} {t('I can take it')}
    </button>
  </div>
  <input class="field search" bind:value={typed} placeholder={t('name or number')} />

  {#if listings === null}
    <p class="hint">{failed ? t("Can't reach the market right now, trying again.") : t('Looking…')}</p>
  {:else if shownRows.length === 0}
    <p class="hint">
      {listings.length === 0 ? t('Nothing on the market yet. Make an offer and switch on "put it on the market".') : t('Nothing matches.')}
    </p>
  {:else}
    <div class="grid">
      {#each shownRows as r (r.l.id)}
        {@const def = cardOf(r.shown)}
        <button class="tile panel" class:mine={r.mine} onclick={() => open(r)}>
          <Card id={r.shown} w={104} />
          <b class="name">{def.name}</b>
          <span class="mono sm">{id4(r.shown)} · {t(VARIANT[def.variant].label)}</span>
          {#if r.bid}
            <span class="ask">{t('wanted, pays')}</span>
            <Side tokenId={0} flies={r.offer.listingFlies} w={40} />
          {:else}
            <span class="ask">{t('for')}</span>
            <Side tokenId={r.offer.paymentTokenId} flies={r.offer.paymentFlies} w={40} />
          {/if}
          <span class="tags">
            {#if r.mine}<span class="tag you">{t('yours')}</span>{:else if r.canTake}<span class="tag ok">{t('you can take it')}</span>{/if}
            {#if r.l.busy && !r.mine}<span class="tag busy">{t("someone's going for it")}</span>{/if}
          </span>
          <span class="when">{timeAgo(r.l.postedAt)}</span>
        </button>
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
    margin-bottom: 0.4rem;
  }
  .chip.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .search {
    width: 100%;
    margin-bottom: 0.9rem;
  }
  .hint {
    margin: 1.5rem 0;
    text-align: center;
    font-size: 0.85rem;
    color: var(--color-ink-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.7rem;
  }
  .tile {
    display: grid;
    justify-items: center;
    gap: 0.25rem;
    padding: 0.7rem 0.5rem;
    text-align: center;
  }
  .tile.mine {
    opacity: 0.75;
  }
  .name {
    font-family: var(--font-display);
    font-size: 0.85rem;
    line-height: 1.1;
  }
  .sm,
  .when {
    font-size: 0.7rem;
    color: var(--color-ink-2);
  }
  .ask {
    margin-top: 0.2rem;
    font-family: var(--font-display);
    font-size: 0.62rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--color-ink-2);
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.25rem;
    min-height: 1.1rem;
  }
  .tag {
    padding: 0.1rem 0.45rem;
    border: 2px solid var(--ink);
    border-radius: 999px;
    font-size: 0.62rem;
    font-weight: 800;
  }
  .tag.ok {
    background: var(--color-toad);
  }
  .tag.you {
    background: var(--color-paper-2);
  }
  .tag.busy {
    background: var(--color-pink);
    color: #fff;
  }
</style>
