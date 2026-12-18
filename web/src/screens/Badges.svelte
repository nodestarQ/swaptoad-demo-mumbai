<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import Burst from '../components/Burst.svelte'
  import { S, badgeFliesEarned, badgeRows, claimBadge } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  /** the weekly goal carries the design's name, which stays English: `Get a "Burner Wallet" card` */
  function goal(b: { goal: string; until?: number }): string {
    const name = b.until ? /"(.+)"/.exec(b.goal)?.[1] : undefined
    return name ? t('Get a "{name}" card', { name }) : t(b.goal)
  }

  const rows = $derived(badgeRows())
  const got = $derived(rows.filter((r) => r.claimed))
  const earned = $derived(badgeFliesEarned())
  /** "3d left", "5h left" */
  function left(until: number): string {
    const h = Math.max(0, Math.floor((until - Date.now()) / 3_600_000))
    return h >= 24 ? t('{n}d left', { n: Math.floor(h / 24) }) : t('{n}h left', { n: h })
  }
  // ready first, then the ones closest to done, the earned ones last
  const order = $derived(
    [...rows].sort((a, b) => {
      const rank = (r: (typeof rows)[number]) => (r.claimed ? 2 : r.have >= r.need ? 0 : 1)
      return rank(a) - rank(b) || b.have / b.need - a.have / a.need
    }),
  )
  let popped = $state<number | null>(null)

  async function claim(id: number) {
    buzz(8)
    if (await claimBadge(id)) {
      buzz([20, 40, 60])
      popped = id
      setTimeout(() => (popped = null), 1600)
    }
  }
</script>

<Screen showBack backTo="/collection" title={t('Badges')} sub={t('Collect cards, prove it, get flies. Your phone proves it, the server never learns which cards.')}>
  <div class="sum panel">
    <div>
      <b>{got.length}<span>/{rows.length}</span></b>
      <small>{t('badges')}</small>
    </div>
    <div class="earned">
      <FlyCoin size={26} />
      <b>{earned}</b>
      <small>{t('flies earned')}</small>
    </div>
  </div>

  <div class="list">
    {#each order as r (r.badge.id)}
      {@const ready = !r.claimed && r.have >= r.need}
      <div class="badge panel" class:ready class:got={r.claimed}>
        {#if popped === r.badge.id}<Burst emoji={[r.badge.emoji, '🪰', '✨']} n={14} />{/if}
        <span class="em" aria-hidden="true">{r.badge.emoji}</span>
        <div class="txt">
          <b>{t(r.badge.name)}</b>
          <small>{goal(r.badge)}</small>
          {#if r.badge.until && !r.claimed}<small class="week">{t('new one every Monday')} · {left(r.badge.until)}</small>{/if}
          {#if !r.claimed && !ready}
            <div class="bar" role="progressbar" aria-valuemin={0} aria-valuemax={r.need} aria-valuenow={r.have}>
              <i style="width:{(100 * r.have) / r.need}%"></i>
            </div>
            <small class="mono n">{r.have}/{r.need}</small>
          {/if}
        </div>
        {#if r.claimed}
          <span class="done">✓ +{r.badge.flies}</span>
        {:else if ready}
          <button class="btn btn-sm btn-go claim" disabled={!!S.busy || S.demo} onclick={() => claim(r.badge.id)}>{t('Claim +{n}', { n: r.badge.flies })} 🪰</button>
        {:else}
          <span class="fl">+{r.badge.flies} 🪰</span>
        {/if}
      </div>
    {/each}
  </div>

  <p class="fine">
    {t(
      'Every card that was ever in your binder counts, also the ones you swapped or sent away. Every swap brings you closer. A full set is standard, foil and ultra foil of one design, or foil, ultra foil and full art. A badge pays once per wallet. Claiming takes one proof, like opening a pack.',
    )}
  </p>
</Screen>

<style>
  .sum {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    padding: 0.9rem 1rem;
    margin-bottom: 1rem;
    background: var(--color-sun);
  }
  .sum > div {
    display: grid;
    align-content: center;
  }
  .sum b {
    font-family: var(--font-display);
    font-size: 1.8rem;
    line-height: 1;
  }
  .sum b span {
    font-size: 1rem;
    color: var(--color-ink-2);
  }
  .sum small {
    font-size: 0.78rem;
    color: var(--color-ink-2);
  }
  .earned {
    grid-template-columns: auto 1fr;
    column-gap: 0.45rem;
    align-items: center;
  }
  .earned small {
    grid-column: 2;
  }
  .earned :global(svg),
  .earned > :first-child {
    grid-row: 1 / span 2;
  }
  .list {
    display: grid;
    gap: 0.7rem;
  }
  .badge {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.8rem 0.9rem;
  }
  .badge.ready {
    background: #e9fbef;
    box-shadow: 3px 3px 0 var(--color-toad-deep);
  }
  .badge.got {
    background: var(--color-paper-2);
  }
  .em {
    display: grid;
    place-items: center;
    flex: none;
    width: 3rem;
    height: 3rem;
    font-size: 1.6rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 999px;
  }
  /* not yet: a sticker still on the sheet */
  .badge:not(.got):not(.ready) .em {
    filter: grayscale(1);
    opacity: 0.55;
    border-style: dashed;
  }
  .got .em {
    background: var(--color-sun);
  }
  .txt {
    display: grid;
    flex: 1;
    min-width: 0;
    gap: 0.1rem;
  }
  .txt b {
    font-family: var(--font-display);
    font-size: 1.02rem;
  }
  .txt small {
    font-size: 0.78rem;
    line-height: 1.25;
    color: var(--color-ink-2);
  }
  .bar {
    height: 8px;
    margin-top: 0.35rem;
    background: var(--color-paper-2);
    border: 2px solid var(--ink);
    border-radius: 999px;
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--color-toad);
  }
  .n {
    font-size: 0.72rem;
  }
  .txt .week {
    font-weight: 700;
    color: var(--color-toad-deep);
  }
  .claim {
    flex: none;
  }
  .done {
    flex: none;
    font-weight: 800;
    font-size: 0.85rem;
    color: var(--color-toad-deep);
  }
  .fl {
    flex: none;
    font-weight: 800;
    font-size: 0.85rem;
    color: var(--color-ink-3);
  }
  .fine {
    margin: 1rem 0 2rem;
    font-size: 0.78rem;
    text-align: center;
    color: var(--color-ink-2);
  }
</style>
