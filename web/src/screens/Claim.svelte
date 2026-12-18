<script lang="ts">
  import { Unconfirmed, type CardRecord } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import PackRip, { type Stage } from '../components/PackRip.svelte'
  import { go, query } from '../lib/router.svelte'
  import { FLIES, S, fliesPending, fliesSpendable, fmtFlies, humanize, packsLeft, refresh, toast, wallet } from '../lib/store.svelte'
  import { short } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // set when we came from an invite: the first pack is the join itself
  let invite = $state(query('invite'))
  let stage = $state<Stage>('idle')
  let got = $state<CardRecord | null>(null)
  // the first pack is paid with the welcome Flies, the reveal says so
  let welcome = $state(false)
  // the bar plans for a join while this pull has one
  let joining = $state(!!query('invite'))

  const packs = $derived(invite ? 1 : packsLeft())

  async function open() {
    if (stage !== 'idle' || packs <= 0) return
    joining = !!invite
    try {
      // joining gives the Flies for the first pack. Invite rewards: buyPack claims them when it needs them
      welcome = !!invite
      if (invite) {
        stage = 'join'
        await wallet().join(invite)
      }
      invite = null
      stage = 'shop'
      got = await wallet().buyPack((s) => (stage = s))
      stage = 'reveal'
      refresh()
    } catch (e) {
      stage = 'idle'
      toast(humanize(e), true)
      // a join that may have landed: the binder shows its flies as on the way and picks them up from the chain
      if (invite) go(e instanceof Unconfirmed ? '/collection' : '/gate', { replace: true })
    }
  }

  function again() {
    got = null
    joining = false
    stage = 'idle'
  }
</script>

<Screen showBack={stage === 'idle' && !invite} backTo="/collection">
  <PackRip
    {stage}
    tokenId={got?.tokenId ?? null}
    invite={joining}
    canOpen={packs > 0}
    onopen={open}
    cta={packs > 0 ? t('swipe across the pack to rip it open for {n} flies', { n: FLIES.pack }) : t('not enough flies right now')}
  >
    {#snippet top()}
      {#if invite}
        <p class="purse"><FlyCoin size={26} /><span>{t('your welcome gift:')} <b>{t('{n} flies', { n: FLIES.join })}</b>{t(', enough for this pack')}</span></p>
      {:else}
        <p class="purse">
          <FlyCoin size={26} />
          <span><b>{fmtFlies(fliesSpendable())}</b> {t('flies · a pack costs')} <b>{FLIES.pack}</b></span>
        </p>
      {/if}
    {/snippet}
    {#snippet below()}
      {#if packs <= 0 && S.member}
        <button class="btn" onclick={() => go('/invites')}>{t('Earn more flies')}</button>
      {/if}
    {/snippet}
    {#snippet after()}
      {#if got}
        <div class="gain">
          <span class="coinpop"><FlyCoin size={34} /></span>
          <div>
            <b>{t('+{n} flies', { n: FLIES.refund })}</b>
            <small>
              {welcome
                ? t('{paid} welcome flies paid for this pack, {refund} come back', { paid: FLIES.join, refund: FLIES.refund })
                : t('{paid} flies paid, {refund} come back', { paid: FLIES.pack, refund: FLIES.refund })}
              {fliesPending() > 0n ? t('in a few seconds') : t('· arrived')}
            </small>
          </div>
        </div>
        <p class="proof mono">{t('note')} {short(got.id, 10, 6)}</p>
        <p class="only">{t('It went straight into the pool as a private note. Only this phone can spend it.')}</p>
        <div class="acts">
          {#if packsLeft() > 0}
            <button class="btn btn-lg btn-go" onclick={again}>{t('Open another ({n})', { n: packsLeft() })}</button>
            <button class="btn" onclick={() => go('/collection')}>{t('To my cards')}</button>
          {:else}
            <button class="btn btn-lg btn-go" onclick={() => go('/collection')}>{t('To my cards')}</button>
          {/if}
        </div>
      {/if}
    {/snippet}
  </PackRip>
</Screen>

<style>
  .purse {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0.35rem 0.8rem 0.35rem 0.4rem;
    font-size: 0.85rem;
    background: #fff;
    border: 2px solid var(--ink);
    border-radius: 999px;
  }
  .gain {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin: 0.3rem 0 0.6rem;
    padding: 0.5rem 0.9rem 0.5rem 0.5rem;
    text-align: left;
    background: #fff8d6;
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .gain div {
    display: grid;
  }
  .gain b {
    font-family: var(--font-display);
    font-size: 1.15rem;
  }
  .gain small {
    font-size: 0.72rem;
    color: var(--color-ink-2);
  }
  .coinpop {
    display: inline-grid;
    animation: spin 900ms 500ms ease-out both;
  }
  @keyframes spin {
    from {
      transform: rotateY(0deg) scale(0.4);
    }
    to {
      transform: rotateY(720deg) scale(1);
    }
  }
  .proof {
    margin: 0.1rem 0 0;
    font-size: 0.75rem;
    color: var(--color-ink-3);
  }
  .only {
    margin: 0.5rem 0 0;
    font-size: 0.86rem;
    color: var(--color-ink-2);
  }
  .acts {
    display: grid;
    gap: 0.6rem;
    justify-items: center;
    margin-top: 1.3rem;
  }
</style>
