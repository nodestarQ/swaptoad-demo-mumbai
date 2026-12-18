<script lang="ts">
  import { onMount } from 'svelte'
  import { fly } from 'svelte/transition'
  import { R, go } from './lib/router.svelte'
  import { S, checkFills, checkInbox, deployment, enterDemo, fmtFlies, leaveDemo, refresh, resync, toast, waiting } from './lib/store.svelte'
  import { cardOf } from './lib/pool'
  import { U, watchStatus } from './lib/status.svelte'

  import TabBar from './components/TabBar.svelte'
  import DevPanel from './components/DevPanel.svelte'
  import Busy from './components/Busy.svelte'
  import Intro from './components/Intro.svelte'
  import { INTRO } from './lib/intro.svelte'
  import { t } from './lib/i18n.svelte'

  import Gate from './screens/Gate.svelte'
  import Join from './screens/Join.svelte'
  import Restore from './screens/Restore.svelte'
  import Claim from './screens/Claim.svelte'
  import Collection from './screens/Collection.svelte'
  import CardDetail from './screens/CardDetail.svelte'
  import Trade from './screens/Trade.svelte'
  import TradeOffer from './screens/TradeOffer.svelte'
  import TradeScan from './screens/TradeScan.svelte'
  import Market from './screens/Market.svelte'
  import TradeIncoming from './screens/TradeIncoming.svelte'
  import GiftSend from './screens/GiftSend.svelte'
  import GiftIncoming from './screens/GiftIncoming.svelte'
  import Receive from './screens/Receive.svelte'
  import Badges from './screens/Badges.svelte'
  import Send from './screens/Send.svelte'
  import BinderView from './screens/BinderView.svelte'
  import Invites from './screens/Invites.svelte'
  import Task from './screens/Task.svelte'
  import Me from './screens/Me.svelte'
  import Withdraw from './screens/Withdraw.svelte'
  import Gallery from './screens/Gallery.svelte'
  import BatchJoin from './screens/BatchJoin.svelte'
  import AdminHome from './screens/admin/AdminHome.svelte'
  import AdminCodes from './screens/admin/AdminCodes.svelte'
  import AdminPool from './screens/admin/AdminPool.svelte'
  import AdminEvent from './screens/admin/AdminEvent.svelte'
  import AdminSurvey from './screens/admin/AdminSurvey.svelte'
  import AdminFlies from './screens/admin/AdminFlies.svelte'

  type Route = { n: string; p?: string }

  function resolve(path: string): Route {
    const s = path.split('?')[0].split('/').filter(Boolean)
    switch (s[0]) {
      case undefined:
        return { n: 'home' }
      case 'gate':
        return { n: 'gate' }
      case 'join':
        return { n: 'join', p: s[1] }
      // a batch link: one of many spots, see BatchJoin
      case 'j':
        return { n: 'batch', p: s[1] }
      case 'restore':
        return { n: 'restore' }
      case 'claim':
        return { n: 'claim' }
      case 'collection':
        return { n: 'collection' }
      case 'card':
        return { n: 'card', p: s[1] }
      case 'trade':
        return { n: s[1] === 'offer' ? 'offer' : s[1] === 'scan' ? 'tscan' : 'trade' }
      case 'market':
        return { n: 'market' }
      case 't':
        return { n: 'incoming', p: s[1] }
      case 'b':
        return { n: 'binder', p: s[1] }
      case 'g':
        return { n: 'giftin', p: s[1] }
      case 'gift':
        return { n: 'gift' }
      case 'receive':
        return { n: 'receive' }
      case 'badges':
        return { n: 'badges' }
      // /send/<toad address>: what the Receive screen's QR opens
      case 'send':
        return { n: 'send', p: s[1] }
      case 'invites':
        return { n: 'invites' }
      case 'task':
        return { n: 'task' }
      case 'me':
        return { n: 'me' }
      case 'withdraw':
        return { n: 'withdraw' }
      case 'gallery':
        return { n: 'gallery' }
      // the pack screen with a pretend wallet, for working on the animation. Not in a build
      case 'packlab':
        return import.meta.env.DEV ? { n: 'packlab' } : { n: 'home' }
      // a made up binder, to see the screens the way a player does. Not in a build
      case 'demo':
        return import.meta.env.DEV ? { n: 'demo' } : { n: 'home' }
      case 'admin':
        return {
          n:
            s[1] === 'codes'
              ? 'acodes'
              : s[1] === 'pool'
                ? 'apool'
                : s[1] === 'event'
                  ? 'aevent'
                  : s[1] === 'survey'
                    ? 'asurvey'
                    : s[1] === 'flies'
                      ? 'aflies'
                      : 'admin',
        }
      default:
        return { n: 'home' }
    }
  }

  const TAB = new Set(['collection', 'trade', 'send', 'market', 'invites', 'me', 'admin', 'acodes', 'apool', 'aevent', 'asurvey', 'aflies'])
  const ADMIN = new Set(['admin', 'acodes', 'apool', 'aevent', 'asurvey', 'aflies'])
  // reachable without being a member yet. `claim` is where joining happens
  const OPEN = new Set(['gate', 'join', 'batch', 'restore', 'claim'])

  const route = $derived(resolve(R.path))
  let ready = $state(false)
  // the maintenance text someone tapped OK on: a new text shows again
  let dismissed = $state<string | null>(null)
  watchStatus()

  onMount(() => {
    refresh().finally(() => {
      ready = true
      // once per start: catches what an earlier session lost track of
      resync(true).then(inbox)
    })
    // a phone in the pocket asks nothing: every read goes through the relayer's share of a free RPC plan
    const timer = setInterval(() => document.hidden || (refresh(), inbox()), 15_000)
    // back from the pocket: fresh numbers right away
    const back = () => document.hidden || (refresh(), inbox())
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
    }
  })

  /** what was sent to our toad address. Not while a rebuild reads the same messages */
  async function inbox() {
    if (S.scan || S.demo || !S.member || S.member.tier === 'none') return
    const got = await checkInbox()
    if (got.flies > 0n) toast(t('+{n} 🪰 sent to your toad address', { n: fmtFlies(got.flies) }))
    for (const id of got.cards) toast(t('{card} #{id} was sent to you', { card: cardOf(id).name, id }))
  }

  // maker side: someone may fill one of our offers while we look at anything
  onMount(() => {
    // one check at a time: on a slow moment they'd pile up and make it slower
    let checking = false
    const timer = setInterval(async () => {
      if (checking || document.hidden || !waiting()) return
      checking = true
      const { swaps, flies, gifts } = await checkFills().finally(() => (checking = false))
      for (const s of swaps) toast(s.gotFlies ? t('Swapped! You got {n} 🪰', { n: fmtFlies(BigInt(s.gotFlies)) }) : t('Swapped! You got {card} #{id}', { card: cardOf(s.got).name, id: s.got }))
      if (flies > 0n) toast(t('+{n} 🪰 came in', { n: fmtFlies(flies) }))
      for (const g of gifts) toast(g.flies ? t('Your gift of {n} 🪰 was opened 🎁', { n: fmtFlies(BigInt(g.flies)) }) : t('Your gift #{id} was opened 🎁', { id: g.tokenId }))
    }, 5000)
    return () => clearInterval(timer)
  })

  $effect(() => {
    if (!ready) return
    const n = route.n
    const m = S.member
    // the card gallery is a dev tool, anyone may look
    if (n === 'gallery' || n === 'packlab') return
    if (n === 'demo') {
      // loaded only in dev, so a build doesn't carry the made up binder
      if (import.meta.env.DEV)
        import('./lib/demo').then(({ demoBinder }) => {
          const d = demoBinder()
          enterDemo(d.state, d.member, d.stats)
          go('/collection', { replace: true })
        })
      return
    }
    if (!S.wallet) {
      if (!OPEN.has(n) || n === 'claim') go('/gate', { replace: true })
      return
    }
    // the membership read for a freshly attached wallet is still on its way
    if (!m) return
    if (m.isAdmin) {
      if (!ADMIN.has(n)) go('/admin', { replace: true })
      return
    }
    if (m.tier === 'none') {
      if (!OPEN.has(n)) go('/gate', { replace: true })
      return
    }
    if (ADMIN.has(n) || n === 'gate' || n === 'join' || n === 'batch' || n === 'restore' || n === 'home') go('/collection', { replace: true })
  })

  const dx = $derived(R.dir * 26)
  // the tour, once per phone: a member in their binder, with nothing else going on
  const intro = $derived(
    ready && !INTRO.seen && route.n === 'collection' && !!S.wallet && !!S.member && !S.member.isAdmin && S.member.tier !== 'none' && !S.busy && !S.scan,
  )
