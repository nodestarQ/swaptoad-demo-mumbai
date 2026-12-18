<script lang="ts">
  import { onMount } from 'svelte'
  import Screen from '../../components/Screen.svelte'
  import Icon from '../../components/Icon.svelte'
  import { go } from '../../lib/router.svelte'
  import { S, adminRoster, deployment, shieldedTxCount, shopStats, sponsor, type Joiner, type ShopStats } from '../../lib/store.svelte'
  import { short } from '../../lib/util'

  let roster = $state<Joiner[]>([])
  let shielded = $state(0)
  let gas = $state<{ relayer: string; balance: string } | null>(null)
  let shop = $state<ShopStats | null>(null)

  async function load() {
    ;[roster, shielded, gas, shop] = await Promise.all([adminRoster(), shieldedTxCount(), sponsor(), shopStats()])
  }
  onMount(() => {
    load()
    const t = setInterval(load, 6000)
    return () => clearInterval(t)
  })

  const st = $derived(S.stats)
  const t1 = $derived(roster.filter((r) => r.tier === 'tier1').length)
  const t2 = $derived(roster.filter((r) => r.tier === 'tier2').length)
</script>

<Screen tabs title="Event desk" sub={st?.withdrawOpen ? 'Wrapped up, withdrawals open' : 'Running'}>
  <div class="tiles">
    <div class="t big"><b>{st?.memberCount ?? 0}</b><span>people in</span></div>
    <div class="t"><b>{t1}</b><span>tier 1</span></div>
    <div class="t"><b>{t2}</b><span>tier 2</span></div>
    <div class="t"><b>{shop?.sold ?? '?'}</b><span>packs sold</span></div>
    <div class="t"><b>{shop ? shop.free + shop.reserved : (st?.stocked ?? 0)}</b><span>left in shop</span></div>
    <div class="t"><b>{shielded}</b><span>private txs</span></div>
    <div class="t wide gas">
      <b>{gas ? Number(gas.balance).toFixed(3) : '?'} ETH</b>
      <span>left in the sponsor wallet {gas ? short(gas.relayer) : '(relayer offline?)'}</span>
    </div>
  </div>

  <p class="hint">
    Private txs are locks, swaps, take-backs and withdrawals. From here they all look the same, so we can't tell
    how many swaps happened. That's the point.
  </p>

  <div class="qa">
    <button class="btn btn-go" onclick={() => go('/admin/codes')}>
      <Icon n="plus" size={18} /> New codes
    </button>
    <button class="btn" onclick={() => go('/admin/flies')}>🎁 Flies gifts</button>
    <button class="btn" onclick={() => go('/admin/pool')}>
      <Icon n="cards" size={18} /> Pool
    </button>
    <button class="btn" onclick={() => go('/admin/survey')}>Survey</button>
    <button class="btn" onclick={() => go('/gallery')}>All cards</button>
  </div>

  <p class="label sec">latest joins</p>
  <div class="rows">
    {#each roster.slice(0, 15) as r (r.address)}
      <div class="row">
        <span class="tag" class:t1={r.tier === 'tier1'}>{r.tier === 'tier1' ? 'T1' : 'T2'}</span>
        <b class="mono">{short(r.address)}</b>
        <span class="n">via {r.invitedBy.toLowerCase() === deployment.dev?.admin.toLowerCase() || r.tier === 'tier1' ? 'staff' : short(r.invitedBy)}</span>
        <span class="ago">#{r.block}</span>
      </div>
    {/each}
    {#if roster.length === 0}<p class="hint">Nobody yet. Make a code and hand it out.</p>{/if}
  </div>
</Screen>

<style>
  .hint {
    margin: 0.8rem 0 0;
    font-size: 0.78rem;
    color: var(--color-ink-2);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
  }
  .t {
    display: grid;
    justify-items: center;
    gap: 0.15rem;
    padding: 0.8rem 0.3rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .t b {
    font-family: var(--font-display);
    font-size: 1.6rem;
    line-height: 1;
  }
  .t span {
    font-size: 0.63rem;
    text-align: center;
    color: var(--color-ink-2);
    line-height: 1.2;
  }
  .t.big {
    grid-column: span 3;
    background: var(--color-toad);
    color: #fff;
  }
  .t.big b {
    font-size: 2.4rem;
  }
  .t.big span {
    color: rgba(255, 255, 255, 0.85);
  }
  .wide {
    grid-column: span 3;
  }
  .gas {
    background: var(--color-sun);
  }
  .qa {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 1rem 0 0;
  }
  .qa .btn {
    flex: 1;
  }
  .sec {
    margin: 1.5rem 0 0.55rem;
  }
  .rows {
    display: grid;
    gap: 0.35rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.7rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 14px;
    font-size: 0.86rem;
  }
  .row b {
    flex: 1;
    font-family: var(--font-display);
    font-weight: 500;
  }
  .tag {
    padding: 0.1rem 0.4rem;
    background: var(--color-sky);
    color: #fff;
    border-radius: 999px;
    font-size: 0.62rem;
    font-weight: 800;
  }
  .tag.t1 {
    background: var(--color-pink);
  }
  .n {
    font-size: 0.78rem;
  }
  .ago {
    font-size: 0.7rem;
    color: var(--color-ink-3);
  }
</style>
