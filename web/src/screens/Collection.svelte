<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Icon from '../components/Icon.svelte'
  import Card from '../components/Card.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import { go } from '../lib/router.svelte'
  import { FLIES, PACK_WEI, S, badgeRows, badgesReady, fliesPending, fliesSpendable, fmtFlies, isLocked, owned, packsLeft, rebuildWallet } from '../lib/store.svelte'
  import { RARITY, cardOf, type Rarity } from '../lib/pool'
  import { t } from '../lib/i18n.svelte'

  const cards = $derived(owned())
  const packs = $derived(packsLeft())
  // everything spendable: invite rewards count, the wallet claims them the moment they're spent
  const balance = $derived(fliesSpendable())
  const pending = $derived(fliesPending())
  const owed = $derived(S.member?.fliesOwed ?? 0n)
  // gift links nobody opened yet: still ours to take back, so they stay in sight
  const openGifts = $derived((S.wallet?.gifts ?? []).filter((g) => g.status === 'open'))
  const giftCards = $derived(openGifts.filter((g) => !g.flies))
  const giftFlies = $derived(openGifts.filter((g) => g.flies))
  // what's missing for the next pack, counting invite rewards that get claimed on the way
  const need = $derived(PACK_WEI - (balance % PACK_WEI))
  // the progress bar shows how far it is
  const syncing = $derived(!!S.scan)
  const sync = () => rebuildWallet()
  const badges = $derived(badgeRows())
  const ready = $derived(badgesReady())
  const counts = $derived.by(() => {
    const out: Record<Rarity, number> = { common: 0, uncommon: 0, rare: 0, epic: 0 }
    for (const c of cards) out[cardOf(c.tokenId).rarity]++
    return out
  })
</script>

