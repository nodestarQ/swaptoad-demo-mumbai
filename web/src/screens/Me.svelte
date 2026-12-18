<script lang="ts">
  import Socials from '../components/Socials.svelte'
  import Screen from '../components/Screen.svelte'
  import Icon from '../components/Icon.svelte'
  import { go } from '../lib/router.svelte'
  import { FLIES, RULES, S, badgeFliesEarned, badgeRows, deployment, fliesSpendable, fmtFlies, forgetWallet, owned, rebuildWallet, wallet } from '../lib/store.svelte'
  import { short, timeAgo } from '../lib/util'
  import { resetIntro } from '../lib/intro.svelte'
  import { LANG, setLang, t } from '../lib/i18n.svelte'

  const m = $derived(S.member)
  const st = $derived(S.stats)
  // the demo binder has no real wallet behind it (dev only)
  const address = $derived(S.wallet && !S.demo ? wallet().address : '')
  const fromInvites = $derived((m?.invitesUsed ?? 0) * FLIES.invite)
  const packsOpened = $derived(S.wallet?.cards.filter((c) => c.via === 'pack').length ?? 0)
  const badges = $derived(badgeRows())
  const badgeFlies = $derived(badgeFliesEarned())
  const cutoff = $derived(st?.cutoff ? new Date(st.cutoff * 1000) : null)

  let confirmReset = $state(false)
  let showWords = $state(false)
  let copied = $state(false)
  const syncing = $derived(!!S.scan)
  const sync = () => rebuildWallet()

  async function copyWords() {
    try {
      await navigator.clipboard.writeText(S.wallet!.mnemonic)
      copied = true
      setTimeout(() => (copied = false), 1400)
    } catch {
      /* no clipboard, they can still read it */
    }
  }
</script>

