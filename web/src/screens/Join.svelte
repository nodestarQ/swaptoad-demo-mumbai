<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import { go } from '../lib/router.svelte'
  import { AVATARS, FAKE_HANDLES, pick, buzz, short } from '../lib/util'
  import { RULES, S, createWallet, inspectInvite, type InviteCheck } from '../lib/store.svelte'
  import { t } from '../lib/i18n.svelte'

  let { payload }: { payload: string } = $props()

  let check = $state<InviteCheck | null>(null)
  $effect(() => {
    inspectInvite(payload).then((c) => (check = c))
  })

  let handle = $state(S.wallet?.profile.handle ?? pick(FAKE_HANDLES) + String(10 + Math.floor(Math.random() * 89)))
  let avatar = $state(S.wallet?.profile.avatar ?? pick(AVATARS))
  const ok = $derived(handle.trim().length >= 2 && check?.ok === true)

  function join() {
    buzz(24)
    const profile = { handle: handle.trim().slice(0, 14), avatar }
    if (!S.wallet) createWallet(profile)
    go(`/claim?invite=${payload}`, { replace: true })
  }
</script>

<Screen showBack backTo="/gate" lang>
  {#if !check}
    <div class="hero"><span class="stamp">{t('checking the code…')}</span></div>
  {:else if !check.ok}
    <div class="hero">
      <span class="stamp bad a-shake">{t('no luck')}</span>
      <h1>{t('Hmm.')}</h1>
      <p class="why">{check.why}</p>
      <button class="btn" onclick={() => go('/gate')}>{t('Scan another code')}</button>
    </div>
  {:else}
    <div class="hero">
      <span class="stamp a-wiggle">{t('code looks good')}</span>
      <h1>{t("You're in.")}</h1>
      <p class="code mono">
        {check.staff ? t('from the staff desk') : t('from {who}', { who: short(check.inviter) })}
      </p>
    </div>

    <div class="panel tier">
      <div class="badge" class:t1={check.tier === 'tier1'}>{check.tier === 'tier1' ? 'TIER 1' : 'TIER 2'}</div>
      <ul>
        <li><b>1</b> {t('toad pack right now')}</li>
        {#if check.tier === 'tier1'}<li><b>{RULES.tier1Base}</b> {t('invite codes to hand out')}</li>{/if}
        <li><b>+1</b> {t('pack for every {n} friends who join on your codes', { n: RULES.signupsPerPull })}</li>
        <li>{t('a quick survey for')} <b>{RULES.surveyInvites}</b> {t('more codes')}</li>
      </ul>
    </div>

    <p class="label pk">{t('pick your look')}</p>
    <div class="avatars">
      {#each AVATARS as a}
        <button class="av" class:on={a === avatar} onclick={() => (avatar = a)}>{a}</button>
      {/each}
    </div>

    <input
      class="field han"
      bind:value={handle}
      maxlength="14"
      placeholder={t('your handle')}
      autocapitalize="off"
      autocomplete="off"
    />
    <p class="note">
      {t('Only shown to people you trade with.')} {S.wallet ? t('Uses the wallet already on this phone.') : t('A fresh wallet gets made on this phone.')}
    </p>

    <button class="btn btn-lg btn-go full" disabled={!ok} onclick={join}>{t('Grab my pack')}</button>
  {/if}
</Screen>

<style>
  .hero {
    text-align: center;
    margin: 0.5rem 0 1.4rem;
  }
  .stamp {
    display: inline-block;
    padding: 0.3rem 0.8rem;
    background: var(--color-sun);
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    font-family: var(--font-display);
    font-size: 0.75rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    box-shadow: 2px 2px 0 var(--ink);
  }
  .stamp.bad {
    background: #ffd2de;
  }
  h1 {
    font-size: 2.4rem;
    margin-top: 0.7rem;
  }
  .code {
    margin: 0.2rem 0 0;
    font-size: 0.9rem;
    color: var(--color-ink-2);
  }
  .why {
    margin: 0.5rem 0 1.2rem;
    color: var(--color-ink-2);
  }
  .tier {
    position: relative;
    padding: 1.3rem 1.1rem 1.1rem;
  }
  .badge {
    position: absolute;
    top: -13px;
    left: 1rem;
    padding: 0.25rem 0.7rem;
    background: var(--color-sky);
    color: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 999px;
    font-family: var(--font-display);
    font-size: 0.72rem;
    letter-spacing: 0.12em;
  }
  .badge.t1 {
    background: var(--color-pink);
  }
  ul {
    margin: 0;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.42rem;
    font-size: 0.92rem;
  }
  li::marker {
    color: var(--color-toad);
  }
  .pk {
    margin: 1.4rem 0 0.5rem;
  }
  .avatars {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 0.4rem;
  }
  .av {
    aspect-ratio: 1;
    font-size: 1.35rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 14px;
    transition: transform 120ms ease;
  }
  .av.on {
    background: var(--color-toad-lite);
    box-shadow: 2px 2px 0 var(--ink);
    transform: translateY(-3px);
  }
  .han {
    margin-top: 0.8rem;
  }
  .note {
    margin: 0.5rem 0 1.3rem;
    font-size: 0.78rem;
    color: var(--color-ink-2);
  }
  .full {
    width: 100%;
  }
</style>
