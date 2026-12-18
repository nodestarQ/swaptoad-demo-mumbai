<script lang="ts">
  import Icon from './Icon.svelte'
  import { t } from '../lib/i18n.svelte'

  // the phone's share sheet where there is one, the clipboard everywhere else
  // label: the caller's own words, already translated. Without one: Send the link
  let { url, title, label, go = false }: { url: string; title: string; label?: string; go?: boolean } = $props()
  let copied = $state(false)

  async function share() {
    try {
      if (navigator.share) return await navigator.share({ title, url })
      await navigator.clipboard.writeText(url)
      copied = true
      setTimeout(() => (copied = false), 1400)
    } catch {
      /* closed the share sheet */
    }
  }
</script>

<button class="btn full" class:btn-go={go} onclick={share} disabled={!url}>
  <Icon n={copied ? 'check' : 'share'} size={18} />
  {copied ? t('Copied') : (label ?? t('Send the link'))}
</button>

<style>
  .full {
    width: 100%;
  }
</style>
