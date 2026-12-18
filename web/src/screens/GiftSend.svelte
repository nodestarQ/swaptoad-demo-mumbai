<script lang="ts">
  import type { GiftRecord } from '@swaptoad/sdk'
  import { parseEther } from 'viem'
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import Qr from '../components/Qr.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import { go, query } from '../lib/router.svelte'
  import { S, fliesSpendable, fmtFlies, owned, run, wallet } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // ?card=<my card id> gifts that card, without it the screen gifts Flies. ?id=<gift id> shows a sent one again
  const cardId = query('card')
  const card = $derived(cardId ? owned().find((c) => c.id === cardId) : undefined)
  let amount = $state('')
  let sent = $state<GiftRecord | null>(null)

  const shownId = $derived(sent?.id ?? query('id'))
  const gift = $derived(S.wallet?.gifts?.find((g) => g.id === shownId) ?? null)
  const link = $derived(gift ? `${location.origin}${location.pathname}#/g/${gift.payload}` : '')

  const wei = $derived.by(() => {
    try {
      const v = parseEther(amount.trim().replace(',', '.'))
      return v > 0n ? v : null
    } catch {
      return null
    }
  })
  // invite rewards count too, the wallet claims them before it wraps the gift
  const balance = $derived(fliesSpendable())

  async function send() {
    const rec = await run(
      t('Wrapping the gift'),
      t('one proof, then only the link can open it'),
      () => (card ? wallet().giftCard(card.id) : wallet().giftFlies(wei!)),
      true,
    )
    if (rec) {
      buzz([20, 40, 60])
      sent = rec
    }
  }

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: t('A swaptoad gift'), url: link })
      else await navigator.clipboard.writeText(link)
    } catch {
      /* closed the share sheet */
    }
  }

  async function takeBack() {
    if (!gift) return
    const back = await run(t('Taking the gift back'), t('one proof, then it is yours again'), () => wallet().claimGift(gift.payload), true)
    if (back) go('/collection', { replace: true })
  }
</script>

<!-- once wrapped, the card page would only say it's gone: back goes to the binder, where the gift waits -->
<Screen showBack backTo={gift || !card ? '/collection' : `/card/${cardId}`} title={gift ? t('Your gift') : t('Give a gift')}>
  {#if gift}
    <div class="mid">
      {#if gift.status === 'open'}
        <Qr text={link} size={240} />
        <p class="big">{t('Whoever opens this gets it.')}</p>
        <p class="sm">
          {t('Show it to one person, or send them the link. Nobody else sees who gave what to whom. It stays in your binder until they open it.')}
        </p>
        {#if gift.pending}
          <!-- the connection dropped while sending: the gift may be on its way, and this link is the only key to it -->
          <p class="pend">
            {t("The connection dropped while wrapping it. It's probably on its way: the link is saved here and in your binder, and opens as soon as the chain has the gift.")}
          </p>
        {/if}
        <button class="btn btn-go w" onclick={share}>{t('Send the link')}</button>
        <button class="btn w" onclick={takeBack} disabled={gift.pending}>
          {gift.pending ? t('Take it back (once it has landed)') : t('Take it back')}
        </button>
      {:else}
        <p class="big">{gift.status === 'claimed' ? t('They got it. 🎁') : t('You took it back.')}</p>
        <button class="btn btn-go w" onclick={() => go('/collection')}>{t('To my binder')}</button>
      {/if}
    </div>
  {:else if cardId && !card}
    <p class="sm">{t("That card isn't in your binder anymore.")}</p>
  {:else}
    <div class="what">
      {#if card}
        <Card id={card.tokenId} w={180} locked={card.lockIndex !== undefined} />
        <b class="mono">#{String(card.tokenId).padStart(4, '0')}</b>
      {:else}
        <FlyCoin size={64} />
        <div class="amount">
          <input class="field mono" bind:value={amount} inputmode="decimal" placeholder={t('how many flies')} />
        </div>
        <p class="sm">{t('You have {n}.', { n: fmtFlies(balance) })}</p>
      {/if}
    </div>
    {#if card && card.lockIndex !== undefined}
      <p class="warn">{t("It's on offer right now. Take it off the table first.")}</p>
    {/if}
    {#if !card && wei !== null && wei > balance}<p class="warn">{t('You only have {n}.', { n: fmtFlies(balance) })}</p>{/if}
    <p class="sm">
      {card
        ? t('You get a link. Whoever opens it first gets the card, nothing comes back. Until then you can take it back.')
        : t('You get a link. Whoever opens it first gets the flies, nothing comes back. Until then you can take it back.')}
    </p>
    <button
      class="btn btn-lg btn-go w"
      disabled={card ? card.lockIndex !== undefined : wei === null || wei > balance}
      onclick={send}
    >
      {t('Wrap it up 🎁')}
    </button>
  {/if}
</Screen>

<style>
  .pend {
    margin: 0;
    padding: 0.6rem 0.8rem;
    font-size: 0.8rem;
    text-align: left;
    background: #fff8d6;
    border: 2px solid var(--ink);
    border-radius: 14px;
  }
  .mid,
  .what {
    display: grid;
    justify-items: center;
    gap: 0.7rem;
    text-align: center;
  }
  .what {
    margin: 0.5rem 0 1rem;
  }
  .what b {
    font-size: 1.5rem;
  }
  .amount input {
    width: 12rem;
    font-size: 1.3rem;
    text-align: center;
  }
  .big {
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.2rem;
  }
  .sm {
    margin: 0 0 0.8rem;
    font-size: 0.82rem;
    color: var(--color-ink-2);
    text-align: center;
  }
  .warn {
    margin: 0 0 0.6rem;
    font-size: 0.82rem;
    text-align: center;
    color: var(--color-pink);
  }
  .w {
    width: 100%;
  }
</style>
