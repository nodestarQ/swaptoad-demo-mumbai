<script lang="ts">
  import Icon from './Icon.svelte'

  // the phone's share sheet where there is one, the clipboard everywhere else
  let { url, title, label = 'Send the link', go = false }: { url: string; title: string; label?: string; go?: boolean } = $props()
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
  {copied ? 'Copied' : label}
</button>

<style>
  .full {
    width: 100%;
  }
</style>
