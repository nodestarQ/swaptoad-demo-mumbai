<script lang="ts">
  import { onMount } from 'svelte'
  import type { GiftRecord } from '@swaptoad/sdk'
  import { parseEther } from 'viem'
  import Screen from '../../components/Screen.svelte'
  import Qr from '../../components/Qr.svelte'
  import Icon from '../../components/Icon.svelte'
  import FlyCoin from '../../components/FlyCoin.svelte'
  import ShareLink from '../../components/ShareLink.svelte'
  import { S, fmtFlies, origin, run, wallet } from '../../lib/store.svelte'
  import { buzz } from '../../lib/util'

  // fresh Flies as gift links, minted by StaffFlies.sol: a staff signature, the relayer pays, no proof

  const PRESETS = ['5', '10', '15', '30', '50', '100']
  let amount = $state('15')
  let budget = $state<{ left: bigint; maxGift: bigint } | null | undefined>(undefined)
  let shownId = $state<string | null>(null)
  let copied = $state(false)

  const wei = $derived.by(() => {
    try {
      const v = parseEther(amount.trim().replace(',', '.'))
      return v > 0n ? v : null
    } catch {
      return null
    }
  })
  const tooMuch = $derived(!!(wei && budget && (wei > budget.maxGift || wei > budget.left)))
  // the staff wallet makes no other gifts, so every Flies gift in it is one of these
  const made = $derived((S.wallet?.gifts ?? []).filter((g) => g.flies))
  const shown = $derived(made.find((g) => g.id === shownId) ?? null)
  const link = (g: GiftRecord) => `${origin()}#/g/${g.payload}`

  async function loadBudget() {
    try {
      budget = await wallet().staffBudget()
    } catch {
      /* the chain is busy, the next round tries again */
    }
  }
  onMount(() => {
    loadBudget()
    const t = setInterval(loadBudget, 15_000)
    return () => clearInterval(t)
  })

  async function make() {
    if (!wei || tooMuch) return
    buzz(20)
    const rec = await run('Minting the gift', 'fresh Flies into a link, the relayer pays', () => wallet().staffGiftFlies(wei))
    if (rec) {
      buzz([20, 40, 60])
      shownId = rec.id
      loadBudget()
    }
  }

  async function copy(g: GiftRecord) {
    try {
      await navigator.clipboard.writeText(link(g))
      copied = true
      buzz(10)
      setTimeout(() => (copied = false), 1400)
    } catch {
      /* no clipboard on an http page: the share button still works */
    }
  }
</script>

<Screen tabs title="Flies gifts" sub="Fresh Flies as a link. Whoever opens it gets them.">
  {#if budget === null}
    <p class="panel note">
      This deployment can't mint staff Flies yet. The owner runs <code>pnpm add-staff-flies:sepolia</code> once, then
      the app and relayer get deployed again.
    </p>
  {:else}
    <div class="panel left">
      <FlyCoin size={30} />
      <div>
        <b>{budget ? fmtFlies(budget.left) : '…'} flies left to give</b>
        <small>at most {budget ? fmtFlies(budget.maxGift) : '…'} per link · the owner can top it up</small>
      </div>
    </div>

    <p class="label sec">how much</p>
    <div class="presets">
      {#each PRESETS as p}
        <button class="chip" class:on={amount === p} onclick={() => (amount = p)}>{p}</button>
      {/each}
    </div>
    <input class="amt mono" inputmode="decimal" bind:value={amount} placeholder="flies" aria-label="Flies in the gift" />
    {#if tooMuch}
      <p class="warn">
        {wei && budget && wei > budget.maxGift ? `One link holds at most ${fmtFlies(budget.maxGift)} flies.` : 'That is more than the budget has left.'}
      </p>
    {/if}
    <button class="btn btn-lg btn-go w" onclick={make} disabled={!wei || tooMuch || !budget}>
      🎁 Make a {wei ? fmtFlies(wei) : ''} flies link
    </button>

    {#if shown}
      <div class="fresh panel">
        <Qr text={link(shown)} size={220} />
        <p class="big">{fmtFlies(BigInt(shown.flies!))} flies · whoever opens it gets them</p>
        {#if shown.pending}
          <p class="pend">The connection dropped while minting it. It's probably on its way, the link opens once the chain has it.</p>
        {/if}
        <div class="send">
          <ShareLink url={link(shown)} title="Some swaptoad flies for you" label="Share the link" />
          <button class="btn" onclick={() => copy(shown)}>
            <Icon n={copied ? 'check' : 'copy'} size={18} />
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      </div>
    {/if}

    {#if made.length}
      <p class="label sec">made on this phone</p>
      <div class="rows">
        {#each made as g (g.id)}
          <button class="row" class:on={g.id === shownId} onclick={() => (shownId = g.id)} disabled={g.status !== 'open'}>
            <span class="mono">{fmtFlies(BigInt(g.flies!))} flies</span>
            <span class="st">
              {g.status === 'claimed' ? '✅ opened' : g.pending ? 'on its way' : 'waiting'}
            </span>
          </button>
        {/each}
      </div>
    {/if}
  {/if}
</Screen>

<style>
  .note {
    padding: 0.8rem 0.9rem;
    font-size: 0.85rem;
  }
  .left {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.7rem 0.9rem;
  }
  .left div {
    display: grid;
  }
  .left b {
    font-family: var(--font-display);
  }
  .left small {
    font-size: 0.75rem;
    color: var(--color-ink-2);
  }
  .sec {
    margin-top: 1.1rem;
  }
  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-bottom: 0.6rem;
  }
  .chip.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .amt {
    width: 100%;
    padding: 0.7rem 0.9rem;
    margin-bottom: 0.6rem;
    font-size: 1.1rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 14px;
  }
  .warn {
    margin: 0 0 0.6rem;
    font-size: 0.8rem;
    color: var(--color-pink);
  }
  .w {
    width: 100%;
  }
  .fresh {
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    margin-top: 1rem;
    padding: 1rem;
    text-align: center;
  }
  .big {
    margin: 0;
    font-family: var(--font-display);
  }
  .pend {
    margin: 0;
    padding: 0.5rem 0.7rem;
    font-size: 0.78rem;
    background: #fff8d6;
    border: 2px solid var(--ink);
    border-radius: 12px;
  }
  .send {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.5rem;
    width: 100%;
  }
  .send .btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .rows {
    display: grid;
    gap: 0.4rem;
    padding-bottom: 2rem;
  }
  .row {
    display: flex;
    justify-content: space-between;
    padding: 0.55rem 0.8rem;
    font-size: 0.85rem;
    text-align: left;
    background: #fff;
    border: 2px solid var(--ink);
    border-radius: 12px;
  }
  .row.on {
    box-shadow: 3px 3px 0 var(--ink);
  }
  .row:disabled {
    opacity: 0.55;
  }
  .st {
    color: var(--color-ink-2);
  }
</style>
