<script lang="ts">
  import type { Snippet } from 'svelte'
  import { fade, fly } from 'svelte/transition'
  import Icon from './Icon.svelte'
  import { t } from '../lib/i18n.svelte'

  let {
    open = $bindable(false),
    title = '',
    onclose,
    children,
  }: { open?: boolean; title?: string; onclose?: () => void; children: Snippet } = $props()

  function close() {
    open = false
    onclose?.()
  }
</script>

{#if open}
  <div class="wrap">
    <button class="scrim" transition:fade={{ duration: 160 }} onclick={close} aria-label={t('Close')}
    ></button>
    <div class="sheet no-bar" transition:fly={{ y: 400, duration: 260, opacity: 1 }}>
      <div class="grip"></div>
      <div class="hd">
        <h2>{title}</h2>
        <button class="btn btn-sm rnd" onclick={close} aria-label={t('Close')}>
          <Icon n="x" size={18} />
        </button>
      </div>
      {@render children()}
    </div>
  </div>
{/if}

<style>
  .wrap {
    position: absolute;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-end;
  }
  .scrim {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgba(36, 27, 18, 0.42);
  }
  .sheet {
    position: relative;
    width: 100%;
    max-height: 82%;
    overflow-y: auto;
    padding: 0.5rem 1rem calc(1.4rem + var(--safe-b));
    background: var(--color-paper);
    border-top: 3px solid var(--ink);
    border-radius: 26px 26px 0 0;
  }
  .grip {
    width: 44px;
    height: 5px;
    margin: 0.35rem auto 0.6rem;
    border-radius: 999px;
    background: var(--color-ink-3);
  }
  .hd {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.9rem;
  }
  h2 {
    font-size: 1.25rem;
  }
  .rnd {
    padding: 0.4rem;
    border-radius: 999px;
  }
</style>
