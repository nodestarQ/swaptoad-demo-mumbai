<script lang="ts">
  import { onMount } from 'svelte'
  import Screen from '../../components/Screen.svelte'
  import Card from '../../components/Card.svelte'
  import { adminPool, type TokenWhere } from '../../lib/store.svelte'

  let where = $state<TokenWhere[]>([])
  let block = $state(0)
  let synced = $state(true)
  let only = $state<TokenWhere | 'all'>('all')
  async function load() {
    try {
      ;({ where, block, synced } = await adminPool())
    } catch {
      /* relayer restarting, the next round tries again */
    }
  }
  onMount(() => {
    load()
    // cheap now: one request to the relayer, no chain reads
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  })

  const count = (w: TokenWhere) => where.filter((x) => x === w).length
  const LABEL: Record<TokenWhere, string> = { pool: 'in the gacha', shielded: 'private notes', out: 'withdrawn' }
  const list = $derived(where.map((w, i) => ({ id: i + 1, w })).filter((x) => only === 'all' || x.w === only))
</script>

<Screen tabs title="The pool" sub="{where.length - count('pool')} of {where.length} pulled out so far.">
  <div class="bar">
    <i style="width:{where.length ? ((where.length - count('pool')) / where.length) * 100 : 0}%"></i>
  </div>

  <div class="filters no-bar">
    <button class="chip" class:on={only === 'all'} onclick={() => (only = 'all')}>All {where.length}</button>
    {#each Object.entries(LABEL) as [k, v]}
      <button class="chip" class:on={only === k} onclick={() => (only = k as TokenWhere)}>{count(k as TokenWhere)} {v}</button>
    {/each}
  </div>

  {#if !synced}<p class="hint">The relayer is still reading the chain (at block {block}), these numbers fill in.</p>{/if}
  <p class="hint">
    "Private notes" are in Warptoad: we know the token is in there, nobody knows who holds it.
  </p>

  <div class="cards">
    {#each list as t (t.id)}
      <div class="cell">
        <Card id={t.id} w={92} dim={t.w === 'pool'} />
        <span class="where {t.w}">{LABEL[t.w]}</span>
      </div>
    {/each}
  </div>
</Screen>

<style>
  .hint {
    margin: 0.6rem 0 1rem;
    font-size: 0.78rem;
    color: var(--color-ink-2);
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.8rem 0.5rem;
    justify-items: center;
  }
  .cell {
    display: grid;
    justify-items: center;
    gap: 0.3rem;
  }
  .where {
    font-family: var(--font-display);
    font-size: 0.62rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--color-ink-2);
  }
  .where.shielded {
    color: var(--color-toad-deep);
  }
  .where.out {
    color: var(--color-pink);
  }
  .bar {
    height: 16px;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    overflow: hidden;
    margin-bottom: 1rem;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--color-toad);
  }
  .filters {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    padding-bottom: 0.5rem;
    margin-bottom: 0.8rem;
  }
  .chip.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .rows {
    display: grid;
    gap: 0.5rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.55rem 0.7rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
  }
  .info {
    flex: 1;
    min-width: 0;
  }
  .track {
    height: 8px;
    margin: 0.3rem 0 0.2rem;
    background: var(--color-paper-2);
    border: 1.5px solid var(--ink);
    border-radius: 999px;
    overflow: hidden;
  }
  .out {
    padding: 0.2rem 0.5rem;
    background: var(--color-pink);
    color: #fff;
    border: 2px solid var(--ink);
    border-radius: 999px;
    font-family: var(--font-display);
    font-size: 0.62rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
</style>
