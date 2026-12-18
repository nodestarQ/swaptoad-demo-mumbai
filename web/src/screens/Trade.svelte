<script lang="ts">
  import { encodeBinder } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Icon from '../components/Icon.svelte'
  import Side from '../components/Side.svelte'
  import Qr from '../components/Qr.svelte'
  import Sheet from '../components/Sheet.svelte'
  import ShareLink from '../components/ShareLink.svelte'
  import { go } from '../lib/router.svelte'
  import { S, deployment, marketPost, openOffers, origin, owned, run, wallet } from '../lib/store.svelte'
  import { addressUrl, timeAgo, txUrl } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  let binderOpen = $state(false)
  let shownOffer = $state<string | null>(null)

  const binderLink = $derived(S.wallet && binderOpen ? `${origin()}#/b/${encodeBinder(wallet().binder())}` : '')
  const offers = $derived(openOffers())
  const swaps = $derived(S.wallet?.swaps ?? [])
  const gifts = $derived((S.wallet?.gifts ?? []).filter((g) => g.status !== 'returned').slice(0, 10))
  /** takes the lock back: every open offer on it dies, the card or the Flies come back as plain notes */
  async function takeBack(lockId: string) {
    const done = await run(t('Taking it back'), t('one proof, then it is yours again'), () => wallet().cancelLock(lockId), true)
    if (done !== null) shownOffer = null
  }
  const shown = $derived(offers.find((x) => x.id === shownOffer))
  const offerLink = $derived.by(() => {
    const o = offers.find((x) => x.id === shownOffer)
    return o ? `${origin()}#/t/${o.payload}` : ''
  })
</script>

