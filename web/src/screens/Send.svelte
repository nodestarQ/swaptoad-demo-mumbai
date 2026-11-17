<script lang="ts">
  import type { Bundle } from '@swaptoad/sdk'
  import { parseEther } from 'viem'
  import Screen from '../components/Screen.svelte'
  import Scanner from '../components/Scanner.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import { go, seg } from '../lib/router.svelte'
  import { addressFrom, fliesSpendable, fmtFlies, lookupAddress, sendToAddress, toadAddress, toast } from '../lib/store.svelte'
  import { buzz } from '../lib/util'

  // /send/<toad address> from a scanned QR or a shared link
  let typed = $state(seg()[1] ?? '')
  let scanning = $state(false)
  let amount = $state('')
  let looking = $state(false)
  let err = $state('')

  const address = $derived(addressFrom(typed))
  const mine = toadAddress()
  const wei = $derived.by(() => {
    try {
      const v = parseEther(amount.trim().replace(',', '.'))
      return v > 0n ? v : null
    } catch {
      return null
    }
  })
  const balance = $derived(fliesSpendable())
  const short = (a: string) => `${a.slice(0, 9)}…${a.slice(-6)}`

  function scanned(text: string) {
    if (!addressFrom(text)) {
      err = "That's not a toad address."
      return
    }
    typed = text
    scanning = false
    err = ''
  }

  async function send() {
    if (!address || wei === null) return
    err = ''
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
    if (await sendToAddress(to, wei)) {
      buzz([20, 40, 60])
      toast(`Sent ${fmtFlies(wei)} 🪰`)
      go('/collection', { replace: true })
    }
  }
</script>

<Screen showBack backTo="/collection" title="Send flies">
  {#if scanning}
    <Scanner onresult={scanned} hint="Point at their toad address." placeholder="paste their address" manualLabel="or paste their address" />
    <button class="btn w" onclick={() => (scanning = false)}>Cancel</button>
  {:else}
    <div class="what">
      <FlyCoin size={64} />
      <div class="amount">
        <input class="field mono" bind:value={amount} inputmode="decimal" placeholder="how many flies" />
      </div>
      <p class="sm">You have {fmtFlies(balance)}.</p>
    </div>
    <label class="to">
      <span class="sm">to</span>
      <input class="field mono" bind:value={typed} placeholder="toad1…" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </label>
    {#if typed.trim() && !address}
      <p class="warn">That isn't a toad address, check for a typo.</p>
    {:else if address}
      <p class="sm">to {short(address)}</p>
    {/if}
    <button class="btn w" onclick={() => (scanning = true)}>Scan their code</button>
    {#if wei !== null && wei > balance}<p class="warn">You only have {fmtFlies(balance)}.</p>{/if}
    {#if err}<p class="warn a-shake">{err}</p>{/if}
    <p class="sm">They get it without doing anything. Nobody else sees who sent what to whom. There's no taking it back.</p>
    <button class="btn btn-lg btn-go w" disabled={!address || wei === null || wei > balance || looking} onclick={send}>
      {looking ? 'Looking up their address…' : 'Send'}
    </button>
  {/if}
</Screen>

<style>
  .what {
    display: grid;
    justify-items: center;
    gap: 0.7rem;
    margin: 0.5rem 0 1rem;
    text-align: center;
  }
  .amount input {
    width: 12rem;
    font-size: 1.3rem;
    text-align: center;
  }
  .to {
    display: grid;
    gap: 0.3rem;
    margin-bottom: 0.5rem;
  }
  .to input {
    width: 100%;
    font-size: 0.85rem;
  }
  .sm {
    margin: 0 0 0.6rem;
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
    margin-bottom: 0.6rem;
  }
</style>