</script>

<div class="shell">
  <div class="phone">
    {#if !ready}
      <div class="boot"><span class="a-bob"><img src="{import.meta.env.BASE_URL}warptoad.webp" alt="warptoad" draggable="false" /></span></div>
    {:else}
      {#key R.path}
        <div class="page" in:fly={{ x: dx, duration: 200, delay: 40 }} out:fly={{ x: -dx, duration: 140 }}>
          {#if route.n === 'join'}
            <Join payload={route.p ?? ''} />
          {:else if route.n === 'batch'}
            <BatchJoin id={route.p ?? ''} />
          {:else if route.n === 'restore'}
            <Restore />
          {:else if route.n === 'claim'}
            <Claim />
          {:else if route.n === 'collection'}
            <Collection />
          {:else if route.n === 'card'}
            <CardDetail id={route.p ?? ''} />
          {:else if route.n === 'trade'}
            <Trade />
          {:else if route.n === 'offer'}
            <TradeOffer />
          {:else if route.n === 'tscan'}
            <TradeScan />
          {:else if route.n === 'market'}
            <Market />
          {:else if route.n === 'incoming'}
            <TradeIncoming payload={route.p ?? ''} />
          {:else if route.n === 'gift'}
            {#key R.path}<GiftSend />{/key}
          {:else if route.n === 'giftin'}
            <GiftIncoming payload={route.p ?? ''} />
          {:else if route.n === 'badges'}
            <Badges />
          {:else if route.n === 'receive'}
            <Receive />
          {:else if route.n === 'send'}
            <Send />
          {:else if route.n === 'binder'}
            <BinderView payload={route.p ?? ''} />
          {:else if route.n === 'invites'}
            <Invites />
          {:else if route.n === 'task'}
            <Task />
          {:else if route.n === 'me'}
            <Me />
          {:else if route.n === 'withdraw'}
            <Withdraw />
          {:else if route.n === 'gallery'}
            <Gallery />
          {:else if route.n === 'packlab'}
            {#if import.meta.env.DEV}
              <!-- loaded only in dev, a build doesn't carry the lab -->
              {#await import('./screens/PackLab.svelte') then lab}<lab.default />{/await}
            {/if}
          {:else if route.n === 'admin'}
            <AdminHome />
          {:else if route.n === 'acodes'}
            <AdminCodes />
          {:else if route.n === 'apool'}
            <AdminPool />
          {:else if route.n === 'aevent'}
            <AdminEvent />
          {:else if route.n === 'asurvey'}
            <AdminSurvey />
          {:else if route.n === 'aflies'}
            <AdminFlies />
          {:else}
            <Gate />
          {/if}
        </div>
      {/key}

      {#if S.wallet && TAB.has(route.n)}
        <TabBar />
      {/if}
    {/if}

    {#if intro}<Intro />{/if}
    {#if S.busy}<Busy />{/if}
    <!-- update notices, see lib/status.svelte.ts. A reload only offered while nothing is running -->
    {#if U.maintenance && U.maintenance !== dismissed}
      <div class="notice warn a-pop" role="status">
        <span>🛠️</span>
        <p>{t(U.maintenance)}</p>
        <button class="btn btn-sm" onclick={() => (dismissed = U.maintenance)}>OK</button>
      </div>
    {:else if U.newVersion && !S.busy && !S.scan}
      <div class="notice a-pop" role="status">
        <span>✨</span>
        <p>{t("There's a new version of swaptoad.")}</p>
        <button class="btn btn-sm btn-go" onclick={() => location.reload()}>{t('Reload')}</button>
      </div>
    {/if}
    <!-- the binder rebuilding itself: shows it's working, blocks nothing -->
    {#if S.scan}
      <div class="scan a-pop" role="status">
        <span class="mag">🔎</span>
        <div class="txt">
          <b>{t('Checking the chain for your cards')}</b>
          <small>{S.scan.label} · {Math.round(S.scan.pct * 100)}%</small>
          <div class="track"><i style="width:{Math.round(S.scan.pct * 100)}%"></i></div>
        </div>
      </div>
    {/if}
    {#if import.meta.env.DEV && S.demo}
      <button class="demo" onclick={() => { leaveDemo(); go('/collection', { replace: true }) }}>
        pretend binder, nothing is on chain · <u>leave</u>
      </button>
    {/if}
    {#if S.toast}
      <div class="toast a-pop" class:bad={S.toast.bad}>{S.toast.text}</div>
    {/if}
    <!-- local dev only: a live deployment has no dev admin, and nobody at the event needs these switches -->
    <!-- not over the pack lab's recording mode either, that one gets filmed -->
    {#if deployment.dev && !/[?&](clean|record)\b/.test(R.path)}<DevPanel />{/if}
  </div>
</div>

<style>
  .shell {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
  }
  /* the pretend binder says so, a tag in the status bar strip so it covers none of the screen */
  .demo {
    position: absolute;
    left: 50%;
    top: 2px;
    z-index: 70;
    translate: -50% 0;
    padding: 0.05rem 0.6rem;
    font-size: 0.6rem;
    line-height: 1.4;
    white-space: nowrap;
    color: #fff8ec;
    background: rgba(36, 27, 18, 0.85);
    border: 0;
    border-radius: 999px;
  }
  .phone {
    position: relative;
    display: grid;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--color-paper);
  }
  .page {
    grid-area: 1 / 1;
    display: grid;
    min-height: 0;
  }
  .boot {
    display: grid;
    place-items: center;
  }
  .boot img {
    width: 96px;
    height: 96px;
  }
  .toast {
    position: absolute;
    left: 1rem;
    right: 1rem;
    top: calc(var(--safe-t) + 0.8rem);
    z-index: 90;
    padding: 0.8rem 1rem;
    background: var(--color-toad-lite);
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
    font-family: var(--font-display);
    text-align: center;
  }
  .notice {
    position: absolute;
    left: 0.7rem;
    right: 0.7rem;
    top: calc(var(--safe-t) + 0.5rem);
    z-index: 85;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.55rem 0.6rem 0.55rem 0.8rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .notice.warn {
    background: var(--color-sun);
  }
  .notice span {
    font-size: 1.2rem;
  }
  .notice p {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 0.8rem;
    font-weight: 700;
    line-height: 1.25;
  }
  .scan {
    position: absolute;
    left: 1rem;
    right: 1rem;
    bottom: calc(6rem + var(--safe-b));
    z-index: 45;
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.7rem 0.9rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .scan .mag {
    font-size: 1.5rem;
  }
  .scan .txt {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 0.15rem;
  }
  .scan b {
    font-family: var(--font-display);
    font-size: 0.9rem;
  }
  .scan small {
    font-size: 0.72rem;
    color: var(--color-ink-2);
  }
  .scan .track {
    height: 8px;
    margin-top: 0.2rem;
    background: var(--color-paper-2);
    border: 1.5px solid var(--ink);
    border-radius: 999px;
    overflow: hidden;
  }
  .scan .track i {
    display: block;
    height: 100%;
    background: var(--color-toad);
    transition: width 300ms ease;
  }
  .toast.bad {
    background: #ffd2de;
  }


  @media (min-width: 760px) and (min-height: 700px) {
    .shell {
      background: radial-gradient(circle at 50% 0%, #ffe9c9, #f6dcbd 55%, #e9cba6);
    }
    .phone {
      width: 392px;
      height: min(860px, 94vh);
      border: 12px solid #241b12;
      border-radius: 48px;
      box-shadow:
        0 30px 60px rgba(36, 27, 18, 0.35),
        inset 0 0 0 2px #3d3128;
    }
  }
</style>
