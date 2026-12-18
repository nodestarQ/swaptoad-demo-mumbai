<script lang="ts">
  import Icon from './Icon.svelte'
  import BugReport from './BugReport.svelte'
  import { R, go } from '../lib/router.svelte'
  import { S } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  const openCodes = $derived(S.member ? Math.max(0, S.member.invitesAllowed - S.member.invitesUsed) : 0)

  const tabs = $derived(
    S.member?.isAdmin
      ? [
          { p: '/admin', i: 'chart', l: 'Dash', n: 0 },
          { p: '/admin/codes', i: 'ticket', l: 'Codes', n: 0 },
          { p: '/admin/flies', i: 'gift', l: 'Flies', n: 0 },
          { p: '/admin/pool', i: 'cards', l: 'Pool', n: 0 },
          { p: '/admin/event', i: 'sliders', l: 'Event', n: 0 },
        ]
      : [
          { p: '/collection', i: 'cards', l: 'Cards', n: 0 },
          { p: '/trade', i: 'swap', l: 'Trade', n: 0 },
          { p: '/send', i: 'send', l: 'Send', n: 0 },
          { p: '/market', i: 'shop', l: 'Market', n: 0 },
          { p: '/invites', i: 'ticket', l: 'Invite', n: openCodes },
        ],
  )

  // longest prefix wins, otherwise /admin lights up on every /admin/* route
  const current = $derived(
    tabs
      .map((tab) => tab.p)
      .filter((p) => R.path === p || R.path.startsWith(p + '/'))
      .sort((a, b) => b.length - a.length)[0],
  )
  const active = (p: string) => p === current
  // Me lives in the top bar now, this spot reports bugs
  let bug = $state(false)
  // a new screen closes it
  $effect(() => {
    void R.path
    bug = false
  })
</script>

<nav class="bar" style="padding-bottom:calc(0.45rem + var(--safe-b))">
  {#each tabs as tab}
    <button
      class="tab"
      class:on={active(tab.p)}
      onclick={() => {
        buzz(8)
        go(tab.p)
      }}
    >
      <span class="ic">
        <Icon n={tab.i} size={23} w={active(tab.p) ? 2.6 : 2.1} />
        {#if tab.n}<i class="bub">{tab.n}</i>{/if}
      </span>
      <span class="lb">{S.member?.isAdmin ? tab.l : t(tab.l)}</span>
    </button>
  {/each}
  <button class="tab" onclick={() => (bug = true)}>
    <span class="ic bugc">🐛</span>
    <span class="lb">{t('Bug?')}</span>
  </button>
</nav>

<BugReport bind:open={bug} />

<style>
  .bar {
    position: absolute;
    left: 0.7rem;
    right: 0.7rem;
    bottom: 0.7rem;
    z-index: 40;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 0.2rem;
    padding: 0.45rem 0.35rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 22px;
    box-shadow: 0 4px 0 var(--ink);
  }
  .tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.15rem;
    padding: 0.35rem 0.2rem 0.25rem;
    background: none;
    border: 0;
    border-radius: 15px;
    color: var(--color-ink-3);
    transition: color 120ms ease;
  }
  .tab.on {
    color: var(--ink);
  }
  .ic {
    position: relative;
    display: grid;
    place-items: center;
    width: 38px;
    height: 28px;
    border-radius: 999px;
    transition: background 140ms ease;
  }
  .tab.on .ic {
    background: var(--color-sun);
    box-shadow: inset 0 0 0 2px var(--ink);
  }
  /* the one tab that isn't a place: a colored circle */
  .bugc {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    background: var(--color-sun);
    border: 2px solid var(--ink);
    border-radius: 999px;
    font-size: 1rem;
    line-height: 1;
  }
  .lb {
    font-family: var(--font-display);
    font-size: 0.65rem;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .bub {
    position: absolute;
    top: -3px;
    right: 0;
    min-width: 16px;
    height: 16px;
    padding: 0 3px;
    display: grid;
    place-items: center;
    font-size: 10px;
    font-style: normal;
    font-weight: 800;
    color: #fff;
    background: var(--color-pink);
    border: 2px solid var(--ink);
    border-radius: 999px;
  }
</style>
