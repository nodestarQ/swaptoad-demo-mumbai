<script lang="ts">
  import { LANG, setLang } from '../lib/i18n.svelte'
</script>

<!-- shows the other language: one tap switches the whole app and the address (/zh/), Me has the same switch -->
<button
  class="lang"
  onclick={() => setLang(LANG.code === 'zh' ? 'en' : 'zh')}
  aria-label={LANG.code === 'zh' ? 'Switch to English' : '切换到中文'}
  lang={LANG.code === 'zh' ? 'en' : 'zh-CN'}
>
  {LANG.code === 'zh' ? 'EN' : '中文'}
</button>

<style>
  /* the top bar's rounded box */
  .lang {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    /* EN and 中文 differ in width, nothing around it should jump on a switch */
    min-width: 3.6rem;
    height: 38px;
    padding: 0 0.75rem;
    color: var(--ink);
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 12px;
    box-shadow: 2px 2px 0 var(--ink);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 0.85rem;
  }
  .lang:active {
    transform: translate(2px, 2px);
    box-shadow: none;
  }
</style>
