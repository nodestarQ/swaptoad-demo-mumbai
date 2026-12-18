<script lang="ts">
  import { decodeBinder } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import { go } from '../lib/router.svelte'
  import { owned } from '../lib/store.svelte'
  import { t } from '../lib/i18n.svelte'

  let { payload }: { payload: string } = $props()

  const binder = $derived.by(() => {
    try {
      return decodeBinder(payload)
    } catch {
      return null
    }
  })
  const mine = $derived(new Set(owned().map((c) => c.tokenId)))
</script>

<Screen showBack backTo="/trade" title={binder ? `${binder.avatar} ${binder.handle}` : t('Binder')} sub={t('Tap the one you want')}>
  {#if !binder}
    <p class="bad">{t("That binder code didn't read right.")}</p>
  {:else if binder.tokenIds.length === 0}
    <p class="bad">{t('Their binder is empty.')}</p>
  {:else}
    <div class="grid">
      {#each binder.tokenIds as id (id)}
        <Card {id} w={140} dim={mine.has(id)} onclick={() => go(`/trade/offer?want=${id}&from=${payload}`)} />
      {/each}
    </div>
    <p class="sm">{t('Faded ones you already have.')}</p>
  {/if}
</Screen>

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 1rem 0.7rem;
    justify-items: center;
  }
  .bad,
  .sm {
    text-align: center;
    color: var(--color-ink-2);
  }
  .sm {
    font-size: 0.8rem;
    margin-top: 1rem;
  }
</style>
