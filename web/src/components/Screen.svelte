<script lang="ts">
  import type { Snippet } from 'svelte'
  import Icon from './Icon.svelte'
  import { R, back, go } from '../lib/router.svelte'
  import { S } from '../lib/store.svelte'
  import { X_HANDLE } from '../lib/bugs'
  import { LANG, setLang, t } from '../lib/i18n.svelte'

  let {
    title = '',
    sub = '',
    showBack = false,
    backTo = '/collection',
    tabs = false,
    flush = false,
    tone = '',
    right,
    children,
  }: {
    title?: string
    sub?: string
    showBack?: boolean
    backTo?: string
    tabs?: boolean
    flush?: boolean
    tone?: string
    right?: Snippet
    children: Snippet
  } = $props()
</script>

<section class="screen no-bar" class:tabs style={tone ? `--tone:${tone}` : ''}>
  {#if title || showBack || right || tabs}
    <header class="head">
      <!-- the main screens share one bar on top: us on X and you, side by side on the right -->
      {#if tabs}
        <div class="bar">
          <!-- shows the other language: one tap switches the whole app, Me has the same switch -->
          <button class="box lang" onclick={() => setLang(LANG.code === 'zh' ? 'en' : 'zh')} aria-label={LANG.code === 'zh' ? 'Switch to English' : '切换到中文'} lang={LANG.code === 'zh' ? 'en' : 'zh-CN'}>
            {LANG.code === 'zh' ? 'EN' : '中文'}
          </button>
          <!-- on the Me page the X link sits with the other links instead -->
          {#if R.path !== '/me'}<a class="box" href="https://x.com/{X_HANDLE}" target="_blank" rel="noopener noreferrer" aria-label={t('@{handle} on X', { handle: X_HANDLE })}>
            <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"
              ><path
                fill="currentColor"
                d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
              /></svg
            >
          </a>{/if}
          {#if S.wallet && !S.member?.isAdmin}
            <!-- a second tap goes back to where you were -->
            <button class="box me" class:on={R.path === '/me'} onclick={() => (R.path === '/me' ? back('/collection') : go('/me'))}>
              <span class="av">{S.wallet.profile.avatar}</span> {t('Me')}
            </button>
          {/if}
        </div>
      {/if}
      {#if title || showBack || right}
        <div class="line">
          {#if showBack}
            <button class="btn btn-sm rnd" onclick={() => back(backTo)} aria-label={t('Back')}>
              <Icon n="left" size={20} />
            </button>
          {/if}
          <div class="ttl">
            {#if title}<h1>{title}</h1>{/if}
            {#if sub}<p class="sub">{sub}</p>{/if}
          </div>
          {#if right}<div class="rt">{@render right()}</div>{/if}
        </div>
      {/if}
    </header>
  {/if}
  <div class="body" class:flush>
    {@render children()}
  </div>
</section>

<style>
  .screen {
    grid-area: 1 / 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    padding-top: var(--safe-t);
  }
  .head {
    position: sticky;
    top: 0;
    z-index: 20;
    display: grid;
    gap: 0.6rem;
    padding: 0.85rem 1rem 0.6rem;
    background: linear-gradient(var(--color-paper) 72%, rgba(255, 246, 232, 0));
    backdrop-filter: blur(2px);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.7rem;
  }
  .bar {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 0.5rem;
  }
  .lang {
    font-weight: 800;
    font-size: 0.85rem;
    /* EN and 中文 differ in width, the bar shouldn't jump on a switch */
    min-width: 3.6rem;
    justify-content: center;
  }
  /* same rounded box as the panels, smaller */
  .box {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    height: 38px;
    padding: 0 0.75rem;
    color: var(--ink);
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 12px;
    box-shadow: 2px 2px 0 var(--ink);
    font-family: var(--font-display);
    font-size: 0.85rem;
    text-decoration: none;
  }
  .box:active {
    transform: translate(2px, 2px);
    box-shadow: none;
  }
  .box.on {
    background: var(--color-sun);
  }
  .me {
    padding-left: 0.3rem;
  }
  /* the avatar in its own circle inside the square button */
  .av {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    background: var(--color-paper-2);
    border: 2px solid var(--ink);
    border-radius: 999px;
    font-size: 0.95rem;
    line-height: 1;
  }
  .ttl {
    flex: 1;
    min-width: 0;
  }
  h1 {
    font-size: 1.6rem;
    line-height: 1.05;
    letter-spacing: -0.02em;
  }
  .sub {
    margin: 0.15rem 0 0;
    font-size: 0.8rem;
    color: var(--color-ink-2);
    font-weight: 700;
  }
  .rt {
    display: flex;
    gap: 0.4rem;
    flex: 0 0 auto;
  }
  .rnd {
    padding: 0.5rem;
    border-radius: 999px;
  }
  .body {
    flex: 1 0 auto;
    min-height: 0;
    padding: 0 1rem 1.4rem;
  }
  .body.flush {
    padding: 0;
  }
  .screen.tabs .body {
    padding-bottom: calc(6.2rem + var(--safe-b));
  }
</style>
