<script lang="ts">
  import { fade } from 'svelte/transition'
  import { S } from '../lib/store.svelte'
  import { t } from '../lib/i18n.svelte'

  // what the toad mutters while bb.js grinds
  const LINES = [
    'counting warts',
    'hiding the evidence',
    'scribbling a zk proof',
    'checking nobody is looking',
    'folding the note into a paper plane',
    'whispering to the merkle tree',
  ]

  let ms = $state(0)
  $effect(() => {
    const id = setInterval(() => (ms = Date.now() - (S.busy?.since ?? Date.now())), 100)
    return () => clearInterval(id)
  })
  const line = $derived(LINES[Math.floor(ms / 1800) % LINES.length])
</script>

<div class="wrap" transition:fade={{ duration: 140 }}>
  <div class="box a-pop">
    <span class="toad"><img src="{import.meta.env.BASE_URL}warptoad.webp" alt="" draggable="false" /></span>
    <h2>{S.busy?.title}</h2>
    <p class="sub">{S.busy?.sub}</p>
    {#if S.busy?.proving}
      <p class="line">{t(line)}…</p>
      <p class="secs mono">{(ms / 1000).toFixed(1)}s</p>
    {/if}
  </div>
</div>

<style>
  .wrap {
    position: absolute;
    inset: 0;
    z-index: 80;
    display: grid;
    place-items: center;
    padding: 1.5rem;
    background: rgba(36, 27, 18, 0.45);
  }
  .box {
    width: 100%;
    max-width: 18rem;
    padding: 1.4rem 1.2rem 1.2rem;
    text-align: center;
    background: var(--color-paper);
    border: 3px solid var(--ink);
    border-radius: 26px;
    box-shadow: 5px 5px 0 var(--ink);
  }
  .toad {
    display: inline-block;
    line-height: 0;
    animation: hop 0.9s cubic-bezier(0.3, 1.6, 0.5, 1) infinite;
  }
  .toad img {
    width: 72px;
    height: 72px;
  }
  @keyframes hop {
    0%,
    100% {
      transform: translateY(0) scaleY(1);
    }
    30% {
      transform: translateY(-16px) scaleY(1.06);
    }
    60% {
      transform: translateY(0) scaleY(0.9);
    }
  }
  h2 {
    margin-top: 0.4rem;
    font-size: 1.3rem;
  }
  .sub {
    margin: 0.3rem 0 0;
    font-size: 0.86rem;
    color: var(--color-ink-2);
  }
  .line {
    margin: 0.8rem 0 0;
    font-size: 0.82rem;
    color: var(--color-toad-deep);
  }
  .secs {
    margin: 0.2rem 0 0;
    font-size: 0.75rem;
    color: var(--color-ink-3);
  }
</style>