<Screen tabs title={t('Trade')} sub={t('Find someone at the event. Point phones at each other.')}>
  <div class="two">
    <button class="big go" onclick={() => go('/trade/offer')}>
      <Icon n="qr" size={30} />
      <b>{t('Make an offer')}</b>
      <small>{t('a card or flies for theirs, show a code')}</small>
    </button>
    <button class="big sky" onclick={() => go('/trade/scan')}>
      <Icon n="scan" size={30} />
      <b>{t('Scan a code')}</b>
      <small>{t("an offer, or someone's binder")}</small>
    </button>
  </div>

  <button class="btn full board" onclick={() => (binderOpen = true)} disabled={owned().length === 0}>
    <Icon n="cards" size={18} /> {t('Show my binder so they can pick')}
  </button>

  {#if offers.length > 0}
    <div class="hd">
      <p class="label">{t('on the table')}</p>
      <span class="chip">{offers.length}</span>
    </div>
    <div class="log">
      {#each offers as o (o.id)}
        <button class="row panel offer" onclick={() => (shownOffer = o.id)}>
          <div class="side">
            <p class="label">{t('you give')}</p>
            <div class="mini"><Side tokenId={o.listingTokenId} flies={o.listingFlies} /></div>
          </div>
          <Icon n="swap" size={20} />
          <div class="side">
            <p class="label">{t('you want')}</p>
            <div class="mini"><Side tokenId={o.paymentTokenId} flies={o.paymentFlies} /></div>
          </div>
          <p class="when">{o.market ? t('on the market') + ' · ' : o.to ? t('for {who}', { who: o.to }) + ' · ' : ''}{timeAgo(o.at)} · {t('tap to show the code again')}</p>
        </button>
      {/each}
    </div>
  {/if}

  {#if gifts.length > 0}
    <div class="hd">
      <p class="label">{t('gifts I sent')}</p>
      <span class="chip">{gifts.length}</span>
    </div>
    <div class="log">
      {#each gifts as g (g.id)}
        <button class="row panel gift" onclick={() => go(`/gift?id=${g.id}`)}>
          <div class="mini"><Side tokenId={g.tokenId} flies={g.flies} /></div>
          <p class="when">
            {g.status === 'open' ? t('not opened yet · tap for the link') : t('opened 🎁')} · {timeAgo(g.at)}
          </p>
        </button>
      {/each}
    </div>
  {/if}

  <div class="hd">
    <p class="label">{t('my swaps')}</p>
    <span class="chip">{swaps.length}</span>
  </div>

  {#if swaps.length === 0}
    <div class="none">
      <p>🤝</p>
      <p class="sm">{t('No swaps yet. A card for a card, or for flies. Both move or neither does. Go haggle.')}</p>
    </div>
  {:else}
    <div class="log">
      {#each swaps as s, i (i)}
        <!-- the taker's row opens its tx on the explorer. A maker's (and older ones) the Warptoad contract, where it
             happened among everyone else's txs. A new tab, the app stays where it was -->
        {@const url = txUrl(deployment.chainId, s.tx) ?? addressUrl(deployment.chainId, deployment.contracts.warptoad)}
        <svelte:element
          this={url ? 'a' : 'div'}
          class="row panel"
          class:link={!!url}
          href={url ?? undefined}
          target={url ? '_blank' : undefined}
          rel={url ? 'noopener noreferrer' : undefined}
        >
          <div class="side">
            <p class="label">{t('gave')}</p>
            <div class="mini"><Side tokenId={s.gave} flies={s.gaveFlies} /></div>
          </div>
          <Icon n="swap" size={20} />
          <div class="side">
            <p class="label">{t('got')}</p>
            <div class="mini"><Side tokenId={s.got} flies={s.gotFlies} /></div>
          </div>
          <p class="when">{t('with {who}', { who: s.with })} · {timeAgo(s.at)}{#if url} · <span class="tx">{s.tx ? t('see it on Etherscan') : t('see the contract on Etherscan')}</span>{/if}</p>
        </svelte:element>
      {/each}
    </div>
  {/if}
</Screen>

<Sheet bind:open={binderOpen} title={t('My binder')}>
  <div class="mid">
    {#if binderLink}<Qr text={binderLink} size={230} />{/if}
    <p class="sm">{t('They scan this, see your cards and pick the one they want. Nothing secret in here.')}</p>
    <ShareLink url={binderLink} title={t('My swaptoad binder')} label={t('Send my binder')} go />
  </div>
</Sheet>

<Sheet open={!!shownOffer} title={t('Your offer')} onclose={() => (shownOffer = null)}>
  <div class="mid">
    {#if offerLink}<Qr text={offerLink} size={230} />{/if}
    <p class="sm">{t("Whoever scans or opens this can make the swap. Send it only to the person you're trading with.")}</p>
    <ShareLink url={offerLink} title={t('A swaptoad offer')} go />
    {#if shown && !shown.market}
      <button class="btn full" onclick={() => run(t('Putting it on the market'), t('no proof, just a signature'), () => marketPost(shown.id))}>
        {t('Put it on the market too')}
      </button>
    {/if}
    {#if shown}
      <button class="btn full" onclick={() => takeBack(shown.lockCardId)}>
        {shown.listingFlies ? t('Take my flies off the table') : t('Take my card off the table')}
      </button>
    {/if}
  </div>
</Sheet>

<style>
  .gift {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    width: 100%;
    text-align: left;
  }
  .gift .when {
    margin: 0;
  }
  .full {
    width: 100%;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.7rem;
  }
  .big {
    display: grid;
    justify-items: start;
    gap: 0.2rem;
    padding: 1rem 0.9rem 1.1rem;
    border: 2.5px solid var(--ink);
    border-radius: 22px;
    box-shadow: 3px 3px 0 var(--ink);
    text-align: left;
  }
  .big:active {
    transform: translate(3px, 3px);
    box-shadow: none;
  }
  .go {
    background: var(--color-toad);
    color: #fff;
  }
  .sky {
    background: var(--color-sky);
    color: #fff;
  }
  .big b {
    font-family: var(--font-display);
    font-size: 1.02rem;
    margin-top: 0.4rem;
  }
  .big small {
    font-size: 0.72rem;
    opacity: 0.85;
    line-height: 1.25;
  }
  .board {
    width: 100%;
    margin-top: 0.7rem;
  }
  .hd {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 1.6rem 0 0.6rem;
  }
  .hd .label {
    margin: 0;
  }
  .log {
    display: grid;
    gap: 0.7rem;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 0.6rem;
    padding: 0.8rem;
  }
  .side .label {
    margin: 0 0 0.35rem;
  }
  .mini {
    display: flex;
    gap: 0.25rem;
    flex-wrap: wrap;
  }
  .row.link {
    color: inherit;
    text-decoration: none;
  }
  .row.link:active {
    transform: translateY(1px);
  }
  .tx {
    color: var(--color-ink-2);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .when {
    grid-column: 1 / -1;
    margin: 0.5rem 0 0;
    font-size: 0.72rem;
    color: var(--color-ink-3);
  }
  .offer {
    width: 100%;
    text-align: left;
  }
  .mid {
    display: grid;
    justify-items: center;
    gap: 0.8rem;
    text-align: center;
  }
  .none {
    display: grid;
    justify-items: center;
    gap: 0.3rem;
    padding: 2rem 1rem;
    text-align: center;
  }
  .none p {
    margin: 0;
    font-size: 2.4rem;
  }
  .none .sm {
    font-size: 0.88rem;
    color: var(--color-ink-2);
    max-width: 16rem;
  }
</style>
