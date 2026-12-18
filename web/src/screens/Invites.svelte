<script lang="ts">
  import type { InviteCode } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Qr from '../components/Qr.svelte'
  import Icon from '../components/Icon.svelte'
  import { go } from '../lib/router.svelte'
  import { RULES, S, origin, wallet } from '../lib/store.svelte'
  import { t } from '../lib/i18n.svelte'

  const m = $derived(S.member)
  let codes = $state<InviteCode[]>([])
  let shown = $state<number | null>(null)
  let copied = $state<number | null>(null)

  // codes are derived from the seed: the same ones come back on every load, the chain says which got used
  $effect(() => {
    void m?.invitesAllowed
    void m?.invitesUsed
    wallet()
      .myInvites()
      .then((c) => (codes = c))
  })

  const open = $derived(codes.filter((c) => !c.used))
  const used = $derived(codes.filter((c) => c.used))
  const joined = $derived(m?.invitesUsed ?? 0)
  const toNext = $derived(RULES.signupsPerPull - (joined % RULES.signupsPerPull))
  const link = (c: InviteCode) => `${origin()}#/join/${c.payload}`

  /** the link straight to the clipboard, for when the share sheet doesn't offer copying */
  async function copyLink(c: InviteCode) {
    try {
      await navigator.clipboard.writeText(link(c))
      copied = c.index
      setTimeout(() => (copied = null), 1400)
    } catch {
      /* no clipboard (an http page) */
    }
  }

  async function share(c: InviteCode) {
    const url = link(c)
    try {
      if (navigator.share) await navigator.share({ title: t('swaptoad invite'), text: t('Come trade toads'), url })
      else await copyLink(c)
    } catch {
      /* user dismissed the share sheet */
    }
  }
</script>

<Screen tabs title={t('Invites')} sub={t('Every {n} people who join on your codes = 1 more pack.', { n: RULES.signupsPerPull })}>
  <div class="meter panel">
    <div class="mrow">
      <b>{t('{n} joined', { n: joined })}</b>
      <span class="chip">{open.length === 1 ? t('1 code left') : t('{n} codes left', { n: open.length })}</span>
    </div>
    <div class="track">
      {#each Array(Math.max(codes.length, 1)) as _, i}
        <i class:on={i < joined}></i>
      {/each}
    </div>
    <p class="mnote">
      {#if open.length === 0 && !m?.surveyDone}
        {codes.length ? t('All handed out.') : t('No codes yet.')} {t('The survey unlocks {n} more.', { n: RULES.surveyInvites })}
      {:else if open.length === 0}
        {t("That's every code you get.")}
      {:else}
        {toNext === 1 ? t('1 more person until your next pack.') : t('{n} more people until your next pack.', { n: toNext })}
      {/if}
    </p>
  </div>

  {#if !m?.surveyDone}
    <button class="quest" onclick={() => go('/task')}>
      <span class="qi">📝</span>
      <span class="qt">
        <b>{t('Side quest: the survey')}</b>
        <small>{t('2 minutes, get {n} fresh codes', { n: RULES.surveyInvites })}</small>
      </span>
      <Icon n="right" size={20} />
    </button>
  {/if}

  {#if open.length}
    <p class="label sec">{t('ready to hand out')}</p>
    <div class="tickets">
      {#each open as c (c.index)}
        <div class="tk">
          <div class="tkhd">
            <span class="code mono">{t('invite #{n}', { n: c.index + 1 })}</span>
            <span class="chip">{c.index >= (m?.tier === 'tier1' ? RULES.tier1Base : 0) ? t('bonus') : t('base')}</span>
          </div>
          {#if shown === c.index}
            <div class="qrbox">
              <Qr text={link(c)} size={220} />
              <p class="sm">{t('Let them point their camera at it.')}</p>
            </div>
          {/if}
          <div class="tkft">
            <button class="btn btn-sm" onclick={() => (shown = shown === c.index ? null : c.index)}>
              <Icon n="qr" size={16} />
              {shown === c.index ? t('Hide') : t('Show QR')}
            </button>
            <button class="btn btn-sm" onclick={() => share(c)}>
              <Icon n="share" size={16} />
              {t('Share')}
            </button>
            <button class="btn btn-sm" onclick={() => copyLink(c)}>
              <Icon n={copied === c.index ? 'check' : 'copy'} size={16} />
              {copied === c.index ? t('Copied') : t('Copy link')}
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  {#if used.length}
    <p class="label sec">{t('used up')}</p>
    <div class="tickets">
      {#each used as c (c.index)}
        <div class="tk gone">
          <div class="tkhd">
            <span class="code mono">{t('invite #{n}', { n: c.index + 1 })}</span>
            <span class="chip">{t('✅ someone joined')}</span>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</Screen>

<style>
  .meter {
    padding: 0.9rem 1rem;
    margin-bottom: 1rem;
  }
  .mrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .mrow b {
    font-family: var(--font-display);
    font-size: 1.15rem;
  }
  .track {
    display: flex;
    gap: 0.28rem;
    margin: 0.7rem 0 0.5rem;
  }
  .track i {
    flex: 1;
    height: 12px;
    border: 2px solid var(--ink);
    border-radius: 999px;
    background: #fff;
  }
  .track i.on {
    background: var(--color-toad);
  }
  .mnote {
    margin: 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }

  .quest {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    width: 100%;
    margin-bottom: 1.2rem;
    padding: 0.9rem 1rem;
    background: var(--color-grape);
    color: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 20px;
    box-shadow: 3px 3px 0 var(--ink);
    text-align: left;
  }
  .quest:active {
    transform: translate(3px, 3px);
    box-shadow: none;
  }
  .qi {
    font-size: 1.6rem;
  }
  .qt {
    flex: 1;
    display: grid;
  }
  .qt b {
    font-family: var(--font-display);
    font-size: 1rem;
  }
  .qt small {
    font-size: 0.75rem;
    opacity: 0.85;
  }

  .sec {
    margin: 1.4rem 0 0.55rem;
  }
  .tickets {
    display: grid;
    gap: 0.7rem;
  }
  .tk {
    padding: 0.85rem 0.9rem 0.7rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .tk.gone {
    background: transparent;
    box-shadow: none;
    border-style: dashed;
    border-color: var(--color-ink-3);
    opacity: 0.85;
  }
  .tkhd {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .code {
    font-size: 1.2rem;
    font-weight: 500;
    letter-spacing: 0.06em;
  }
  .qrbox {
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    padding: 0.9rem 0 0.6rem;
  }
  .tkft {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.7rem;
  }
  .sm {
    margin: 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
</style>
