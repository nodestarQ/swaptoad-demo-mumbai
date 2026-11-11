<script lang="ts">
  import { qrPath } from '../lib/qr'
  let { text, size = 200 }: { text: string; size?: number } = $props()
  const q = $derived(qrPath(text))
</script>

<div class="qr" style="--s:{size}px">
  <svg viewBox="-2 -2 {q.n + 4} {q.n + 4}" shape-rendering="crispEdges">
    <path d={q.d} fill="#241B12" />
  </svg>
</div>

<style>
  .qr {
    width: var(--s);
    height: var(--s);
    padding: 8px;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  svg {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
