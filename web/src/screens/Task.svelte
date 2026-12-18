<script lang="ts">
  import Socials from '../components/Socials.svelte'
  import { SURVEY, type Answer } from '@swaptoad/sdk'
  import Screen from '../components/Screen.svelte'
  import Icon from '../components/Icon.svelte'
  import Burst from '../components/Burst.svelte'
  import { go } from '../lib/router.svelte'
  import { RULES, S, deployment, humanize, refresh, toast, wallet } from '../lib/store.svelte'
  import { buzz } from '../lib/util'
  import { t } from '../lib/i18n.svelte'

  // the side quest: SURVEY from the sdk, one question per screen. The answers go onchain with completeSurvey
  const Q = SURVEY.questions
  let step = $state<'intro' | 'quiz' | 'sending' | 'done'>('intro')
  let i = $state(0)
  let answers = $state<Answer[]>(Q.map(() => null))
  let picks = $state<number[]>([])
  let text = $state('')
  let pop = $state(0)

  /**
   * unfinished answers stay on this phone, per wallet and deployment, so the survey can be finished later. Only the
   * complete set goes onchain, then the draft is gone
   */
  type Draft = { version: number; i: number; answers: Answer[] }
  const DRAFT = `swaptoad.survey.${deployment.contracts.gacha.toLowerCase()}${deployment.deployId ?? ''}.${S.wallet ? wallet().address : 'none'}`
  function loadDraft(): Draft | null {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) ?? 'null') as Draft | null
      return d && d.version === SURVEY.version && d.answers.length === Q.length ? d : null
    } catch {
      return null
    }
  }
  function saveDraft() {
    try {
      localStorage.setItem(DRAFT, JSON.stringify({ version: SURVEY.version, i, answers: $state.snapshot(answers) }))
    } catch {
      /* private mode: the survey still works, it just can't wait for later */
    }
  }
  function dropDraft() {
    try {
      localStorage.removeItem(DRAFT)
    } catch {
      /* nothing stored */
    }
  }
  let draft = $state(loadDraft())

  function resume() {
    if (!draft) return
    answers = draft.answers
    i = Math.min(draft.i, Q.length - 1)
    restoreInputs()
    step = 'quiz'
  }
  function fresh() {
    dropDraft()
    draft = null
    answers = Q.map(() => null)
    i = 0
    restoreInputs()
    step = 'quiz'
  }
  /** a revisited many or text question shows what was picked before */
  function restoreInputs() {
    const prev = answers[i]
    picks = Array.isArray(prev) ? prev : []
    text = typeof prev === 'string' ? prev : ''
  }

  const q = $derived(Q[i])
  // the toad hops along the progress bar
  const progress = $derived(step === 'quiz' ? i / Q.length : step === 'intro' ? 0 : 1)

  function next(a: Answer) {
    buzz(10)
    answers[i] = a
    pop++
    if (i < Q.length - 1) {
      i++
      restoreInputs()
      saveDraft()
      return
    }
    saveDraft()
    send()
  }

  function back() {
    if (i === 0) {
      draft = loadDraft()
      return (step = 'intro')
    }
    i--
    restoreInputs()
    saveDraft()
  }

  function later() {
    saveDraft()
    go('/invites')
  }

  function toggle(n: number, max: number) {
    buzz(6)
    if (picks.includes(n)) picks = picks.filter((x) => x !== n)
    else if (picks.length < max) picks = [...picks, n]
  }

  async function send() {
    step = 'sending'
    try {
      await wallet().completeSurvey($state.snapshot(answers))
      dropDraft()
      await refresh()
      buzz([30, 60, 90])
      step = 'done'
    } catch (e) {
      toast(humanize(e), true)
      step = 'quiz'
    }
  }

  // the answer goes onchain as at most 255 UTF-8 bytes (sdk/src/survey.ts): a Chinese character is 3, so 140 of them
  // would be cut, maybe mid-character. Stop typing at the limit instead
  const enc = new TextEncoder()
  function fitBytes(v: string): string {
    while (enc.encode(v).length > 255) v = Array.from(v).slice(0, -1).join('')
    return v
  }
</script>

