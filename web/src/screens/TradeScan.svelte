<script lang="ts">
  import { payloadFrom } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Scanner from '../components/Scanner.svelte'
  import { go } from '../lib/router.svelte'
  import { addressFrom } from '../lib/store.svelte'
  import { t } from '../lib/i18n.svelte'

  let err = $state('')

  function take(text: string) {
    const offer = text.includes('#/t/') ? payloadFrom(text, 't') : null
    const binder = text.includes('#/b/') ? payloadFrom(text, 'b') : null
    const gift = text.includes('#/g/') ? payloadFrom(text, 'g') : null
    if (offer) return go(`/t/${offer}`)
    if (binder) return go(`/b/${binder}`)
    if (gift) return go(`/g/${gift}`)
    const toad = addressFrom(text)
    if (toad) return go(`/send/${toad}`)
    if (text.includes('#/join/')) return (err = t("That's an invite code, you're already in."))
    err = t("That's not a trade code.")
  }
</script>

<Screen showBack backTo="/trade" title={t('Scan a code')}>
  <Scanner onresult={take} hint={t('Point at their offer, their binder or a gift.')} placeholder={t('paste their link')} manualLabel={t('or paste their link')} />
  {#if err}<p class="err a-shake">{err}</p>{/if}
</Screen>

<style>
  .err {
    margin: 1rem 0 0;
    text-align: center;
    color: var(--color-pink);
    font-weight: 800;
  }
</style>
