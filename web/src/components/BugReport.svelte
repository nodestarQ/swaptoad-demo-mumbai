<script lang="ts">
  import Sheet from './Sheet.svelte'
  import { bugPostUrl, X_HANDLE } from '../lib/bugs'
  import { t } from '../lib/i18n.svelte'

  // opened from the bug in the tab bar. Nothing opens by itself: this explains, and only the button in here goes to X
  let { open = $bindable(false) }: { open?: boolean } = $props()
</script>

<Sheet bind:open title={t('Found a bug?')}>
  <div class="how">
    <!-- paid with a staff gift link (Staff → Flies), one link holds up to 100, see StaffFlies.sol -->
    <div class="bounty">
      <span class="ic">🪰</span>
      <p><b>{t('Bug bounty:')}</b> {t('depending on how bad it is, we gift you up to')} <b>{t('60 flies')}</b> {t('as a thank you.')}</p>
    </div>
    <ol>
      <li>{t('Take a screenshot.')}</li>
      <li>{t('Post it to')} <b>@{X_HANDLE}</b> {t('on X and say how you got there.')}</li>
      <li>{t('Never post your 12 words.')}</li>
    </ol>
    <!-- built on tap: it quotes the latest error -->
    <a class="btn btn-go full" href={bugPostUrl()} onclick={(e) => (e.currentTarget.href = bugPostUrl())} target="_blank" rel="noopener noreferrer">
      {t('Write the post on X')}
    </a>
    <a class="btn full" href="https://x.com/{X_HANDLE}" target="_blank" rel="noopener noreferrer">{t('or just open @{handle}', { handle: X_HANDLE })}</a>
    <p class="sm">{t("Found a way to take someone else's cards or flies? Send it as a DM instead, not as a public post.")}</p>
  </div>
</Sheet>

<style>
  .how {
    display: grid;
    gap: 0.7rem;
  }
  .how p {
    margin: 0;
  }
  ol {
    list-style: decimal;
    margin: 0;
    padding-left: 1.2rem;
    display: grid;
    gap: 0.4rem;
  }
  .bounty {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.55rem 0.8rem;
    background: #fff8d6;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .bounty .ic {
    font-size: 1.4rem;
  }
  .bounty p {
    font-size: 0.88rem;
  }
  .sm {
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
  .full {
    width: 100%;
    text-align: center;
  }
</style>