<Screen tabs>
  <div class="top">
    <p class="label">{t('my binder')}</p>
    <div class="count">
      <h1>{cards.length} <span>{cards.length === 1 ? t('toad') : t('toads')}</span></h1>
      <!-- every rarity, the ones you don't have yet greyed out -->
      <ul class="rars">
        {#each Object.entries(counts) as [k, n]}
          <li class:zero={n === 0}>
            <i style="background:{RARITY[k as Rarity].color}"></i><b>{n}</b>
            {t(RARITY[k as Rarity].label)}
          </li>
        {/each}
      </ul>
    </div>
    <div class="tools">
      <button class="btn btn-sm" onclick={() => go('/gallery')}>📖 {t('all cards')}</button>
      <!-- the loop: collect, prove, get flies -->
      <button class="btn btn-sm badges" class:hot={ready > 0} onclick={() => go('/badges')}>
        🏅 {badges.filter((b) => b.claimed).length}/{badges.length}{#if ready > 0}<i class="bub">{ready}</i>{/if}
      </button>
      <!-- a card that already moved, or one that's missing: the binder checks itself against the chain -->
      <button class="btn btn-sm sync" class:spin={syncing} onclick={sync} disabled={syncing} aria-label={t('Resync with the chain')}>
        <Icon n="refresh" size={18} />
      </button>
    </div>
  </div>

  <!-- the flies and what they buy, side by side, built the same way: icon, heading, a line, one button -->
  <div class="duo">
    <div class="box white">
      <FlyCoin size={34} />
      <b class="h">{t('{n} flies', { n: fmtFlies(balance) })}</b>
      <small>
        {#if pending > 0n}{t('+{n} on the way', { n: fmtFlies(pending) })}{:else if owed > 0n}{t('incl. {n} from invites', { n: fmtFlies(owed) })}{:else}{t('yours to spend or give')}{/if}
      </small>
      {#each giftFlies as g (g.id)}
        <button class="gl" onclick={() => go(`/gift?id=${g.id}`)}>🎁 {t('{n} waiting in a gift', { n: fmtFlies(BigInt(g.flies!)) })}</button>
      {/each}
      <div class="pair">
        <button class="btn btn-sm" onclick={() => go('/send')}>{t('Send')}</button>
        <button class="btn btn-sm" onclick={() => go('/receive')}>{t('Receive')}</button>
      </div>
    </div>

    {#if packs > 0}
      <div class="box sun">
        <span class="ic">🎁</span>
        <b class="h">{t('Open a pack')}</b>
        <small>{t('{price} flies, {refund} come back', { price: FLIES.pack, refund: FLIES.refund })}</small>
        <button class="btn btn-sm btn-go act" onclick={() => go('/claim')}>{t('Open it')}</button>
      </div>
    {:else if S.member}
      <div class="box">
        <span class="ic">🎁</span>
        <b class="h">{t('Get another pack')}</b>
        <small>{t("You're {n} flies short", { n: fmtFlies(need) })}</small>
        <button class="btn btn-sm btn-go act" onclick={() => go('/invites')}>{t('Invite to get flies')}</button>
      </div>
    {/if}
  </div>

  {#if cards.length === 0 && packs === 0 && giftCards.length === 0}
    <div class="none">
      <p>🫙</p>
      <h3>{t("Binder's empty.")}</h3>
      <p class="sm">{t('Invite people to earn packs.')}</p>
      <button class="btn btn-go" onclick={() => go('/invites')}>{t('My invite codes')}</button>
    </div>
  {:else}
    <div class="grid">
      {#each cards as c, i (c.id)}
        <div class="cell">
          <Card
            id={c.tokenId}
            w={148}
            locked={isLocked(c)}
            tilt={(i % 2 ? 1 : -1) * 1.2}
            onclick={() => go(`/card/${c.id}`)}
          />
        </div>
      {/each}
      {#each giftCards as g (g.id)}
        <div class="cell">
          <Card id={g.tokenId} w={148} dim onclick={() => go(`/gift?id=${g.id}`)} />
          <span class="giftpill">🎁 {t('gift link')}</span>
        </div>
      {/each}
    </div>
  {/if}
</Screen>

<style>
  .sync.spin :global(svg) {
    animation: turn 0.9s linear infinite;
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
  .top {
    margin-bottom: 1rem;
  }
  h1 {
    font-size: 2.1rem;
    line-height: 1;
    margin-top: 0.1rem;
  }
  h1 span {
    font-size: 1.1rem;
    color: var(--color-ink-2);
  }
  .count {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }
  .rars {
    display: grid;
    grid-template-columns: auto auto;
    gap: 0.2rem 0.8rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.75rem;
    color: var(--ink);
  }
  .rars li {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .rars li.zero {
    opacity: 0.35;
  }
  .rars i {
    width: 9px;
    height: 9px;
    border-radius: 3px;
    display: inline-block;
  }
  .tools {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin-top: 0.8rem;
  }
  .tools .sync {
    margin-left: auto;
  }
  .badges {
    position: relative;
  }
  .badges.hot {
    background: var(--color-toad-lite);
  }
  .badges .bub {
    position: absolute;
    top: -8px;
    right: -8px;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    display: grid;
    place-items: center;
    font-size: 11px;
    font-style: normal;
    font-weight: 800;
    color: #fff;
    background: var(--color-pink);
    border: 2px solid var(--ink);
    border-radius: 999px;
  }
  /* icon only, a rounded box like the panels, not a circle */
  .sync {
    align-self: stretch;
    width: 44px;
    padding: 0;
    border-radius: 12px;
    background: #fff;
  }

  .duo {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin-bottom: 1.1rem;
  }
  /* both boxes: icon, heading, one line, a full width button at the bottom */
  .box {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    min-width: 0;
    padding: 0.75rem 0.8rem;
    background: var(--color-paper-2);
    border: 2.5px solid var(--ink);
    border-radius: 20px;
    box-shadow: 3px 3px 0 var(--ink);
    text-align: left;
  }
  .box.white {
    background: #fff;
  }
  .box.sun {
    background: var(--color-sun);
  }
  .ic {
    font-size: 1.9rem;
    line-height: 34px;
    height: 34px;
  }
  .h {
    font-family: var(--font-display);
    font-size: 1.05rem;
    line-height: 1.15;
  }
  .box small {
    font-size: 0.72rem;
    color: var(--color-ink-2);
  }
  .act {
    width: 100%;
    margin-top: auto;
    padding-left: 0.4rem;
    padding-right: 0.4rem;
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .box small + .act {
    margin-top: auto;
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.3rem;
    width: 100%;
  }
  .pair .btn {
    padding-left: 0.2rem;
    padding-right: 0.2rem;
    font-size: 0.78rem;
  }
  .duo .box > :last-child {
    margin-top: auto;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 1rem 0.7rem;
    justify-items: center;
  }
  .cell {
    position: relative;
  }
  .giftpill {
    position: absolute;
    left: 50%;
    top: 46%;
    translate: -50% 0;
    padding: 0.2rem 0.6rem;
    font-family: var(--font-display);
    font-size: 0.75rem;
    white-space: nowrap;
    background: var(--color-sun);
    border: 2px solid var(--ink);
    border-radius: 999px;
    pointer-events: none;
  }
  .gl {
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--color-pink);
  }

  .none {
    display: grid;
    justify-items: center;
    gap: 0.4rem;
    padding: 3rem 1rem;
    text-align: center;
  }
  .none p {
    margin: 0;
    font-size: 3rem;
  }
  .none .sm {
    font-size: 0.9rem;
    color: var(--color-ink-2);
    margin-bottom: 0.8rem;
  }
</style>
