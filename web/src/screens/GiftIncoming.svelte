<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Side from '../components/Side.svelte'
  import Burst from '../components/Burst.svelte'
  import { go } from '../lib/router.svelte'
  import { fmtFlies, humanize, run, wallet } from '../lib/store.svelte'
  import { buzz } from '../lib/util'

  // a gift link: what's inside, then one proof to make it ours
  let { payload }: { payload: string } = $props()

  type Info = Awaited<ReturnType<ReturnType<typeof wallet>['inspectGift']>>
  let info = $state<Info | null>(null)
  let bad = $state('')
  let done = $state(false)

  $effect(() => {
    wallet()
      .inspectGift(payload)
      .then((i) => (info = i))
      .catch((e) => (bad = humanize(e)))
  })

  const what = $derived(info ? (info.gift.flies > 0n ? `${fmtFlies(info.gift.flies)} flies` : `card #${info.gift.tokenId}`) : '')

  async function claim() {
    const got = await run('Opening the gift', 'one proof, then it is in your binder', () => wallet().claimGift(payload), true)
    if (got) {
      buzz([30, 50, 90])
      done = true
    }
  }
</script>

<Screen showBack backTo="/collection" title={done ? 'All yours' : 'A gift'}>
  {#if bad}
    <p class="sm">That link didn't make sense. Ask them to send it again.</p>
  {:else if !info}
    <p class="sm">Unwrapping…</p>
  {:else}
    <div class="mid">
      {#if done}<Burst emoji={['🎁', '✨', '💚']} n={16} />{/if}
      <p class="label">{info.gift.from.avatar} {info.gift.from.handle} {done ? 'gave you' : 'sends you'}</p>
      <Side tokenId={info.gift.tokenId} flies={info.gift.flies > 0n ? info.gift.flies : undefined} w={200} />
      {#if done}
        <button class="btn btn-lg btn-go w" onclick={() => go('/collection')}>To my binder</button>
      {:else if !info.exists}
        <p class="sm">This gift isn't in this event's pool.</p>
      {:else if info.claimed}
        <p class="sm">Someone already opened this one.</p>
      {:else}
        <p class="sm">
          {info.mine ? `This is your own gift. Opening it takes the ${what} back.` : `Nothing to give in return. Nobody else learns who gave you ${what}.`}
        </p>
        <button class="btn btn-lg btn-go w" onclick={claim}>{info.mine ? 'Take it back' : 'Open it 🎁'}</button>
      {/if}
    </div>
  {/if}
</Screen>

<style>
  .mid {
    display: grid;
    justify-items: center;
    gap: 0.8rem;
    text-align: center;
  }
  .label {
    margin: 0;
  }
  .sm {
    margin: 0;
    font-size: 0.85rem;
    color: var(--color-ink-2);
  }
  .w {
    width: 100%;
  }
</style>
