<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import { go } from '../lib/router.svelte'
  import { S, humanize, takeBatch } from '../lib/store.svelte'
  import { t } from '../lib/i18n.svelte'

  // a batch link, see sdk/src/batch.ts: the relayer hands out one of its codes, then it's the normal join
  let { id }: { id: string } = $props()

  // the error itself, put into words on screen: a switch of language words it again
  let failed = $state<{ e: unknown } | null>(null)
  const why = $derived(failed && humanize(failed.e))
  $effect(() => {
    // in already: App sends them on, no spot taken for nothing
    if (S.member && (S.member.isAdmin || S.member.tier !== 'none')) return
    takeBatch(id).then(
      (payload) => go(`/join/${payload}`, { replace: true }),
      (e) => (failed = { e }),
    )
  })
</script>

<Screen showBack backTo="/gate" lang>
  <div class="hero">
    {#if !why}
      <span class="stamp">{t('getting you a spot…')}</span>
    {:else}
      <span class="stamp bad a-shake">{t('no luck')}</span>
      <h1>{t('Hmm.')}</h1>
      <p class="why">{why}</p>
      <button class="btn" onclick={() => go('/gate')}>{t('Scan a code instead')}</button>
    {/if}
  </div>
</Screen>

<style>
  .hero {
    text-align: center;
    margin: 0.5rem 0 1.4rem;
  }
  .stamp {
    display: inline-block;
    padding: 0.3rem 0.8rem;
    background: var(--color-sun);
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    font-family: var(--font-display);
    font-size: 0.75rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    box-shadow: 2px 2px 0 var(--ink);
  }
  .stamp.bad {
    background: #ffd2de;
  }
  h1 {
    font-size: 2.4rem;
    margin-top: 0.7rem;
  }
  .why {
    margin: 0.5rem 0 1.2rem;
    color: var(--color-ink-2);
  }
</style>
