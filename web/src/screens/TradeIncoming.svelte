<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Side from '../components/Side.svelte'
  import Icon from '../components/Icon.svelte'
  import Burst from '../components/Burst.svelte'
  import { go } from '../lib/router.svelte'
  import { fmtFlies, humanize, run, wallet } from '../lib/store.svelte'
  import { buzz } from '../lib/util'

  let { payload }: { payload: string } = $props()

  type Info = Awaited<ReturnType<ReturnType<typeof wallet>['inspectOffer']>>
  let info = $state<Info | null>(null)
  let bad = $state('')
  let step = $state<'look' | 'done'>('look')

  $effect(() => {
    wallet()
      .inspectOffer(payload)
      .then((i) => (info = i))
      .catch((e) => (bad = humanize(e)))
  })

  const problem = $derived.by(() => {
    if (!info) return ''
    if (!info.lockExists) return "That card isn't in this event's pool."
    if (info.taken) return 'Too late, that card already moved.'
    if (info.expired) return 'This offer expired. Ask them for a fresh code.'
    if (info.offer.paymentFlies) return info.canPayFlies ? '' : `They want ${fmtFlies(info.offer.paymentFlies)} flies, and you don't have that many.`
    if (!info.payCard && info.lockedPayCard) return `Your #${info.offer.paymentTokenId} is on offer somewhere else. Take it off the table first.`
    if (!info.payCard) return `They want #${info.offer.paymentTokenId}, and you don't have it.`
    return ''
  })

  const what = (tokenId: number, flies?: bigint) => (flies ? `${fmtFlies(flies)} flies` : `#${tokenId}`)

  async function accept() {
    const got = await run('Swapping', 'one proof, then both sides move at once', () => wallet().fill(payload), true)
    if (got) {
      buzz([30, 50, 90])
      step = 'done'
    }
  }
</script>

<Screen showBack backTo="/trade" title={step === 'look' ? 'Their offer' : 'Swapped'}>
  {#if bad}
    <p class="bad">That code didn't make sense. Ask them to show it again.</p>
    <button class="btn" onclick={() => go('/trade')}>Back to trade</button>
  {:else if !info}
    <p class="bad">Reading the offer…</p>
  {:else if step === 'look'}
    <div class="offer panel">
      <p class="label">{info.from.avatar} {info.from.handle} wants to swap</p>
      <div class="swapviz">
        <div><p class="label">you get</p><div class="mini"><Side tokenId={info.offer.listingTokenId} flies={info.offer.listingFlies} w={92} /></div></div>
        <Icon n="swap" size={22} />
        <div>
          <p class="label">you give</p>
          <div class="mini">
            <Side tokenId={info.offer.paymentTokenId} flies={info.offer.paymentFlies} w={92} dim={info.offer.paymentFlies ? !info.canPayFlies : !info.payCard} />
          </div>
        </div>
      </div>
    </div>

    {#if problem}
      <p class="bad">{problem}</p>
      <button class="btn w" onclick={() => go('/trade')}>Back to trade</button>
    {:else}
      <p class="lead">Both sides move in one go, or nothing happens. Nobody else learns that you two traded.</p>
      <div class="dock">
        <button class="btn btn-lg btn-go w" onclick={accept}>
          Swap {what(info.offer.paymentTokenId, info.offer.paymentFlies)} for {what(info.offer.listingTokenId, info.offer.listingFlies)}
        </button>
      </div>
    {/if}
  {:else}
    <div class="mid">
      <Burst emoji={['🤝', '✨']} n={14} />
      <p class="big">It's yours.</p>
      <Side tokenId={info.offer.listingTokenId} flies={info.offer.listingFlies} w={200} />
      <p class="sm">{info.from.handle}'s phone will notice in a few seconds.</p>
      <button class="btn btn-lg btn-go w" onclick={() => go('/collection')}>To my binder</button>
    </div>
  {/if}
</Screen>

<style>
  .offer {
    padding: 0.9rem;
    margin-bottom: 1.1rem;
    background: var(--color-sun);
  }
  .offer .label {
    margin: 0 0 0.5rem;
  }
  .mini {
    display: flex;
    gap: 0.4rem;
    flex-wrap: wrap;
    justify-content: center;
  }
  .lead {
    margin: 0 0 1rem;
    font-size: 0.92rem;
    color: var(--color-ink-2);
  }
  .dock {
    position: absolute;
    left: 1rem;
    right: 1rem;
    bottom: calc(1rem + var(--safe-b));
    z-index: 30;
  }
  .w {
    width: 100%;
  }
  .mid {
    position: relative;
    display: grid;
    justify-items: center;
    gap: 0.7rem;
    text-align: center;
  }
  .big {
    margin: 0.3rem 0 0.2rem;
    font-family: var(--font-display);
    font-size: 1.35rem;
  }
  .sm {
    margin: 0;
    max-width: 19rem;
    font-size: 0.86rem;
    color: var(--color-ink-2);
  }
  .swapviz {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    margin: 0.6rem 0;
    padding: 0.9rem 0.7rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 22px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .swapviz .label {
    margin: 0 0 0.3rem;
  }
  .bad {
    text-align: center;
    color: var(--color-ink-2);
    margin: 2rem 0 1rem;
  }
</style>
