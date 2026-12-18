<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import { go } from '../lib/router.svelte'
  import { importWallet, rebuildWallet, refresh } from '../lib/store.svelte'
  import { AVATARS, pick } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  let words = $state('')
  let handle = $state('')
  let err = $state('')
  const count = $derived(words.trim() ? words.trim().split(/\s+/).length : 0)

  async function restore() {
    try {
      importWallet(words, { handle: handle.trim() || 'toad', avatar: pick(AVATARS) })
      await refresh()
      go('/collection')
      // cards and Flies come back from the chain, the progress bar shows it
      rebuildWallet()
    } catch {
      err = t("Those words don't make a wallet. Check the spelling.")
    }
  }
</script>

<Screen showBack backTo="/gate" lang title={t('Bring your wallet back')}>
  <p class="lead">{t('Type the 12 words you saved from the Me screen.')}</p>
  <textarea class="field mono" rows="4" bind:value={words} placeholder={t('apple banana …')} autocapitalize="off" spellcheck="false"
  ></textarea>
  <p class="cnt">{t('{n} / 12 words', { n: count })}</p>
  <input class="field" bind:value={handle} maxlength="14" placeholder={t('your handle')} autocapitalize="off" />

  <div class="panel heads">
    <p>
      <b>{t('Heads up:')}</b>
      {t("your cards and flies come back from the chain, that takes a minute. Open gift links and offer codes you made don't, make new ones.")}
    </p>
  </div>

  {#if err}<p class="err a-shake">{err}</p>{/if}
  <button class="btn btn-lg btn-go full" disabled={count !== 12} onclick={restore}>{t('Restore')}</button>
</Screen>

<style>
  .lead {
    margin: 0 0 0.8rem;
    color: var(--color-ink-2);
    font-size: 0.92rem;
  }
  textarea {
    resize: none;
  }
  .cnt {
    margin: 0.3rem 0 0.8rem;
    font-size: 0.75rem;
    color: var(--color-ink-3);
    text-align: right;
  }
  .heads {
    margin: 1rem 0;
    padding: 0.8rem 1rem;
    background: var(--color-sun);
    font-size: 0.82rem;
  }
  .heads p {
    margin: 0;
  }
  .err {
    color: var(--color-pink);
    font-weight: 800;
    text-align: center;
  }
  .full {
    width: 100%;
  }
</style>
