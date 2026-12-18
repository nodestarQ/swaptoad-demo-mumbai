<script lang="ts">
  import type { BatchStatus, InviteCode, InviteTier } from '@swaptoad/sdk'
  import Screen from '../../components/Screen.svelte'
  import Qr from '../../components/Qr.svelte'
  import Icon from '../../components/Icon.svelte'
  import ShareLink from '../../components/ShareLink.svelte'
  import { S, batchCodes, batchStatus, closeBatch, makeBatch, myBatches, origin, run, wallet } from '../../lib/store.svelte'
  import { buzz } from '../../lib/util'
  import { untrack } from 'svelte'

  let batch = $state<InviteCode[]>([])
  let shown = $state<number | null>(null)
  let issued = $state<InviteCode[]>([])
  let filter = $state<'open' | 'used'>('open')
  let tier = $state<InviteTier>(1)
  /** the code whose link was just copied, for the tick */
  let copied = $state<number | null>(null)
  const TIER = {
    1: { label: 'Tier 1', what: 'gets 2 invite codes of their own' },
    2: { label: 'Tier 2', what: 'no codes of their own until the survey' },
  } as const

  const link = (c: InviteCode) => `${origin()}#/join/${c.payload}`
  const list = $derived(issued.filter((c) => (filter === 'used' ? c.used : !c.used)))
  const shownCode = $derived(batch.find((c) => c.index === shown) ?? issued.find((c) => c.index === shown))

  // for someone who isn't standing next to you: the link does what the QR does
  async function copy(c: InviteCode) {
    try {
      await navigator.clipboard.writeText(link(c))
      copied = c.index
      buzz(10)
      setTimeout(() => (copied = copied === c.index ? null : copied), 1400)
    } catch {
      /* no clipboard (an http page): the share button still works */
    }
  }

  // codes are signatures made on this phone, the chain only learns about one when it gets redeemed.
  // Every open code is one chain read, and all phones share a few reads a second through the relayer: so one round at a
  // time, a used code is never asked about again, and nothing while the screen is hidden
  let loading = false
  let again = false
  async function loadIssued() {
    if (loading) return void (again = true)
    loading = true
    try {
      const n = S.wallet?.counters.invite ?? 0
      // a batch link's codes are the relayer's to hand out, not shown here
      const inBatch = new Set(batchCodes())
      const ids = Array.from({ length: n }, (_, i) => i).filter((i) => !inBatch.has(i))
      const known = new Map(issued.map((c) => [c.index, c]))
      // a code already on screen keeps its signature, only an open one gets asked about again
      issued = (
        await Promise.all(
          ids.map(async (i) => {
            const k = known.get(i)
            if (k?.used) return k
            if (k) return { ...k, used: await wallet().codeUsed(k.code) }
            return wallet().issuedInvite(i)
          }),
        )
      ).reverse()
    } catch (e) {
      // a busy moment upstream: keep what's on screen, the next round tries again
      console.warn('invite codes', e)
    } finally {
      loading = false
      if (again) {
        again = false
        loadIssued()
      }
    }
  }
  // untracked: loadIssued reads `issued` and the wallet's counters, a tracked read would rerun this effect every time
  // it sets them, an endless loop that froze the page
  $effect(() => {
    untrack(loadIssued)
    const t = setInterval(() => document.hidden || loadIssued(), 20_000)
    return () => clearInterval(t)
  })

  // ---- batch links: one link, up to `size` sign-ups, see sdk/src/batch.ts ----
  const SIZES = [5, 10, 25, 50]
  let size = $state(10)
  let batches = $state<BatchStatus[]>([])
  let shownBatch = $state<string | null>(null)
  let copiedBatch = $state<string | null>(null)
  const batchLink = (id: string) => `${origin()}#/j/${id}`
  const open = $derived(batches.filter((b) => !b.closed && b.joined < b.size))
  const done = $derived(batches.filter((b) => b.closed || b.joined >= b.size))

  async function loadBatches() {
    const got = await Promise.all(myBatches().map((id) => batchStatus(id).catch(() => null)))
    batches = got.filter((b) => b !== null)
  }
  $effect(() => {
    untrack(loadBatches)
    const t = setInterval(loadBatches, 15_000)
    return () => clearInterval(t)
  })

  async function newBatch() {
    buzz(20)
    const made = await run('Making the link', `${size} codes signed here, kept by the relayer`, () => makeBatch(size, tier))
    if (made) {
      buzz([20, 40, 60])
      shownBatch = made.id
      batches = [made, ...batches]
      loadIssued()
    }
  }

  async function copyBatch(id: string) {
    try {
      await navigator.clipboard.writeText(batchLink(id))
      copiedBatch = id
      buzz(10)
      setTimeout(() => (copiedBatch = copiedBatch === id ? null : copiedBatch), 1400)
    } catch {
      /* no clipboard on an http page: the share button still works */
    }
  }

  async function endBatch(id: string) {
    if (!confirm('Close this link? Nobody else can join with it, whoever joined stays in.')) return
    const b = await run('Closing the link', 'a signature, no gas', () => closeBatch(id))
    if (b) batches = batches.map((x) => (x.id === id ? b : x))
  }

  async function make(n: number) {
    buzz(20)
    const made = await run('Signing codes', 'offline signatures, no gas', async () => {
      const out: InviteCode[] = []
      for (let i = 0; i < n; i++) out.push(await wallet().adminInvite(tier))
      return out
    })
    if (made) {
      batch = made
      shown = made[0]?.index ?? null
      loadIssued()
    }
  }
