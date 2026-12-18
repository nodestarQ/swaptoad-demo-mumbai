<script lang="ts">
  import { decodeBinder, type OfferRecord } from '@swaptoad/sdk'
  import { parseEther } from 'viem'
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import Qr from '../components/Qr.svelte'
  import ShareLink from '../components/ShareLink.svelte'
  import Icon from '../components/Icon.svelte'
  import Burst from '../components/Burst.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import { go, query } from '../lib/router.svelte'
  import { S, deployment, fliesSpendable, fmtFlies, isLocked, marketPost, origin, owned, run, wallet } from '../lib/store.svelte'
  import { buzz, idMatches } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // ?give=<my card id>  ?want=<token id>  ?from=<their binder payload>
  const binder = (() => {
    try {
      const f = query('from')
      return f ? decodeBinder(f) : null
    } catch {
      return null
    }
  })()

  type Kind = 'card' | 'flies'
  let giveKind = $state<Kind>('card')
  let give = $state<string | null>(query('give'))
  let giveFlies = $state('')
  let wantKind = $state<Kind>('card')
  let want = $state<number | null>(query('want') ? Number(query('want')) : null)
  let wantFlies = $state('')
  let step = $state<'give' | 'want' | 'show' | 'done'>(query('give') ? 'want' : 'give')
  let offer = $state<OfferRecord | null>(null)
  let typed = $state('')

  const mine = $derived(owned())
  const giving = $derived(mine.find((c) => c.id === give))
  const myTokens = $derived(new Set(mine.map((c) => c.tokenId)))
  // invite rewards count too, the wallet claims them before it locks a bid
  const balance = $derived(fliesSpendable())

  /** "12.5" -> wei, null when it isn't a positive number */
  function wei(text: string): bigint | null {
    try {
      const v = parseEther(text.trim().replace(',', '.'))
      return v > 0n ? v : null
    } catch {
      return null
    }
  }
  const giveWei = $derived(wei(giveFlies))
  const wantWei = $derived(wei(wantFlies))
  const giveOk = $derived(giveKind === 'card' ? !!giving : giveWei !== null && giveWei <= balance)
  const wantOk = $derived(wantKind === 'card' ? want !== null : wantWei !== null)

  // Flies for Flies isn't a trade
  $effect(() => {
    if (giveKind === 'flies') wantKind = 'card'
  })

  /**
   * cards to pick from: their binder, or nothing until a number is typed. Then every token id that starts with
   * those digits, smallest first
   */
  const results = $derived.by(() => {
    const q = typed.trim()
    const pool = binder ? [...binder.tokenIds].sort((a, b) => a - b) : null
    if (!q) return pool ?? []
    const all = pool ?? Array.from({ length: deployment.totalSupply }, (_, i) => i + 1)
    // leading zeros and a # are fine, the cards show their numbers as #0042
    return all.filter((id) => idMatches(id, q)).slice(0, 48)
  })

  const status = $derived(S.wallet?.offers.find((o) => o.id === offer?.id)?.status)
  $effect(() => {
    if (status === 'filled' && step === 'show') {
      buzz([30, 50, 90])
      step = 'done'
    }
  })

  async function make(toMarket: boolean) {
    if (!giveOk || !wantOk) return
    const wantArg = wantKind === 'card' ? want! : { flies: wantWei! }
    let rec: OfferRecord | null
    if (giveKind === 'card') {
      const needsLock = !isLocked(giving!)
      rec = await run(
        needsLock ? t('Putting it on the table') : t('Signing the offer'),
        needsLock ? t('locking your card, one proof') : t('no proof needed, it is already locked'),
        () => wallet().makeOffer(giving!.id, wantArg, binder?.handle),
        needsLock,
      )
    } else {
      rec = await run(t('Putting your Flies on the table'), t('locking them, one proof'), () => wallet().makeBid(giveWei!, want!, binder?.handle), true)
    }
    if (rec && toMarket && !binder) {
      const id = rec.id
      await run(t('Putting it on the market'), t('no proof, just a signature'), () => marketPost(id))
    }
    if (rec) {
      offer = rec
      step = 'show'
    }
  }

  const id4 = (id: number) => `#${String(id).padStart(4, '0')}`
</script>

