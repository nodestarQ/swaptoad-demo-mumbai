<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Qr from '../components/Qr.svelte'
  import { origin, registerAddress, toadAddress } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  const address = toadAddress()
  // a phone camera opens the app's send screen with it
  const link = `${origin()}#/send/${address}`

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
      if (navigator.share) await navigator.share({ title: t('My toad address'), text: address, url: link })
      else await copy()
    } catch {
      /* closed the share sheet */
    }
  }
</script>

<Screen showBack backTo="/send" title={t('Receive')}>
  <div class="mid">
    <Qr text={link} size={240} />
    <p class="addr mono">{address}</p>
    {#if status === 'setting'}
      <p class="sm">{t('Setting up your address…')}</p>
    {:else if status === 'failed'}
      <p class="warn">{t("Couldn't set up your address just now. Nobody can send to it until this works.")}</p>
      <button class="btn w" onclick={setUp}>{t('Try again')}</button>
    {/if}
    <button class="btn btn-go w" onclick={share} disabled={status !== 'ready'}>{t('Share my address')}</button>
    <button class="btn w" onclick={copy} disabled={status !== 'ready'}>{copied ? t('Copied ✓') : t('Copy')}</button>
    <p class="sm">
      {t("Anyone with this address can send you flies. They show up here by themselves, you don't have to do anything. Nobody else can see who sent what to whom.")}
    </p>
    <p class="sm pq">
      {t("The message that tells your phone about it is locked twice: with ML-KEM-768, a post-quantum scheme, and with the usual elliptic curve encryption. Someone recording the chain today can't open it later with a quantum computer.")}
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
  /* one piece, the way it copies: it only breaks where the line ends */
  .addr {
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
