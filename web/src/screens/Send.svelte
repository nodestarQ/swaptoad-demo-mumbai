<script lang="ts">
  import type { Bundle } from '@swaptoad/sdk'
  import { parseEther } from 'viem'
  import Screen from '../components/Screen.svelte'
  import Scanner from '../components/Scanner.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import Card from '../components/Card.svelte'
  import Icon from '../components/Icon.svelte'
  import { go, query, seg } from '../lib/router.svelte'
  import {
    addressFrom,
    fliesSpendable,
    fmtFlies,
    isLocked,
    lookupAddress,
    owned,
    run,
    sendCardToAddress,
    sendToAddress,
    toadAddress,
    toast,
    wallet,
  } from '../lib/store.svelte'
  import { cardOf } from '../lib/pool'
  import { buzz } from '../lib/util'

  // /send/<toad address> from a scanned QR or a shared link, /send?card=<id> from a card's page
  let typed = $state(seg()[1] ?? '')
  let what = $state<'flies' | 'card'>(query('card') ? 'card' : 'flies')
  let how = $state<'address' | 'link'>('address')
  let cardId = $state(query('card') ?? '')
  let amount = $state('')
  let scanning = $state(false)
  let looking = $state(false)
  let err = $state('')

  const mine = toadAddress()
  const address = $derived(addressFrom(typed))
  const balance = $derived(fliesSpendable())
  // on offer means locked: those come off the table first
  const cards = $derived(owned().filter((c) => !isLocked(c)))
  const lockedCount = $derived(owned().length - cards.length)
  const card = $derived(cards.find((c) => c.id === cardId))
  const wei = $derived.by(() => {
    try {
      const v = parseEther(amount.trim().replace(',', '.'))
      return v > 0n ? v : null
    } catch {
      return null
    }
  })
  const short = (a: string) => `${a.slice(0, 9)}…${a.slice(-6)}`

  const thingOk = $derived(what === 'card' ? !!card : wei !== null && wei <= balance)
  const ready = $derived(thingOk && (how === 'link' || !!address) && !looking)

  function scanned(text: string) {
    if (!addressFrom(text)) {
      err = "That's not a toad address."
      return
    }
    typed = text
    scanning = false
    err = ''
  }

  async function toAddress() {
    // the card leaves `cards` once it's sent: keep it for the toast
    const c = card
    if (!address || (what === 'card' && !c)) return
    if (address === mine) return void (err = "That's your own address.")
    looking = true
    let to: Bundle | null = null
    try {
      to = await lookupAddress(address)
    } catch (e) {
      err = e instanceof Error ? e.message : String(e)
      return
    } finally {
      looking = false
    }
    if (!to) return void (err = "That address isn't set up yet. Ask them to open Receive in their app once.")
    const ok = c && what === 'card' ? await sendCardToAddress(to, c.id) : await sendToAddress(to, wei!)
    if (!ok) return
    buzz([20, 40, 60])
    toast(c && what === 'card' ? `Sent ${cardOf(c.tokenId).name} #${c.tokenId}` : `Sent ${fmtFlies(wei!)} 🪰`)
    go('/collection', { replace: true })
  }

  async function asLink() {
    const c = card
    const rec = await run(
      'Wrapping the gift',
      'one proof, then only the link can open it',
      () => (c && what === 'card' ? wallet().giftCard(c.id) : wallet().giftFlies(wei!)),
      true,
    )
    if (!rec) return
    buzz([20, 40, 60])
    go(`/gift?id=${rec.id}`, { replace: true })
  }

  function send() {
    err = ''
    if (how === 'link') asLink()
    else toAddress()
  }
</script>

