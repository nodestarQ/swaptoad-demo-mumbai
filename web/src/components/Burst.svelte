<script lang="ts">
  let { emoji = ['✨', '🎉', '⭐', '💚'], n = 18 }: { emoji?: string[]; n?: number } = $props()
  const bits = $derived(Array.from({ length: n }, (_, i) => ({
    e: emoji[i % emoji.length],
    a: (360 / n) * i + Math.random() * 12,
    d: 90 + Math.random() * 90,
    t: Math.random() * 160,
    s: 0.7 + Math.random() * 0.8,
  })))
</script>

<div class="burst" aria-hidden="true">
  {#each bits as b}
    <span style="--a:{b.a}deg; --d:{b.d}px; --t:{b.t}ms; --s:{b.s}">{b.e}</span>
  {/each}
</div>

<style>
  .burst {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
    z-index: 5;
  }
  span {
    position: absolute;
    font-size: 1.5rem;
    animation: fly 1100ms cubic-bezier(0.15, 0.8, 0.3, 1) var(--t) forwards;
    opacity: 0;
  }
  @keyframes fly {
    0% {
      transform: rotate(var(--a)) translateY(0) scale(0.2);
      opacity: 1;
    }
    70% {
      opacity: 1;
    }
    100% {
      transform: rotate(var(--a)) translateY(calc(var(--d) * -1)) scale(var(--s));
      opacity: 0;
    }
  }
</style>
