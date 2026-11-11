<script lang="ts">
  import Sheet from './Sheet.svelte'
  import { go } from '../lib/router.svelte'
  import { S, deployment, devStaffInvite, forgetWallet, leaveDemo, run } from '../lib/store.svelte'
  import { short } from '../lib/util'

  let open = $state(false)

  const who = $derived(
    !S.wallet ? 'no wallet' : S.member?.isAdmin ? 'staff' : `${S.member?.tier ?? '?'} · ${S.wallet.profile.handle}`,
  )

  async function staffInvite() {
    const payload = await run('Signing a staff code', 'with the local dev admin key', devStaffInvite)
    if (payload) {
      open = false
      go(`/join/${payload}`)
    }
  }

  const jumps = [
    ['/collection', 'Binder'],
    ['/claim', 'Open a pack'],
    ['/trade', 'Trade'],
    ['/invites', 'Invites'],
    ['/task', 'Survey'],
    ['/me', 'Me'],
    ['/withdraw', 'Withdraw'],
  ]
</script>

<button class="fab" onclick={() => (open = true)} aria-label="Dev controls">dev</button>

<Sheet bind:open title="Dev controls">
  <p class="now">you are: <b>{who}</b></p>
  <p class="now mono">chain {deployment.chainId} · gacha {short(deployment.contracts.gacha)}</p>
  <p class="now">page {location.protocol}//{location.host}{isSecureContext ? '' : ' · not secure, no camera'}</p>
  <p class="now">
    proving {S.isolated ? 'multi-threaded' : 'single-threaded'}{S.lastProofMs ? ` · last proof ${(S.lastProofMs / 1000).toFixed(1)}s` : ''}
  </p>

  {#if deployment.dev}
    <p class="label">no staff phone around?</p>
    <div class="row">
      <button class="btn btn-sm" onclick={staffInvite} disabled={!!S.member && S.member.tier !== 'none'}>
        🎟️ join with a staff code
      </button>
    </div>
  {/if}

  {#if S.wallet && !S.member?.isAdmin}
    <p class="label">screens</p>
    <div class="row">
      {#each jumps as [p, l]}
        <button class="btn btn-sm" onclick={() => { go(p); open = false }}>{l}</button>
      {/each}
    </div>
  {/if}

  <p class="label">cards</p>
  <div class="row">
    <button class="btn btn-sm" onclick={() => { go('/gallery'); open = false }}>🃏 all cards and variants</button>
    {#if import.meta.env.DEV}
      {#if S.demo}
        <button class="btn btn-sm" onclick={() => { leaveDemo(); go('/collection', { replace: true }); open = false }}>👀 leave the pretend binder</button>
      {:else}
        <button class="btn btn-sm" onclick={() => { go('/demo'); open = false }}>👀 pretend binder</button>
      {/if}
      <button class="btn btn-sm" onclick={() => { go('/packlab'); open = false }}>🎁 pack lab</button>
      <button class="btn btn-sm" onclick={() => { go('/packlab?record'); open = false }}>🎥 record a pull</button>
    {/if}
  </div>

  <p class="label">two players, one laptop</p>
  <p class="note">
    Open a private window for the second player: it gets its own wallet. Copy links between windows instead of
    scanning.
  </p>

  <button class="btn btn-sm hot" onclick={() => { forgetWallet(); go('/gate', { replace: true }); open = false }}>
    forget this wallet
  </button>

  <p class="note">Local dev only, this panel wouldn't ship.</p>
</Sheet>

<style>
  .fab {
    position: absolute;
    right: 0;
    top: 50%;
    translate: 0 -50%;
    z-index: 50;
    width: 24px;
    padding: 0.75rem 0;
    background: var(--ink);
    color: var(--color-paper);
    border: 0;
    border-radius: 10px 0 0 10px;
    font-family: var(--font-display);
    font-size: 0.62rem;
    letter-spacing: 0.08em;
    writing-mode: vertical-rl;
    opacity: 0.35;
  }
  .fab:active {
    opacity: 1;
  }
  .now {
    margin: -0.3rem 0 1rem;
    font-size: 0.85rem;
    color: var(--color-ink-2);
  }
  .now b {
    color: var(--ink);
  }
  .label {
    margin: 1rem 0 0.45rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .hot {
    margin-top: 1.4rem;
    background: var(--color-pink);
    color: #fff;
  }
  .note {
    margin: 1rem 0 0;
    font-size: 0.72rem;
    color: var(--color-ink-3);
  }
</style>
