<script lang="ts">
  import Card from './Card.svelte'
  import FlyCoin from './FlyCoin.svelte'
  import { fmtFlies } from '../lib/store.svelte'

  // one side of a trade: a card, or Flies when `flies` (wei) is set
  let { tokenId, flies, w = 54, dim = false }: { tokenId: number; flies?: string | bigint; w?: number; dim?: boolean } = $props()
</script>

{#if flies}
  <span class="fl" style="--w:{w}px" class:dim>
    <FlyCoin size={Math.round(w * 0.55)} />
    <b>{fmtFlies(BigInt(flies))}</b>
  </span>
{:else}
  <Card id={tokenId} {w} {dim} />
{/if}

<style>
  .fl {
    display: inline-grid;
    justify-items: center;
    align-content: center;
    gap: 0.2rem;
    width: var(--w);
    aspect-ratio: 63 / 88;
  }
  .fl b {
    font-family: var(--font-display);
    font-size: calc(var(--w) * 0.24);
    line-height: 1;
  }
  .dim {
    opacity: 0.45;
  }
</style>