<Screen tabs title={t('Me')}>
  <!-- the top bar leaves X out on this page, it sits here with the website -->
  <div class="soc"><Socials xText={t('follow us on X')} webText={t('read more at warptoad.org')} /></div>

  <div class="who panel">
    <span class="av">{S.wallet?.profile.avatar}</span>
    <div>
      <h2>{S.wallet?.profile.handle}</h2>
      <p class="sub">
        {m?.joinedAt ? t('joined {when}', { when: timeAgo(m.joinedAt * 1000) }) : ''} · {t('invited by {who}', { who: m ? short(m.invitedBy) : '?' })}
      </p>
    </div>
    <span class="tier" class:t1={m?.tier === 'tier1'}>{m?.tier === 'tier1' ? 'TIER 1' : 'TIER 2'}</span>
  </div>

  <div class="stats">
    {#each [[t('cards held'), owned().length], [t('flies'), fmtFlies(fliesSpendable())], [t('packs opened'), packsOpened], [t('swaps'), S.wallet?.swaps.length ?? 0], [t('friends in'), m?.invitesUsed ?? 0]] as [l, v]}
      <div class="stat">
        <b>{v}</b>
        <span>{l}</span>
      </div>
    {/each}
  </div>

  <p class="label sec">{t('how you earn')}</p>
  <div class="panel rules">
    <div class="rl hit">
      <i>1</i><span>{t('getting onboarded, enough for 1 pack')}</span><b>{FLIES.join} 🪰</b>
    </div>
    <div class="rl" class:hit={fromInvites > 0}>
      <i>2</i><span>{t('every friend who joins on your codes, {n} each', { n: FLIES.invite })}</span>
      <b>+{fromInvites} 🪰</b>
    </div>
    <div class="rl hit">
      <i>⟲</i><span>{t('a pack costs {n}, the shop sends back', { n: FLIES.pack })}</span><b>{FLIES.refund} 🪰</b>
    </div>
    <button class="rl link" class:hit={badgeFlies > 0} onclick={() => go('/badges')}>
      <i>🏅</i><span>{t('badges: collect cards and prove it, {n} of {total} so far', { n: badges.filter((b) => b.claimed).length, total: badges.length })}</span>
      <b>+{badgeFlies} 🪰</b>
    </button>
    <div class="rl" class:hit={m?.surveyDone}>
      <i>3</i><span>{t('the survey side quest')}</span><b>{t('{n} codes', { n: RULES.surveyInvites })}</b>
    </div>
    <button class="rl link" onclick={() => (resetIntro(), go('/collection'))}>
      <i>?</i><span>{t('how swaptoad works, the short tour')}</span><b>›</b>
    </button>
  </div>

  <p class="label sec">{t('language')}</p>
  <div class="panel lang" role="group" aria-label={t('language')}>
    <button class="btn btn-sm" class:btn-go={LANG.code === 'en'} aria-pressed={LANG.code === 'en'} onclick={() => setLang('en')}>EN</button>
    <button class="btn btn-sm" class:btn-go={LANG.code === 'zh'} aria-pressed={LANG.code === 'zh'} onclick={() => setLang('zh')}>中文</button>
  </div>

  <p class="label sec">{t('the event')}</p>
  {#if S.wallet?.withdrawnTo}
    <div class="panel ev done">
      <Icon n="check" size={20} />
      <div>
        <b>{t('Moved out')}</b>
        <small class="mono">{S.wallet.withdrawnTo}</small>
      </div>
    </div>
  {/if}
  {#if st?.withdrawOpen}
    <button class="panel ev act" onclick={() => go('/withdraw')}>
      <Icon n="wallet" size={22} />
      <div>
        <b>{t("Event's over. Take your toads")}</b>
        <small>{t('Move them to a fresh address and cut the trail.')}</small>
      </div>
      <Icon n="right" size={20} />
    </button>
  {:else}
    <div class="panel ev">
      <span class="dot"></span>
      <div>
        <b>{t('Running')}</b>
        <small>
          {cutoff ? t('Fees are on us. Ends {when}, then you can move everything to a clean wallet.', { when: cutoff.toLocaleString(LANG.code === 'zh' ? 'zh-CN' : undefined) }) : t('Fees are on us. Then you can move everything to a clean wallet.')}
        </small>
      </div>
    </div>
  {/if}

  <p class="label sec">{t('your wallet')}</p>
  <div class="panel wal">
    <p class="addr mono">{address}</p>
    <p class="tiny">
      {t('This address only signs invites and gacha calls. Your cards never touch it, they sit in the pool as private notes.')}
    </p>
    {#if showWords}
      <p class="words mono">{S.wallet?.mnemonic}</p>
      <p class="tiny warn">{t("Anyone with these words owns your toads. Write them down, don't screenshot them.")}</p>
      <div class="row">
        <button class="btn btn-sm" onclick={copyWords}><Icon n={copied ? 'check' : 'copy'} size={16} /> {copied ? t('Copied') : t('Copy')}</button>
        <button class="btn btn-sm" onclick={() => (showWords = false)}><Icon n="eyeoff" size={16} /> {t('Hide')}</button>
      </div>
    {:else}
      <button class="btn btn-sm" onclick={() => (showWords = true)}><Icon n="eye" size={16} /> {t('Show my 12 words')}</button>
    {/if}
    <p class="tiny">{t('Binder shows a card you already traded or gave away, or misses one? This checks every card against the chain.')}</p>
    <button class="btn btn-sm" onclick={sync} disabled={syncing}>
      <Icon n="refresh" size={16} /> {syncing ? t('Checking the chain') : t('Resync with the chain')}
    </button>
  </div>

  <div class="foot">
    <p class="disc">
      <b>{deployment.chainId === 31337 ? t('Local test build.') : t('Testnet demo.')}</b>
      {S.lastProofMs ? t('Proofs are real, made on this phone, the last one took {s}s', { s: (S.lastProofMs / 1000).toFixed(1) }) : t('Proofs are real, made on this phone')}
      {S.isolated ? t('(multi-threaded).') : t('(single-threaded).')}
      {deployment.chainId === 31337 ? t('The chain is a hardhat node on the laptop.') : t('Everything runs on Sepolia, gas is on us.')}
    </p>
    {#if confirmReset}
      <div class="conf">
        <span>{t('Forget this wallet? Without your 12 words the cards are gone for good.')}</span>
        <button class="btn btn-sm btn-hot" onclick={() => { forgetWallet(); go('/gate', { replace: true }) }}>
          {t('Yes, forget it')}
        </button>
        <button class="btn btn-sm" onclick={() => (confirmReset = false)}>{t('No')}</button>
      </div>
    {:else}
      <button class="btn btn-sm" onclick={() => (confirmReset = true)}>
        <Icon n="trash" size={16} /> {t('Forget wallet on this phone')}
      </button>
    {/if}
  </div>
</Screen>

<style>
  .lang {
    display: flex;
    gap: 0.5rem;
    padding: 0.6rem;
  }
  .lang .btn {
    flex: 1;
  }
  .soc {
    margin-bottom: 1rem;
  }
  .who {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.9rem;
    margin-bottom: 1rem;
  }
  .av {
    display: grid;
    place-items: center;
    width: 58px;
    height: 58px;
    flex: 0 0 auto;
    font-size: 1.8rem;
    background: var(--color-toad-lite);
    border: 2.5px solid var(--ink);
    border-radius: 999px;
  }
  .who div {
    flex: 1;
    min-width: 0;
  }
  h2 {
    font-size: 1.35rem;
  }
  .sub {
    margin: 0.1rem 0 0;
    font-size: 0.76rem;
    color: var(--color-ink-2);
  }
  .tier {
    padding: 0.28rem 0.6rem;
    background: var(--color-sky);
    color: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    font-family: var(--font-display);
    font-size: 0.68rem;
    letter-spacing: 0.1em;
  }
  .tier.t1 {
    background: var(--color-pink);
  }

  .stats {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.4rem;
  }
  .stat {
    display: grid;
    justify-items: center;
    gap: 0.1rem;
    padding: 0.6rem 0.2rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
    box-shadow: 2px 2px 0 var(--ink);
  }
  .stat b {
    font-family: var(--font-display);
    font-size: 1.35rem;
    line-height: 1;
  }
  .stat span {
    font-size: 0.6rem;
    text-align: center;
    color: var(--color-ink-2);
    line-height: 1.15;
  }

  .sec {
    margin: 1.5rem 0 0.55rem;
  }
  .rules {
    padding: 0.85rem 0.95rem;
  }
  .rl {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.5rem 0;
    border-bottom: 2px dashed var(--color-paper-2);
    font-size: 0.86rem;
  }
  /* a row that goes somewhere: a button that looks like the others */
  .rl.link {
    width: 100%;
    background: none;
    border-top: 0;
    border-left: 0;
    border-right: 0;
    text-align: left;
    font: inherit;
    color: inherit;
  }
  .rl:last-child {
    border-bottom: 0;
  }
  .rl i {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    flex: 0 0 auto;
    font-style: normal;
    font-family: var(--font-display);
    font-size: 0.75rem;
    background: var(--color-paper-2);
    border: 2px solid var(--ink);
    border-radius: 999px;
  }
  .rl.hit i {
    background: var(--color-toad);
    color: #fff;
  }
  .rl span {
    flex: 1;
  }
  .rl b {
    font-family: var(--font-display);
    white-space: nowrap;
  }

  .ev {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    padding: 0.85rem 0.95rem;
    text-align: left;
  }
  .ev div {
    flex: 1;
    display: grid;
    min-width: 0;
  }
  .ev b {
    font-family: var(--font-display);
    font-size: 1rem;
  }
  .ev small {
    font-size: 0.76rem;
    color: var(--color-ink-2);
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ev .dot {
    width: 12px;
    height: 12px;
    border-radius: 999px;
    background: var(--color-toad);
    border: 2px solid var(--ink);
    animation: bob 1.6s ease-in-out infinite;
  }
  .ev.act {
    background: var(--color-sun);
  }
  .ev.act:active {
    transform: translate(3px, 3px);
    box-shadow: none;
  }
  .ev.done {
    background: var(--color-toad-lite);
  }

  .wal {
    display: grid;
    gap: 0.5rem;
    padding: 0.9rem 1rem;
  }
  .addr {
    margin: 0;
    font-size: 0.72rem;
    word-break: break-all;
  }
  .words {
    margin: 0.2rem 0 0;
    padding: 0.7rem;
    font-size: 0.85rem;
    line-height: 1.6;
    background: var(--color-paper-2);
    border: 2px dashed var(--ink);
    border-radius: 12px;
  }
  .tiny {
    margin: 0;
    font-size: 0.72rem;
    color: var(--color-ink-2);
  }
  .tiny.warn {
    color: var(--color-pink);
    font-weight: 800;
  }
  .row {
    display: flex;
    gap: 0.5rem;
  }
  .foot {
    margin-top: 2rem;
    display: grid;
    justify-items: center;
    gap: 0.8rem;
    text-align: center;
  }
  .disc {
    margin: 0;
    font-size: 0.74rem;
    line-height: 1.5;
    color: var(--color-ink-3);
    max-width: 21rem;
  }
  .conf {
    display: grid;
    gap: 0.4rem;
    justify-items: center;
    font-size: 0.82rem;
  }
</style>