{#snippet side(label: string, tokenId: number | null, flies: bigint | null)}
  <div class="side">
    <p class="label">{label}</p>
    {#if flies !== null}
      <div class="fl"><FlyCoin size={54} /><b>{fmtFlies(flies)}</b><span>{t('flies')}</span></div>
    {:else if tokenId !== null}
      <Card id={tokenId} w={112} />
      <b class="num mono">{id4(tokenId)}</b>
    {:else}
      <div class="empty">?</div>
    {/if}
  </div>
{/snippet}

{#snippet deal(gTok: number | null, gFlies: bigint | null, wTok: number | null, wFlies: bigint | null, l1 = t('you give'), l2 = t('you get'))}
  <div class="deal">
    {@render side(l1, gTok, gFlies)}
    <Icon n="swap" size={24} />
    {@render side(l2, wTok, wFlies)}
  </div>
{/snippet}

{#snippet kinds(value: Kind, set: (k: Kind) => void, disableFlies = false)}
  <div class="kinds">
    <button class="chip" class:on={value === 'card'} onclick={() => set('card')}>{t('a card')}</button>
    <button class="chip" class:on={value === 'flies'} disabled={disableFlies} onclick={() => set('flies')}><FlyCoin size={16} /> {t('flies')}</button>
  </div>
{/snippet}

<Screen
  showBack
  backTo="/trade"
  title={step === 'done' ? t('Swapped') : step === 'show' ? t('Show them this') : step === 'want' ? t('What do you want?') : t('What will you give?')}
>
  {#if step === 'give'}
    {@render kinds(giveKind, (k) => (giveKind = k))}
    {#if giveKind === 'flies'}
      <p class="lead">{t('Offer Flies for one of their cards. You have {n}.', { n: fmtFlies(balance) })}</p>
      <div class="amount">
        <FlyCoin size={34} />
        <input class="field mono" bind:value={giveFlies} inputmode="decimal" placeholder={t('how many, like 10')} />
      </div>
      {#if giveWei !== null && giveWei > balance}<p class="warn">{t('You only have {n}.', { n: fmtFlies(balance) })}</p>{/if}
      <div class="dock">
        <button class="btn btn-lg btn-go w" disabled={!giveOk} onclick={() => (step = 'want')}>{t('Next')}</button>
      </div>
    {:else if mine.length === 0}
      <div class="none">
        <p>🫙</p>
        <p class="sm">{t('You need a card before you can offer one. Or offer Flies.')}</p>
        <button class="btn btn-go" onclick={() => go('/collection')}>{t('My binder')}</button>
      </div>
    {:else}
      <p class="lead">{t("Tap the card you're putting on the table. The swap is all or nothing.")}</p>
      <div class="grid">
        {#each mine as c (c.id)}
          <Card id={c.tokenId} w={140} locked={isLocked(c)} selected={give === c.id} onclick={() => { buzz(8); give = c.id }} />
        {/each}
      </div>
      <div class="dock">
        <button class="btn btn-lg btn-go w" disabled={!giveOk} onclick={() => (step = 'want')}>{t('Next')}</button>
      </div>
    {/if}
  {:else if step === 'want'}
    {@render deal(
      giveKind === 'card' && giving ? giving.tokenId : null,
      giveKind === 'flies' ? giveWei : null,
      wantKind === 'card' ? want : null,
      wantKind === 'flies' ? wantWei : null,
    )}

    {#if binder}
      <div class="panel who">
        <span class="av">{binder.avatar}</span>
        <p>{t('{who}’s binder', { who: binder.handle })}</p>
      </div>
    {/if}
    {@render kinds(wantKind, (k) => (wantKind = k), giveKind === 'flies')}

    {#if wantKind === 'flies'}
      <div class="amount">
        <FlyCoin size={34} />
        <input class="field mono" bind:value={wantFlies} inputmode="decimal" placeholder={t('your price, like 15')} />
      </div>
    {:else}
      {#if !binder}
        <p class="lead">
          {t("Type their card's number. Faster:")} <button class="inl" onclick={() => go('/trade/scan')}>{t('scan their binder')}</button>{t('.')}
        </p>
      {/if}
      <input class="field mono search" bind:value={typed} inputmode="numeric" placeholder={binder ? t('filter by number') : t('card number, like 42')} />
      {#if typed && results.length === 0}<p class="sm">{t('No card number starts with {n}.', { n: typed })}</p>{/if}
      <div class="grid small">
        {#each results as id (id)}
          <div class="pick">
            <Card {id} w={96} dim={myTokens.has(id)} selected={want === id} onclick={() => { buzz(8); want = id }} />
            <span class="mono">{id4(id)}</span>
          </div>
        {/each}
      </div>
    {/if}
    <!-- public: on the market for anyone here. Private: only whoever you show the code to. A binder offer is for them -->
    <div class="dock row">
      {#if !giveOk || !wantOk}
        <button class="btn btn-lg btn-go grow" disabled>{t('Pick what you want')}</button>
      {:else if binder}
        <button class="btn btn-lg btn-go grow" onclick={() => make(false)}>{t('Make the offer')}</button>
      {:else}
        <button class="btn btn-lg grow" onclick={() => make(true)}>{t('Make public offer')}</button>
        <button class="btn btn-lg btn-go grow" onclick={() => make(false)}>{t('Make private offer')}</button>
      {/if}
    </div>
  {:else if step === 'show' && offer}
    <div class="mid">
      <Qr text={`${origin()}#/t/${offer.payload}`} size={240} />
      <p class="big">{t('Let them scan this, or send them the link.')}</p>
      {#if S.wallet?.offers.find((o) => o.id === offer!.id)?.market}<p class="sm">{t("It's on the market too.")}</p>{/if}
      <ShareLink url={`${origin()}#/t/${offer.payload}`} title={t('A swaptoad offer')} go />
      {@render deal(
        offer.listingFlies ? null : offer.listingTokenId,
        offer.listingFlies ? BigInt(offer.listingFlies) : null,
        offer.paymentFlies ? null : offer.paymentTokenId,
        offer.paymentFlies ? BigInt(offer.paymentFlies) : null,
      )}
      <p class="wait"><span class="dotty"></span> {t('waiting for their phone to make the swap…')}</p>
      <p class="sm">{t('You can leave this screen. The offer stays open and your phone notices when it happens.')}</p>
      <button class="btn w" onclick={() => go('/trade')}>{t('Back to trading')}</button>
    </div>
  {:else if step === 'done' && offer}
    <div class="mid done">
      <Burst emoji={['🤝', '✨', '🎉']} n={16} />
      <p class="big">{t('Done. The swap went through.')}</p>
      {@render deal(
        offer.listingFlies ? null : offer.listingTokenId,
        offer.listingFlies ? BigInt(offer.listingFlies) : null,
        offer.paymentFlies ? null : offer.paymentTokenId,
        offer.paymentFlies ? BigInt(offer.paymentFlies) : null,
        t('gone'),
        t('yours now'),
      )}
      <p class="sm">{t('Both sides moved in one transaction. Outside of you two, nobody can tell a swap happened.')}</p>
      <button class="btn btn-lg btn-go w" onclick={() => go('/collection')}>{t('To my binder')}</button>
    </div>
  {/if}
</Screen>

<style>
  .dock.row {
    display: flex;
    gap: 0.5rem;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  /* a toggle: white when off, toad green with a tick when on */
  .dock.row .btn {
    padding-left: 0.6rem;
    padding-right: 0.6rem;
    font-size: 0.95rem;
  }
  .lead {
    margin: 0 0 1rem;
    font-size: 0.92rem;
    color: var(--color-ink-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 1rem 0.7rem;
    justify-items: center;
    padding-bottom: 6rem;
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
    display: grid;
    justify-items: center;
    gap: 0.7rem;
    text-align: center;
    padding-top: 0.5rem;
  }
  .mid.done {
    position: relative;
    padding-top: 1.5rem;
  }
  .big {
    margin: 0.5rem 0 0;
    font-family: var(--font-display);
    font-size: 1.35rem;
  }
  .sm {
    margin: 0;
    max-width: 19rem;
    font-size: 0.86rem;
    color: var(--color-ink-2);
  }
  .grid.small {
    grid-template-columns: repeat(3, 1fr);
    gap: 0.7rem 0.5rem;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.7rem 0.9rem;
    margin-bottom: 1rem;
    background: var(--color-sun);
  }
  .who .av {
    font-size: 1.6rem;
  }
  .who p {
    margin: 0;
  }
  .deal {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 0.4rem;
    margin: 0 0 1rem;
    padding: 0.8rem 0.6rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 20px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .side {
    display: grid;
    justify-items: center;
    gap: 0.35rem;
  }
  .side .label {
    margin: 0;
  }
  .num {
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: 0.02em;
  }
  .fl {
    display: grid;
    justify-items: center;
    gap: 0.2rem;
    min-height: 150px;
    align-content: center;
  }
  .fl b {
    font-family: var(--font-display);
    font-size: 1.6rem;
    line-height: 1;
  }
  .fl span {
    font-size: 0.75rem;
    color: var(--color-ink-2);
  }
  .empty {
    display: grid;
    place-items: center;
    width: 112px;
    aspect-ratio: 63 / 88;
    font-family: var(--font-display);
    font-size: 2.4rem;
    color: var(--color-ink-3);
    border: 2.5px dashed var(--color-ink-3);
    border-radius: 10px;
  }
  .kinds {
    display: flex;
    gap: 0.4rem;
    margin-bottom: 0.9rem;
  }
  .kinds .chip.on {
    background: var(--ink);
    color: var(--color-paper);
  }
  .kinds .chip:disabled {
    opacity: 0.35;
  }
  .amount {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.6rem;
  }
  .amount input {
    flex: 1;
    font-size: 1.2rem;
  }
  .search {
    width: 100%;
    margin-bottom: 0.8rem;
    font-size: 1.1rem;
  }
  .pick {
    display: grid;
    justify-items: center;
    gap: 0.2rem;
    font-size: 0.75rem;
    font-weight: 700;
  }
  .warn {
    margin: 0 0 0.6rem;
    font-size: 0.8rem;
    color: var(--color-pink);
  }
  .inl {
    padding: 0;
    background: none;
    border: 0;
    color: var(--color-sky);
    font-weight: 800;
    text-decoration: underline;
  }
  .wait {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0.2rem 0 0;
    font-family: var(--font-display);
  }
  .dotty {
    width: 12px;
    height: 12px;
    border-radius: 999px;
    background: var(--color-toad);
    border: 2px solid var(--ink);
    animation: bob 1.2s ease-in-out infinite;
  }
  .none {
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    padding: 3rem 1rem;
    text-align: center;
  }
  .none p {
    margin: 0;
    font-size: 2.6rem;
  }
</style>
