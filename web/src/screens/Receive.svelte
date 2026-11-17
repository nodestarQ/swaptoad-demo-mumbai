<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Qr from '../components/Qr.svelte'
  import { origin, registerAddress, toadAddress } from '../lib/store.svelte'
  import { buzz } from '../lib/util'

  const address = toadAddress()
  // a phone camera opens the app's send screen with it
  const link = `${origin()}#/send/${address}`
  // the address in groups of 4 after the prefix, easier to compare by eye
  const groups = address.slice(5).match(/.{1,4}/g) ?? []

  let status = $state<'setting' | 'ready' | 'failed'>('setting')
  let copied = $state(false)

  async function setUp() {
    status = 'setting'
    try {
      await registerAddress()
      status = 'ready'
    } catch (e) {
      console.warn('registering the toad address failed', e)
      status = 'failed'
    }
  }
  setUp()

  async function copy() {
    try {
      await navigator.clipboard.writeText(address)
      copied = true
      buzz()
      setTimeout(() => (copied = false), 1600)
    } catch {
      /* no clipboard here */
    }
  }

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: 'My toad address', text: address, url: link })
      else await copy()
    } catch {
      /* closed the share sheet */
    }
  }
</script>

<Screen showBack backTo="/collection" title="Receive">
  <div class="mid">
    <Qr text={link} size={240} />
    <p class="addr mono" aria-label={address}><b>toad1</b>{#each groups as g}<span>{g}</span>{/each}</p>
    {#if status === 'setting'}
      <p class="sm">Setting up your address…</p>
    {:else if status === 'failed'}
      <p class="warn">Couldn't set up your address just now. Nobody can send to it until this works.</p>
      <button class="btn w" onclick={setUp}>Try again</button>
    {/if}
    <button class="btn btn-go w" onclick={share} disabled={status !== 'ready'}>Share my address</button>
    <button class="btn w" onclick={copy} disabled={status !== 'ready'}>{copied ? 'Copied ✓' : 'Copy'}</button>
    <p class="sm">
      Anyone with this address can send you flies. They show up here by themselves, you don't have to do anything.
      Nobody else can see who sent what to whom.
    </p>
    <p class="sm pq">
      The message that tells your phone about it is locked twice: with ML-KEM-768, a post-quantum scheme, and with
      the usual elliptic curve encryption. Someone recording the chain today can't open it later with a quantum
      computer.
    </p>
  </div>
</Screen>

<style>
  .mid {
    display: grid;
    justify-items: center;
    gap: 0.7rem;
    text-align: center;
  }
  .addr {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.15rem 0.45rem;
    max-width: 20rem;
    margin: 0;
    font-size: 0.95rem;
    word-break: break-all;
  }
  .sm {
    margin: 0;
    font-size: 0.82rem;
    color: var(--color-ink-2);
  }
  .pq {
    font-size: 0.74rem;
  }
  .warn {
    margin: 0;
    color: var(--color-pink);
    font-weight: 800;
    font-size: 0.85rem;
  }
  .w {
    width: 100%;
  }
</style>
