<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  // the Flies coin: a gold disc with a fly on it. `size` in px, the emoji scales with it
  let { size = 20 }: { size?: number } = $props()
</script>

<span class="coin" style="--s:{size}px" aria-label={t('Flies')}>🪰</span>

<style>
  .coin {
    display: inline-grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--s);
    height: var(--s);
    font-size: calc(var(--s) * 0.58);
    line-height: 1;
    vertical-align: middle;
    border-radius: 999px;
    border: max(1.5px, calc(var(--s) * 0.08)) solid var(--ink);
    background:
      radial-gradient(circle at 32% 28%, #fff7c2 0 12%, transparent 30%),
      radial-gradient(circle at 50% 50%, #ffd54a 0 55%, #f0a91b 75%, #c97f08 100%);
    box-shadow:
      inset 0 0 0 calc(var(--s) * 0.06) #ffe48a,
      0 calc(var(--s) * 0.06) 0 var(--ink);
  }
</style>
