<script lang="ts">
  import { mnemonicToAccount } from 'viem/accounts'
  import { newMnemonic } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import Burst from '../components/Burst.svelte'
  import Icon from '../components/Icon.svelte'
  import { go } from '../lib/router.svelte'
  import { S, humanize, owned, toast, wallet } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  let addr = $state('')
  let freshWords = $state('')
  let step = $state<'pick' | 'moving' | 'done'>('pick')
  let done = $state(0)
  let total = $state(0)

  const cards = $derived(owned())
  const ok = $derived(/^0x[a-fA-F0-9]{40}$/.test(addr.trim()))
  const open = $derived(S.stats?.withdrawOpen ?? false)

  /** a brand new wallet for the NFTs. Its words are the only way to reach them, so they get shown */
  function fresh() {
    freshWords = newMnemonic()
    addr = mnemonicToAccount(freshWords).address
    buzz(12)
  }

  async function move() {
    const list = [...cards]
    total = list.length
    done = 0
    step = 'moving'
    for (const c of list) {
      try {
        await wallet().withdraw(c.id, addr.trim() as `0x${string}`)
        done++
      } catch (e) {
        toast(humanize(e), true)
        step = done > 0 ? 'done' : 'pick'
        return
      }
    }
    buzz([30, 60, 120])
    step = 'done'
  }
</script>

<Screen showBack backTo="/me" title={t('Take your toads')}>
  {#if step === 'pick'}
    {#if !open}
      <div class="panel warn">
        <Icon n="clock" size={18} />
        <p>{t('Withdrawals open when the event ends. Until then your toads stay in the pool.')}</p>
      </div>
    {/if}
    <p class="lead">
      {t('Every card leaves the pool as the real NFT, to an address you pick. Use one that has never touched this event and the trail stops here. One proof per card.')}
    </p>

    <div class="strip">
      {#each cards as c (c.id)}<Card id={c.tokenId} w={70} />{/each}
    </div>
    <p class="cnt">{cards.length === 1 ? t('1 card to move') : t('{n} cards to move', { n: cards.length })}</p>

    <p class="label sec">{t('destination')}</p>
    <input class="field mono ad" bind:value={addr} placeholder="0x…" autocapitalize="off" autocomplete="off" />
    <button class="btn btn-sm mk" onclick={fresh}>
      <Icon n="sparkle" size={16} /> {t('make me a fresh one')}
    </button>
    {#if freshWords}
      <div class="panel words">
        <p class="label">{t("the new wallet's 12 words")}</p>
        <p class="mono">{freshWords}</p>
        <p class="tiny">{t("Write these down before you move anything. They're the only key to that address.")}</p>
      </div>
    {/if}

    <div class="panel warn">
      <Icon n="shield" size={18} />
      <p>{t('Reusing a wallet people already know is yours undoes the whole point.')}</p>
    </div>

    <button class="btn btn-lg btn-go w" disabled={!ok || cards.length === 0 || !open} onclick={move}>
      {t('Move {n} out', { n: cards.length })}
    </button>
  {:else if step === 'moving'}
    <div class="mid">
      <div class="spin"></div>
      <p class="big">{t('Moving out… {done}/{total}', { done, total })}</p>
      <p class="sm mono">{t('one proof per card, made on this phone')}</p>
    </div>
  {:else}
    <div class="mid rel">
      <Burst emoji={['🐸', '✨', '🚪']} n={16} />
      <p class="em">🫥</p>
      <p class="big">{t('Gone quiet.')}</p>
      <p class="sm">
        {done === 1 ? t('1 toad now sits at an address nobody here has seen before.') : t('{n} toads now sit at an address nobody here has seen before.', { n: done })}
      </p>
      <p class="ad2 mono">{S.wallet?.withdrawnTo}</p>
      <button class="btn btn-lg btn-go w" onclick={() => go('/me')}>{t('Done')}</button>
    </div>
  {/if}
</Screen>

<style>
  .lead {
    margin: 0 0 1.2rem;
    font-size: 0.92rem;
    line-height: 1.5;
    color: var(--color-ink-2);
  }
  .strip {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    padding-bottom: 0.4rem;
  }
  .cnt {
    margin: 0.5rem 0 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .sec {
    margin: 1.4rem 0 0.5rem;
  }
  .ad {
    font-size: 0.8rem;
  }
  .mk {
    margin-top: 0.5rem;
  }
  .words {
    margin: 0.7rem 0;
    padding: 0.8rem 0.9rem;
    background: var(--color-sun);
    font-size: 0.85rem;
  }
  .words p {
    margin: 0.2rem 0;
  }
  .tiny {
    font-size: 0.72rem;
  }
  .warn {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    margin: 1.2rem 0;
    padding: 0.85rem 0.95rem;
    background: var(--color-paper-2);
  }
  .warn p {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .w {
    width: 100%;
  }
  .mid {
    display: grid;
    justify-items: center;
    gap: 0.6rem;
    text-align: center;
    padding-top: 2.5rem;
  }
  .rel {
    position: relative;
  }
  .em {
    margin: 0;
    font-size: 3.2rem;
  }
  .big {
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.5rem;
  }
  .sm {
    margin: 0;
    max-width: 19rem;
    font-size: 0.9rem;
    color: var(--color-ink-2);
  }
  .tiny {
    margin: 0.4rem 0 0;
    font-size: 0.7rem;
    color: var(--color-ink-3);
  }
  .ad2 {
    margin: 0.3rem 0 1rem;
    font-size: 0.68rem;
    word-break: break-all;
    color: var(--color-ink-3);
    max-width: 18rem;
  }
  .spin {
    width: 54px;
    height: 54px;
    border: 6px solid var(--color-paper-2);
    border-top-color: var(--color-toad);
    border-radius: 999px;
    animation: spin-slow 900ms linear infinite;
  }
</style>
