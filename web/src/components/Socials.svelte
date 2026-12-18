<script lang="ts">
  import { t } from '../lib/i18n.svelte'
  // where to follow and learn more. One place, so the links never drift apart between screens
  let {
    title = '',
    xText = 'follow @warptoad_xyz',
    webText = 'warptoad.org',
  }: { title?: string; xText?: string; webText?: string } = $props()
</script>

<div class="socials">
  {#if title}<p class="label">{title}</p>{/if}
  <div class="row">
    <a class="btn btn-sm" href="https://x.com/warptoad_xyz" target="_blank" rel="noopener noreferrer">
      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"
        ><path
          fill="currentColor"
          d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
        /></svg
      >
      {xText === 'follow @warptoad_xyz' ? t(xText) : xText}
    </a>
    <a class="btn btn-sm" href="https://warptoad.org" target="_blank" rel="noopener noreferrer">
      <img src="{import.meta.env.BASE_URL}warptoad.webp" alt="" /> {webText}
    </a>
  </div>
</div>

<style>
  .socials {
    display: grid;
    justify-items: center;
    gap: 0.4rem;
  }
  .label {
    margin: 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }
  a {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    text-decoration: none;
    color: var(--ink);
  }
  .x {
    font-weight: 800;
  }
  img {
    width: 20px;
    height: 20px;
  }
</style>
