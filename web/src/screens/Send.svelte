<script lang="ts">
  import type { Bundle } from '@swaptoad/sdk'
  import { parseEther } from 'viem'
  import Screen from '../components/Screen.svelte'
  import Scanner from '../components/Scanner.svelte'
  import Sheet from '../components/Sheet.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import Card from '../components/Card.svelte'
  import Icon from '../components/Icon.svelte'
  import { go, query, seg } from '../lib/router.svelte'
  import {
    addressFrom,
    fliesSpendable,
    fmtFlies,
    isLocked,
    lookupAddress,
    owned,
    run,
    sendCardToAddress,
    sendToAddress,
    toadAddress,
    toast,
    wallet,
  } from '../lib/store.svelte'
  import { RARITY, cardOf } from '../lib/pool'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // /send/<toad address> from a scanned QR or a shared link, /send?card=<id> from a card's page
  let typed = $state(seg()[1] ?? '')
  let cardId = $state(query('card') ?? '')
  let how = $state<'address' | 'link'>('address')
  let amount = $state('')
  let picking = $state(false)
  let scanning = $state(false)
  let looking = $state(false)
  let err = $state('')

  // the dev-only pretend binder has no keys: nothing is "ours" there
  const mine = (() => {
    try {
      return toadAddress()
    } catch {
      return ''
    }
  })()
  const address = $derived(addressFrom(typed))
  const balance = $derived(fliesSpendable())
  // on offer means locked: those come off the table first
  const cards = $derived(owned().filter((c) => !isLocked(c)))
  const lockedCount = $derived(owned().length - cards.length)
  // no card picked: it's Flies
  const card = $derived(cards.find((c) => c.id === cardId))
  const def = $derived(card ? cardOf(card.tokenId) : null)
  const wei = $derived.by(() => {
    try {
      const v = parseEther(amount.trim().replace(',', '.'))
      return v > 0n ? v : null
    } catch {
      return null
    }
  })
  const id4 = (n: number) => `#${String(n).padStart(4, '0')}`

  // the button says what's missing, then what it does
  const cta = $derived.by((): { label: string; ok: boolean } => {
    if (looking) return { label: t('Looking up their address…'), ok: false }
    if (!card) {
      if (balance === 0n && cards.length === 0) return { label: t('Nothing to send yet'), ok: false }
      if (wei === null) return { label: t('Enter an amount'), ok: false }
      if (wei > balance) return { label: t('Not enough flies'), ok: false }
    }
    const thing = card ? def!.name : t('{n} flies', { n: fmtFlies(wei!) })
    if (how === 'link') return { label: t('Wrap {thing} in a link 🎁', { thing }), ok: true }
    if (!typed.trim()) return { label: t('Enter their address'), ok: false }
    if (!address) return { label: t('Check the address'), ok: false }
    if (address === mine) return { label: t("That's your own address"), ok: false }
    return { label: t('Send {thing}', { thing }), ok: true }
  })

  function pick(id: string) {
    buzz(8)
    cardId = id
    amount = ''
    picking = false
  }

  function max() {
    buzz(8)
    amount = fmtFlies(balance).replace(/[^\d.]/g, '')
  }

  async function paste() {
    try {
      typed = (await navigator.clipboard.readText()).trim()
      err = ''
    } catch {
      err = t("Couldn't read the clipboard. Long-press the field to paste.")
    }
  }

  function scanned(text: string) {
    if (!addressFrom(text)) {
      err = t("That's not a toad address.")
      return
    }
    typed = text
    scanning = false
    err = ''
  }

  async function toAddress() {
    // the card leaves `cards` once it's sent: keep it for the toast
    const c = card
    if (!address) return
    looking = true
    let to: Bundle | null = null
    try {
      to = await lookupAddress(address)
    } catch (e) {
      err = e instanceof Error ? e.message : String(e)
      return
    } finally {
      looking = false
    }
    if (!to) return void (err = t("That address isn't set up yet. Ask them to open Receive in their app once."))
    const ok = c ? await sendCardToAddress(to, c.id) : await sendToAddress(to, wei!)
    if (!ok) return
    buzz([20, 40, 60])
    toast(c ? t('Sent {card}', { card: `${cardOf(c.tokenId).name} ${id4(c.tokenId)}` }) : t('Sent {n} 🪰', { n: fmtFlies(wei!) }))
    go('/collection', { replace: true })
  }

  async function asLink() {
    const c = card
    const rec = await run(
      t('Wrapping the gift'),
      t('one proof, then only the link can open it'),
      () => (c ? wallet().giftCard(c.id) : wallet().giftFlies(wei!)),
      true,
    )
    if (!rec) return
    buzz([20, 40, 60])
    go(`/gift?id=${rec.id}`, { replace: true })
  }

  function send() {
    err = ''
    if (how === 'link') asLink()
    else toAddress()
  }