</script>

<Screen tabs title="Invite codes" sub="Made on the spot. Pick the tier, it's part of the code.">
  <div class="tiers">
    {#each [1, 2] as const as t}
      <button class="tier" class:on={tier === t} onclick={() => (tier = t)}>
        <b>{TIER[t].label}</b>
        <small>{TIER[t].what}</small>
      </button>
    {/each}
  </div>

  <div class="gen">
    {#each [1, 5, 10] as n}
      <button class="btn btn-go" onclick={() => make(n)}>+{n}</button>
    {/each}
  </div>

  <div class="batch panel">
    <p class="label">one link for many</p>
    <p class="sm">For posting somewhere public. Each person who opens it gets a spot, after the last one the link is full.</p>
    <div class="chips">
      {#each SIZES as n}
        <button class="chip" class:on={size === n} onclick={() => (size = n)}>{n} people</button>
      {/each}
    </div>
    <button class="btn btn-go w" onclick={newBatch}>🔗 Make a {TIER[tier].label} link for {size}</button>

    {#each open as b (b.id)}
      <div class="brow" class:on={shownBatch === b.id}>
        <button class="bhead" onclick={() => (shownBatch = shownBatch === b.id ? null : b.id)}>
          <span class="mono">{b.joined}/{b.size} joined</span>
          <span class="chip src">{TIER[b.tier].label}</span>
          {#if b.held}<span class="sm">{b.held} signing up</span>{/if}
        </button>
        {#if shownBatch === b.id}
          <p class="mono url">{batchLink(b.id)}</p>
          <div class="send">
            <ShareLink url={batchLink(b.id)} title="Join swaptoad" label="Share the link" />
            <button class="btn" onclick={() => copyBatch(b.id)}>
              <Icon n={copiedBatch === b.id ? 'check' : 'copy'} size={18} />
              {copiedBatch === b.id ? 'Copied' : 'Copy'}
            </button>
          </div>
          <button class="btn btn-sm end" onclick={() => endBatch(b.id)}>Close the link</button>
        {/if}
      </div>
    {/each}
    {#if done.length}
      <p class="sm past">
        {done.length} finished: {done.map((b) => `${b.joined}/${b.size}${b.closed ? ' closed' : ''}`).join(' · ')}
      </p>
    {/if}
  </div>

  {#if shownCode}
    <div class="fresh panel">
      {#if batch.length}
        <p class="label">just made</p>
        <div class="chips">
          {#each batch as c (c.index)}
            <button class="chip" class:on={shown === c.index} onclick={() => (shown = c.index)}>
              <span class="mono">#{c.index + 1}</span>
            </button>
          {/each}
        </div>
      {/if}
      <div class="qrbox">
        <Qr text={link(shownCode)} size={220} />
        <p class="big mono">code #{shownCode.index + 1} · {TIER[shownCode.tier].label}</p>
        <p class="sm">Hold the phone up. They scan, they're in. Not here? Send them the link.</p>
      </div>
      <div class="send">
        <ShareLink url={link(shownCode)} title="swaptoad invite" label="Share the link" />
        <button class="btn" onclick={() => copy(shownCode)}>
          <Icon n={copied === shownCode.index ? 'check' : 'copy'} size={18} />
          {copied === shownCode.index ? 'Copied' : 'Copy link'}
        </button>
      </div>
    </div>
  {/if}

  <div class="tabs">
    <button class="tb" class:on={filter === 'open'} onclick={() => (filter = 'open')}>
      Open ({issued.filter((c) => !c.used).length})
    </button>
    <button class="tb" class:on={filter === 'used'} onclick={() => (filter = 'used')}>
      Used ({issued.filter((c) => c.used).length})
    </button>
  </div>

  <div class="rows">
    {#each list.slice(0, 40) as c (c.index)}
      <div class="row">
        <span class="mono cd">code #{c.index + 1}</span>
        <span class="chip src">{TIER[c.tier].label}</span>
        {#if c.used}
          <span class="who"><Icon n="check" size={14} /> redeemed</span>
        {:else}
          <button class="btn btn-sm" onclick={() => (shown = shown === c.index ? null : c.index)} aria-label="Show QR">
            <Icon n="qr" size={15} />
          </button>
          <button class="btn btn-sm" onclick={() => copy(c)} aria-label="Copy link">
            <Icon n={copied === c.index ? 'check' : 'copy'} size={15} />
          </button>
        {/if}
      </div>
    {/each}
    {#if list.length === 0}<p class="sm none">Nothing here.</p>{/if}
  </div>
</Screen>

<style>
  .batch {
    display: grid;
    gap: 0.5rem;
    margin-top: 1rem;
    padding: 0.9rem;
  }
  .batch .chips {
    margin: 0;
  }
  .w {
    width: 100%;
  }
  .brow {
    padding: 0.5rem 0.6rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 14px;
  }
  .brow.on {
    box-shadow: 3px 3px 0 var(--ink);
  }
  .bhead {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0;
    text-align: left;
    background: none;
    border: 0;
  }
  .bhead .mono {
    flex: 1;
    font-weight: 500;
  }
  .url {
    margin: 0.5rem 0 0;
    font-size: 0.72rem;
    word-break: break-all;
    color: var(--color-ink-2);
  }
  .end {
    margin-top: 0.5rem;
  }
  .past {
    margin-top: 0.2rem;
  }
  .send {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 0.5rem;
    margin-top: 0.8rem;
  }
  .send .btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .tiers {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-bottom: 0.7rem;
  }
  .tier {
    display: grid;
    gap: 0.15rem;
    padding: 0.6rem 0.7rem;
    text-align: left;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
  }
  .tier b {
    font-family: var(--font-display);
  }
  .tier small {
    font-size: 0.7rem;
    color: var(--color-ink-2);
  }
  .tier.on {
    background: var(--color-toad-lite);
    box-shadow: 3px 3px 0 var(--ink);
  }
  .gen {
    display: flex;
    gap: 0.5rem;
  }
  .gen .btn {
    flex: 1;
    font-size: 1.05rem;
  }
  .fresh {
    margin-top: 1rem;
    padding: 0.9rem;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin-top: 0.5rem;
  }
  .chip.on {
    background: var(--color-toad);
    color: #fff;
  }
  .qrbox {
    display: grid;
    justify-items: center;
    gap: 0.4rem;
    padding: 1rem 0 0.3rem;
  }
  .big {
    margin: 0;
    font-size: 1.3rem;
    font-weight: 500;
    letter-spacing: 0.06em;
  }
  .sm {
    margin: 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .none {
    padding: 1.5rem 0;
    text-align: center;
  }
  .tabs {
    display: flex;
    gap: 0.4rem;
    margin: 1.4rem 0 0.7rem;
  }
  .tb {
    flex: 1;
    padding: 0.55rem;
    background: transparent;
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    font-family: var(--font-display);
    font-size: 0.82rem;
  }
  .tb.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .rows {
    display: grid;
    gap: 0.35rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.45rem 0.6rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 14px;
  }
  .cd {
    flex: 1;
    font-size: 0.95rem;
    font-weight: 500;
  }
  .src {
    font-size: 0.62rem;
    padding: 0.15rem 0.4rem;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 0.2rem;
    font-size: 0.75rem;
    color: var(--color-toad-deep);
  }
</style>