<Screen showBack={step === 'intro' || step === 'done' || !!S.member?.surveyDone} backTo="/invites" title={t('Side quest')}>
  {#if S.member?.surveyDone && step !== 'done'}
    <div class="mid">
      <p class="em">✅</p>
      <p class="big">{t('Already done.')}</p>
      <p class="sm">{t('You collected your {n} bonus codes. Thanks for the answers!', { n: RULES.surveyInvites })}</p>
      <button class="btn btn-go" onclick={() => go('/invites')}>{t('My codes')}</button>
    </div>
  {:else if step === 'intro'}
    <div class="mid">
      <p class="em a-bob">📝</p>
      <p class="big">{t('{n} quick questions.', { n: Q.length })}</p>
      <p class="sm">
        {t("About 3 minutes, mostly tapping. Tell us what's missing in privacy tools and how private swaps feel. You unlock")}
        <b>{t('{n} more invite codes', { n: RULES.surveyInvites })}</b>{t('.')}
      </p>
      <div class="panel note">
        <p class="label">{t('heads up')}</p>
        <p>
          {t('Your answers go onchain with this event wallet, so anyone can read them, not only us. Nothing else about you is in there. The wallet is a throwaway for the demo.')}
        </p>
      </div>
      {#if draft}
        <button class="btn btn-lg btn-go w" onclick={resume}>{t('Continue at question {n}', { n: Math.min(draft.i, Q.length - 1) + 1 })}</button>
        <button class="btn w" onclick={fresh}>{t('Start over')}</button>
      {:else}
        <button class="btn btn-lg btn-go w" onclick={fresh}>{t("Let's go")}</button>
      {/if}
      <p class="sm">{t('You can stop any time, your answers wait on this phone until you finish.')}</p>
    </div>
  {:else if step === 'quiz'}
    <div class="track">
      <div class="bar"><i style="width:{progress * 100}%"></i></div>
      <img class="hopper" style="left:calc({progress * 100}% - 14px)" src="{import.meta.env.BASE_URL}warptoad.webp" alt="" />
    </div>
    <div class="quiz">
      <div class="top">
        <button class="btn btn-sm" onclick={back} aria-label={t('Back')}><Icon n="left" size={18} /></button>
        <button class="later" onclick={later}>{t('finish later')}</button>
        <span class="count mono">{i + 1}/{Q.length}</span>
      </div>
      {#key i}
        <h2 class="a-pop">{t(q.q)}</h2>
      {/key}

      {#if q.kind === 'scale'}
        <div class="scale">
          {#each q.options as o, n}
            <button class="face" class:on={answers[i] === n} onclick={() => next(n)} aria-label={t(o.label)}>{o.emoji}</button>
          {/each}
        </div>
        <div class="ends"><span>{t(q.low)}</span><span>{t(q.high)}</span></div>
      {:else if q.kind === 'one'}
        <div class="opts">
          {#each q.options as o, n}
            <button class="opt" class:on={answers[i] === n} onclick={() => next(n)}><span>{o.emoji}</span>{t(o.label)}</button>
          {/each}
        </div>
      {:else if q.kind === 'many'}
        <div class="chips">
          {#each q.options as o, n}
            <button class="opt chipish" class:on={picks.includes(n)} disabled={!picks.includes(n) && picks.length >= q.max} onclick={() => toggle(n, q.max)}>
              <span>{o.emoji}</span>{t(o.label)}
            </button>
          {/each}
        </div>
        <button class="btn btn-lg btn-go w" disabled={picks.length === 0} onclick={() => next([...picks].sort((a, b) => a - b))}>
          {picks.length === 0 ? t('Pick at least one') : t('Next ({n}/{max})', { n: picks.length, max: q.max })}
        </button>
      {:else if q.kind === 'text'}
        <textarea class="field" bind:value={() => text, (v) => (text = fitBytes(v))} maxlength={q.max} rows="3" placeholder={t(q.placeholder)}></textarea>
        <p class="sm right mono">{text.length}/{q.max}</p>
        <div class="two">
          <button class="btn btn-lg" onclick={() => next(null)}>{t('Skip')}</button>
          <button class="btn btn-lg btn-go" disabled={!text.trim()} onclick={() => next(text.trim())}>{t('Send it ✨')}</button>
        </div>
      {/if}
    </div>
    {#key pop}{#if pop > 0}<div class="burst"><Burst emoji={['✨', '🪰', '💚']} n={6} /></div>{/if}{/key}
  {:else if step === 'sending'}
    <div class="mid">
      <div class="spin"></div>
      <p class="big">{t('Putting your answers onchain…')}</p>
      <p class="sm mono">{t('sponsored transaction')}</p>
    </div>
  {:else}
    <div class="mid rel">
      <Burst emoji={['🎟️', '✨', '🎉']} n={16} />
      <p class="em">🎟️</p>
      <p class="big">{t('{n} codes unlocked.', { n: RULES.surveyInvites })}</p>
      <p class="sm">{t('Thanks! Hand them out, every friend who joins brings you more flies.')}</p>
      <button class="btn btn-lg btn-go w" onclick={() => go('/invites')}>
        <Icon n="ticket" size={20} /> {t('Go get them scanned')}
      </button>
      <div class="soc"><Socials title={t('want to hear what we build with your answers?')} /></div>
    </div>
  {/if}
</Screen>

<style>
  .soc {
    margin-top: 1.4rem;
  }
  .mid {
    display: grid;
    justify-items: center;
    gap: 0.6rem;
    text-align: center;
    padding-top: 1.5rem;
  }
  .rel {
    position: relative;
  }
  .em {
    margin: 0;
    font-size: 3.2rem;
  }
  .big {
    margin: 0;
    font-family: var(--font-display);
    font-size: 1.35rem;
  }
  .sm {
    margin: 0;
    font-size: 0.85rem;
    color: var(--color-ink-2);
  }
  .right {
    text-align: right;
  }
  .note {
    margin: 0.4rem 0 0.6rem;
    padding: 0.8rem 0.9rem;
    text-align: left;
    background: var(--color-paper-2);
  }
  .note p:last-child {
    margin: 0.3rem 0 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .w {
    width: 100%;
  }

  .track {
    position: relative;
    height: 34px;
    margin: 0.2rem 0 0.8rem;
  }
  .bar {
    position: absolute;
    left: 0;
    right: 0;
    top: 22px;
    height: 10px;
    background: #fff;
    border: 2px solid var(--ink);
    border-radius: 999px;
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--color-toad);
    transition: width 320ms cubic-bezier(0.3, 1.4, 0.5, 1);
  }
  .hopper {
    position: absolute;
    top: -2px;
    width: 30px;
    height: 30px;
    transition: left 320ms cubic-bezier(0.3, 1.4, 0.5, 1);
    animation: hop 0.9s ease-in-out infinite;
  }
  @keyframes hop {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-5px);
    }
  }

  .quiz {
    display: grid;
    gap: 0.9rem;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .later {
    margin-left: auto;
    margin-right: 0.7rem;
    padding: 0;
    border: 0;
    background: none;
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--color-ink-2);
    text-decoration: underline;
  }
  .count {
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  h2 {
    margin: 0;
    font-size: 1.45rem;
    line-height: 1.2;
  }
  .opts,
  .chips {
    display: grid;
    gap: 0.5rem;
  }
  .chips {
    grid-template-columns: 1fr 1fr;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.85rem 0.9rem;
    text-align: left;
    font-weight: 700;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
    box-shadow: 3px 3px 0 var(--ink);
    transition: transform 100ms ease;
  }
  .opt span {
    font-size: 1.4rem;
    line-height: 1;
  }
  .opt:active {
    transform: translate(2px, 2px);
    box-shadow: 1px 1px 0 var(--ink);
  }
  .opt.on {
    background: var(--color-toad-lite);
  }
  .opt:disabled {
    opacity: 0.4;
  }
  .chipish {
    padding: 0.65rem 0.6rem;
    font-size: 0.85rem;
  }
  .chipish span {
    font-size: 1.15rem;
  }
  .scale {
    display: flex;
    justify-content: space-between;
    gap: 0.35rem;
  }
  .face {
    flex: 1;
    aspect-ratio: 1;
    font-size: 1.9rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
    box-shadow: 3px 3px 0 var(--ink);
    transition: transform 120ms cubic-bezier(0.3, 1.6, 0.5, 1);
  }
  .face:active {
    transform: scale(1.15) rotate(-6deg);
  }
  .face.on {
    background: var(--color-sun);
  }
  .ends {
    display: flex;
    justify-content: space-between;
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--color-ink-2);
  }
  textarea {
    width: 100%;
    resize: none;
    font-size: 1rem;
  }
  .two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .burst {
    position: fixed;
    left: 50%;
    top: 40%;
    pointer-events: none;
  }
  .spin {
    width: 46px;
    height: 46px;
    border: 4px solid var(--color-paper-2);
    border-top-color: var(--color-toad);
    border-radius: 999px;
    animation: rot 0.8s linear infinite;
  }
  @keyframes rot {
    to {
      transform: rotate(360deg);
    }
  }
</style>
