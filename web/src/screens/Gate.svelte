<script lang="ts">
  import Socials from '../components/Socials.svelte'
  import { isPrivateKey, payloadFrom } from '@swaptoad/sdk'
  import Scanner from '../components/Scanner.svelte'
  import { go } from '../lib/router.svelte'
  import { S, deployment, forgetWallet, importWallet } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'
  import LangSwitch from '../components/LangSwitch.svelte'

  let err = $state('')
  let staff = $state(false)
  let words = $state('')

  function take(text: string) {
    const payload = payloadFrom(text, 'join')
    if (!payload || payload.length < 100) {
      err = t("That's not a swaptoad invite.")
      buzz([30, 40, 30])
      return
    }
    buzz(20)
    go(`/join/${payload}`)
  }

  function staffLogin(mnemonic: string) {
    try {
      importWallet(mnemonic, { handle: 'staff', avatar: '🛠️' })
      go('/admin')
    } catch {
      err = t("That's neither 12 words nor a private key.")
    }
  }

  // a wallet that never got in: an invite failed or was never redeemed
  const stuck = $derived(!!S.wallet && S.member?.tier === 'none' && !S.member?.isAdmin)
</script>

<div class="gate no-bar">
  <!-- the first screen a new player sees, often from a link in the other language -->
  <div class="lsw"><LangSwitch /></div>
  <div class="brand">
    <span class="logo a-bob"><img src="{import.meta.env.BASE_URL}warptoad.webp" alt="warptoad" draggable="false" /></span>
    <h1>swaptoad</h1>
    <p>{t('Get a toad. Trade it at recess. Nobody sees who holds what.')}</p>
  </div>

  {#if stuck}
    <div class="panel stuck">
      <p>{t("This phone has a wallet but it isn't in the event yet. Scan an invite to get in.")}</p>
    </div>
  {/if}

  <Scanner
    onresult={take}
    hint={t('Point at an invite QR, from staff or from someone who already got in.')}
    placeholder={t('paste an invite link')}
    manualLabel={t('or paste the invite link')}
  />

  {#if err}<p class="err a-shake">{err}</p>{/if}

  <div class="links">
    <button class="lnk" onclick={() => go('/restore')}>{t('I had a wallet before')}</button>
    <button class="lnk" onclick={() => (staff = !staff)}>{t('staff access')}</button>
  </div>

  {#if staff}
    <form
      class="panel staffbox"
      onsubmit={(e) => {
        e.preventDefault()
        staffLogin(words)
      }}
    >
      <p class="label">{t('staff seed phrase or private key')}</p>
      <textarea class="field mono" rows="3" bind:value={words} placeholder={t('twelve words, or a private key 0x…')}></textarea>
      <button class="btn btn-sm" type="submit" disabled={!isPrivateKey(words) && words.trim().split(/\s+/).length < 12}>{t('Enter')}</button>
      {#if deployment.dev}
        <button type="button" class="btn btn-sm btn-sun" onclick={() => staffLogin(deployment.dev!.adminMnemonic)}>
          🛠️ local dev admin
        </button>
      {/if}
    </form>
  {/if}

  {#if stuck}
    <button class="lnk forget" onclick={forgetWallet}>{t('forget the wallet on this phone')}</button>
  {/if}

  <div class="soc"><Socials title={t('who made this')} /></div>
</div>

<style>
  .soc {
    margin-top: 1.4rem;
  }
  .gate {
    position: relative;
    grid-area: 1 / 1;
    overflow-y: auto;
    padding: calc(var(--safe-t) + 2rem) 1.2rem calc(2rem + var(--safe-b));
  }
  .lsw {
    position: absolute;
    top: calc(var(--safe-t) + 0.85rem);
    right: 1rem;
  }
  .brand {
    text-align: center;
    margin-bottom: 1.6rem;
  }
  .logo {
    display: inline-block;
    line-height: 0;
  }
  .logo img {
    width: 104px;
    height: 104px;
    filter: drop-shadow(0 4px 0 rgba(36, 27, 18, 0.18));
  }
  h1 {
    font-size: 2.6rem;
    letter-spacing: -0.04em;
    margin-top: 0.3rem;
  }
  .brand p {
    margin: 0.4rem auto 0;
    max-width: 17rem;
    font-size: 0.92rem;
    color: var(--color-ink-2);
  }
  .stuck {
    padding: 0.8rem 1rem;
    margin-bottom: 1rem;
    background: var(--color-sun);
    font-size: 0.86rem;
  }
  .stuck p {
    margin: 0;
  }
  .err {
    margin: 1rem 0 0;
    text-align: center;
    color: var(--color-pink);
    font-weight: 800;
  }
  .links {
    display: flex;
    justify-content: center;
    gap: 1.2rem;
    margin-top: 1.6rem;
  }
  .lnk {
    background: none;
    border: 0;
    font-size: 0.78rem;
    color: var(--color-ink-3);
    text-decoration: underline;
  }
  .forget {
    display: block;
    margin: 1rem auto 0;
  }
  .staffbox {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.8rem;
    padding: 0.9rem;
  }
  .staffbox .label {
    margin: 0;
  }
  textarea {
    resize: none;
    font-size: 0.85rem;
  }
</style>