</script>

{#snippet receive()}
  <button class="btn btn-sm" onclick={() => go('/receive')}><Icon n="qr" size={16} /> {t('Receive')}</button>
{/snippet}

<Screen tabs title={t('Send')} right={receive}>
  <div class="seg" role="tablist">
    <button role="tab" class:on={how === 'address'} aria-selected={how === 'address'} onclick={() => (how = 'address')}>{t('To an address')}</button>
    <button role="tab" class:on={how === 'link'} aria-selected={how === 'link'} onclick={() => (how = 'link')}>{t('As a gift link')}</button>
  </div>

  <div class="stack">
    <div class="panel box">
      <p class="label">{t('you send')}</p>
      <div class="main">
        {#if card && def}
          <div class="thing">
            <b>{def.name}</b>
            <small><i style="background:{RARITY[def.rarity].color}"></i>{t(RARITY[def.rarity].label)} · <span class="mono">{id4(card.tokenId)}</span></small>
          </div>
        {:else}
          <input class="amt" bind:value={amount} inputmode="decimal" placeholder="0" aria-label={t('How many flies')} />
        {/if}
        <button class="token" onclick={() => (picking = true)}>
          {#if card}
            <span class="mini"><Card id={card.tokenId} w={30} /></span> {t('Card')}
          {:else}
            <FlyCoin size={24} /> {t('Flies')}
          {/if}
          <Icon n="down" size={16} w={2.6} />
        </button>
      </div>
      {#if !card}
        <div class="foot">
          <span class:bad={wei !== null && wei > balance}>{t('Balance {n}', { n: fmtFlies(balance) })}</span>
          {#if balance > 0n}<button class="max" onclick={max}>{t('Max')}</button>{/if}
        </div>
      {/if}
    </div>

    <div class="arrow" aria-hidden="true"><Icon n="down" size={20} w={2.8} /></div>

    {#if how === 'address'}
      <div class="panel box">
        <p class="label">{t('to')}</p>
        <textarea
          class="addr mono"
          bind:value={typed}
          rows="2"
          placeholder="toad1…"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          aria-label={t('Their toad address')}
        ></textarea>
        <div class="foot">
          {#if typed.trim() && !address}
            <span class="bad">{t('Not a toad address, check for a typo')}</span>
          {:else if address}
            <span class="ok"><Icon n="check" size={14} w={3} /> {t('Valid toad address')}</span>
          {:else}
            <span>{t('Their toad address')}</span>
          {/if}
          <span class="tools">
            <button class="max" onclick={paste}>{t('Paste')}</button>
            <button class="max" onclick={() => (scanning = true)} aria-label={t('Scan their code')}><Icon n="scan" size={15} w={2.6} /></button>
          </span>
        </div>
      </div>
    {:else}
      <div class="panel box link">
        <p class="label">{t('to')}</p>
        <p class="who"><span>🎁</span> {t('Whoever opens the link first')}</p>
        <p class="foot"><span>{t('You can take it back until then.')}</span></p>
      </div>
    {/if}
  </div>

  {#if err}<p class="warn a-shake">{err}</p>{/if}
  <button class="btn btn-lg btn-go w" disabled={!cta.ok} onclick={send}>{cta.label}</button>
  <p class="fine">
    {how === 'address'
      ? t("It lands on their phone by itself. Nobody else sees who sent what to whom, and there's no taking it back.")
      : t('Nobody else sees who sent what to whom.')}
  </p>
</Screen>

<Sheet bind:open={picking} title={t('Send what?')}>
  <button class="row panel" class:sel={!card} onclick={() => pick('')}>
    <FlyCoin size={34} />
    <span class="txt"><b>{t('Flies')}</b><small>{t('you have {n}', { n: fmtFlies(balance) })}</small></span>
    {#if !card}<Icon n="check" size={18} w={3} />{/if}
  </button>
  <p class="label cardsh">{t('your cards')}</p>
  {#if cards.length === 0}
    <p class="fine">{lockedCount ? t('All your cards are on offer. Take one off the table first.') : t('No cards in your binder yet.')}</p>
  {:else}
    <div class="grid">
      {#each cards as c (c.id)}
        <div class="pick">
          <Card id={c.tokenId} w={92} selected={cardId === c.id} onclick={() => pick(c.id)} />
          <span class="mono">{id4(c.tokenId)}</span>
        </div>
      {/each}
    </div>
    {#if lockedCount}<p class="fine">{t('{n} on offer, not shown. Take them off the table to send them.', { n: lockedCount })}</p>{/if}
  {/if}
</Sheet>

<Sheet bind:open={scanning} title={t('Scan their code')}>
  {#if scanning}
    <Scanner onresult={scanned} hint={t('Point at their toad address.')} placeholder={t('paste their address')} manualLabel={t('or paste their address')} />
  {/if}
</Sheet>

<style>
  /* Address | Link, like a swap's tabs */
  .seg {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.25rem;
    padding: 0.25rem;
    margin-bottom: 0.9rem;
    background: var(--color-paper-2);
    border: 2.5px solid var(--ink);
    border-radius: 999px;
  }
  .seg button {
    padding: 0.5rem 0.4rem;
    border: 0;
    border-radius: 999px;
    background: none;
    font-family: var(--font-display);
    font-weight: 600;
    font-size: 0.9rem;
    color: var(--color-ink-2);
  }
  .seg button.on {
    background: var(--ink);
    color: var(--color-paper);
  }

  .stack {
    position: relative;
    display: grid;
    /* an input's default width must not widen the page */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.35rem;
    margin-bottom: 1rem;
  }
  .box {
    padding: 0.8rem 1rem 0.75rem;
  }
  .box .label {
    margin: 0 0 0.2rem;
  }
  .main {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 3.4rem;
  }
  .amt {
    flex: 1;
    width: 0;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: none;
    background: none;
    font-family: var(--font-display);
    font-size: 2.4rem;
    font-weight: 600;
    color: var(--ink);
  }
  .amt::placeholder {
    color: var(--color-ink-3);
  }
  .thing {
    display: grid;
    flex: 1;
    min-width: 0;
  }
  .thing b {
    font-family: var(--font-display);
    font-size: 1.35rem;
    line-height: 1.15;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .thing small {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .thing i {
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 999px;
  }
  /* the token pill: what you send, tap to change */
  .token {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.6rem 0.35rem 0.4rem;
    background: var(--color-sun);
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    box-shadow: var(--pop-sm);
    font-family: var(--font-display);
    font-weight: 600;
    font-size: 1rem;
  }
  .token:active {
    transform: translate(2px, 2px);
    box-shadow: none;
  }
  .mini {
    display: grid;
    width: 30px;
    pointer-events: none;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-height: 1.6rem;
    margin: 0.2rem 0 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .bad {
    color: var(--color-pink);
    font-weight: 800;
  }
  .ok {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--color-toad-deep);
    font-weight: 800;
  }
  .tools {
    display: inline-flex;
    gap: 0.3rem;
  }
  .max {
    display: inline-flex;
    align-items: center;
    padding: 0.2rem 0.6rem;
    background: var(--color-paper-2);
    border: 2px solid var(--ink);
    border-radius: 999px;
    font-weight: 800;
    font-size: 0.75rem;
  }
  .addr {
    width: 100%;
    padding: 0.2rem 0;
    border: 0;
    outline: none;
    resize: none;
    background: none;
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1.35;
    word-break: break-all;
  }
  .addr::placeholder {
    color: var(--color-ink-3);
  }
  .link .who {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 3.4rem;
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.15rem;
    font-weight: 600;
  }
  .link .who span {
    font-size: 1.6rem;
  }
  /* the badge between the two boxes */
  .arrow {
    position: absolute;
    left: 50%;
    top: calc(50% - 0.2rem);
    z-index: 2;
    display: grid;
    place-items: center;
    width: 2.4rem;
    height: 2.4rem;
    margin: -1.2rem 0 0 -1.2rem;
    background: var(--color-toad-lite);
    border: 2.5px solid var(--ink);
    border-radius: 14px;
  }
  .w {
    width: 100%;
  }
  .warn {
    margin: 0 0 0.6rem;
    color: var(--color-pink);
    font-weight: 800;
    font-size: 0.85rem;
  }
  .fine {
    margin: 0.7rem 0 6rem;
    font-size: 0.78rem;
    text-align: center;
    color: var(--color-ink-2);
  }

  /* the picker */
  .row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    padding: 0.7rem 0.9rem;
    text-align: left;
  }
  .row.sel {
    background: var(--color-sun);
  }
  .row .txt {
    display: grid;
    flex: 1;
  }
  .row small {
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .cardsh {
    margin: 1.1rem 0 0.5rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.7rem 0.5rem;
    justify-items: center;
    padding-bottom: 1rem;
  }
  .pick {
    display: grid;
    justify-items: center;
    gap: 0.2rem;
    font-size: 0.75rem;
  }
</style>