{#snippet chips(value: string, set: (v: string) => void, options: [string, string][])}
  <div class="kinds">
    {#each options as [v, label]}
      <button class="chip" class:on={value === v} onclick={() => { buzz(8); set(v) }}>{label}</button>
    {/each}
  </div>
{/snippet}

<Screen tabs title="Send" sub="Flies or a card, to someone's toad address or as a gift link.">
  {#if scanning}
    <Scanner onresult={scanned} hint="Point at their toad address." placeholder="paste their address" manualLabel="or paste their address" />
    <button class="btn w" onclick={() => (scanning = false)}>Cancel</button>
  {:else}
    <button class="panel me" onclick={() => go('/receive')}>
      <Icon n="qr" size={22} />
      <span class="txt">
        <b>Receive</b>
        <small class="mono">{short(mine)}</small>
      </span>
      <Icon n="right" size={18} />
    </button>

    <p class="label">what</p>
    {@render chips(what, (v) => (what = v as typeof what), [['flies', '🪰 flies'], ['card', '🃏 a card']])}
    {#if what === 'flies'}
      <div class="amount">
        <FlyCoin size={34} />
        <input class="field mono" bind:value={amount} inputmode="decimal" placeholder="how many flies" />
      </div>
      <p class="sm">You have {fmtFlies(balance)}.</p>
      {#if wei !== null && wei > balance}<p class="warn">You only have {fmtFlies(balance)}.</p>{/if}
    {:else if cards.length === 0}
      <p class="sm">{lockedCount ? 'All your cards are on offer. Take one off the table first.' : 'No cards in your binder yet.'}</p>
    {:else}
      <div class="grid">
        {#each cards as c (c.id)}
          <div class="pick">
            <Card id={c.tokenId} w={96} selected={cardId === c.id} onclick={() => { buzz(8); cardId = c.id }} />
            <span class="mono">#{String(c.tokenId).padStart(4, '0')}</span>
          </div>
        {/each}
      </div>
      {#if lockedCount}<p class="sm">{lockedCount} on offer, not shown. Take them off the table to send them.</p>{/if}
    {/if}

    <p class="label">how</p>
    {@render chips(how, (v) => (how = v as typeof how), [['address', 'to their address'], ['link', '🎁 as a gift link']])}
    {#if how === 'address'}
      <div class="to">
        <input class="field mono" bind:value={typed} placeholder="toad1…" autocomplete="off" autocapitalize="off" spellcheck="false" />
        <button class="btn rnd" onclick={() => (scanning = true)} aria-label="Scan their code"><Icon n="scan" size={20} /></button>
      </div>
      {#if typed.trim() && !address}
        <p class="warn">That isn't a toad address, check for a typo.</p>
      {:else if address}
        <p class="sm">to {short(address)}</p>
      {/if}
      <p class="sm">They get it without doing anything. Nobody else sees who sent what to whom. There's no taking it back.</p>
    {:else}
      <p class="sm">You get a link. Whoever opens it first gets the {what === 'card' ? 'card' : 'flies'}. Until then you can take it back.</p>
    {/if}

    {#if err}<p class="warn a-shake">{err}</p>{/if}
    <button class="btn btn-lg btn-go w go" disabled={!ready} onclick={send}>
      {looking ? 'Looking up their address…' : how === 'link' ? 'Wrap it up 🎁' : 'Send'}
    </button>
  {/if}
</Screen>

<style>
  .me {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    padding: 0.7rem 0.9rem;
    margin-bottom: 1.1rem;
    text-align: left;
  }
  .me .txt {
    display: grid;
    flex: 1;
  }
  .me small {
    font-size: 0.78rem;
    color: var(--color-ink-2);
  }
  .label {
    margin: 0 0 0.4rem;
  }
  .kinds {
    display: flex;
    gap: 0.4rem;
    margin-bottom: 0.8rem;
  }
  .kinds .chip.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .amount {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.4rem;
  }
  .amount input {
    flex: 1;
    font-size: 1.2rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.7rem 0.5rem;
    justify-items: center;
    margin-bottom: 0.6rem;
  }
  .pick {
    display: grid;
    justify-items: center;
    gap: 0.2rem;
    font-size: 0.75rem;
  }
  .to {
    display: flex;
    gap: 0.5rem;
    margin-bottom: 0.5rem;
  }
  .to input {
    flex: 1;
    min-width: 0;
    font-size: 0.85rem;
  }
  .sm {
    margin: 0 0 0.8rem;
    font-size: 0.82rem;
    color: var(--color-ink-2);
  }
  .warn {
    margin: 0 0 0.6rem;
    color: var(--color-pink);
    font-weight: 800;
    font-size: 0.85rem;
  }
  .w {
    width: 100%;
  }
  .go {
    margin-bottom: 6rem;
  }
</style>
