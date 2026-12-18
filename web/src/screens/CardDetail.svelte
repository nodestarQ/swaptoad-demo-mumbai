<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import Card from '../components/Card.svelte'
  import Icon from '../components/Icon.svelte'
  import CardFocus from '../components/CardFocus.svelte'
  import { go } from '../lib/router.svelte'
  import { S, isLocked, run, wallet } from '../lib/store.svelte'
  import { RARITY, VARIANT, cardOf } from '../lib/pool'
  import { bigCardWidth, timeAgo, buzz, short } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  let { id }: { id: string } = $props()

  const c = $derived(S.wallet?.cards.find((x) => x.id === id && x.status === 'owned'))
  const def = $derived(c ? cardOf(c.tokenId) : null)
  const offers = $derived(S.wallet?.offers.filter((o) => o.lockCardId === id && o.status === 'open') ?? [])
  // the full size view: tilt it, flip it to the note
  let inspect = $state(false)
  // as big as the gallery's, the actions sit below it
  const w = bigCardWidth()

  const VIA = { gift: 'a gift', pack: 'pack opening', swap: 'swap', refund: 'took it back', lock: 'put on offer', received: 'sent to your toad address' } as const
  // the keys above are English, t() translates them at render

  async function takeBack() {
    if (!c) return
    const refund = await run(t('Taking it back'), t('one proof, then it is a normal card again'), () => wallet().cancelLock(c.id), true)
    if (refund) go(`/card/${refund.id}`, { replace: true })
  }
</script>

<Screen showBack backTo="/collection" title={def?.name ?? t('Gone')}>
  {#if c && def}
    {#snippet note()}
      <div class="pf">
        <p class="label">{t('private note')}</p>
        <p class="hash mono">{c.id}</p>
        <dl>
          <div><dt>{t('token')}</dt><dd class="mono">Swaptoad #{c.tokenId}</dd></div>
          <div><dt>{t('got it')}</dt><dd>{t(VIA[c.via])} · {timeAgo(c.at)}</dd></div>
          <div><dt>{t('state')}</dt><dd>{isLocked(c) ? t('locked in a swaptoad offer') : t('plain note, ready to trade')}</dd></div>
          <div><dt>{t('who can see')}</dt><dd>{t('this phone, and whoever you trade it to')}</dd></div>
        </dl>
        <p class="warn">{t('The chain only has a hash of this note. Spending it needs a key that never leaves this phone.')}</p>
      </div>
    {/snippet}
    <div class="stage">
      <Card id={c.tokenId} {w} locked={isLocked(c)} onclick={() => { inspect = true; buzz(8) }} />
      <p class="tapme">{t('tap to inspect')}</p>
    </div>

    <p class="flav">“{t(def.subtitle)}”</p>

    <div class="meta">
      <span class="chip" style="background:{RARITY[def.rarity].color}; color:#fff">{t(RARITY[def.rarity].label)}</span>
      <span class="chip">{t(VARIANT[def.variant].label)} · {t('{serial} of {of}', { serial: def.serial, of: def.of })}</span>
      <span class="chip mono">#{String(c.tokenId).padStart(4, '0')}</span>
      {#if isLocked(c)}<span class="chip">{t('on offer · {n} open', { n: offers.length })}</span>{/if}
    </div>

    <div class="acts">
      <div class="row">
        <button class="btn btn-lg btn-go" onclick={() => go('/trade/offer?give=' + c.id)}>
          <Icon n="swap" size={20} /> {isLocked(c) ? t('Offer again') : t('Trade it')}
        </button>
        {#if isLocked(c)}
          <button class="btn btn-lg" onclick={takeBack}><Icon n="x" size={18} /> {t('Cancel listing')}</button>
        {:else}
          <button class="btn btn-lg" onclick={() => go('/send?card=' + c.id)}><Icon n="send" size={18} /> {t('Send it')}</button>
        {/if}
      </div>
      {#if isLocked(c)}
        <p class="hint">{t('Locked cards can be swapped by anyone holding one of your offer codes for it.')}</p>
      {/if}
    </div>

    <!-- worded as a plan, not a promise -->
    <p class="ai">{t("The art on this testnet is AI-generated. For later tests we'd like to bring in custom art.")}</p>
    {#if inspect}<CardFocus id={c.tokenId} back={note} onclose={() => (inspect = false)} />{/if}
  {:else}
    <p class="gone">{t('This card left your binder.')}</p>
    <button class="btn" onclick={() => go('/collection')}>{t('Back to my cards')}</button>
  {/if}
</Screen>

<style>
  .stage {
    display: grid;
    justify-items: center;
    gap: 0.6rem;
    margin: 0.5rem 0 1.2rem;
  }
  .pf {
    height: 100%;
    padding: 1rem 0.9rem;
    background: var(--ink);
    color: #fff8ec;
    border: 2.5px solid var(--ink);
    border-radius: 13px;
    box-shadow: 3px 3px 0 var(--ink);
    text-align: left;
    overflow: hidden;
  }
  .pf .label {
    color: var(--color-toad-lite);
    margin: 0 0 0.4rem;
  }
  .hash {
    margin: 0 0 0.9rem;
    font-size: 0.6rem;
    line-height: 1.5;
    word-break: break-all;
    color: #d8ffe8;
  }
  dl {
    margin: 0;
    display: grid;
    gap: 0.5rem;
  }
  dt {
    font-size: 0.6rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    opacity: 0.55;
  }
  dd {
    margin: 0;
    font-size: 0.8rem;
  }
  .warn {
    margin: 0.9rem 0 0;
    font-size: 0.6rem;
    line-height: 1.4;
    opacity: 0.5;
  }
  .tapme {
    margin: 0;
    font-size: 0.75rem;
    color: var(--color-ink-3);
  }
  .flav {
    margin: 0 0 0.8rem;
    text-align: center;
    font-style: italic;
    color: var(--color-ink-2);
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    justify-content: center;
    margin-bottom: 1.4rem;
  }
  .acts {
    display: grid;
    gap: 0.6rem;
  }
  .row {
    display: flex;
    gap: 0.6rem;
  }
  .row .btn {
    flex: 1;
    justify-content: center;
  }
  .hint {
    margin: 0;
    font-size: 0.75rem;
    color: var(--color-ink-3);
    text-align: center;
  }
  .ai {
    margin: 1.2rem 0 0;
    font-size: 0.72rem;
    color: var(--color-ink-3);
    text-align: center;
  }
  .gone {
    text-align: center;
    color: var(--color-ink-2);
  }
</style>
