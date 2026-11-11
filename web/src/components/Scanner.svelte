<script lang="ts">
  import { onDestroy } from 'svelte'
  import jsQR from 'jsqr'
  import Icon from './Icon.svelte'
  import type { Snippet } from 'svelte'

  let {
    onresult,
    hint = '',
    placeholder = 'paste the link',
    manualLabel = 'or type the code',
    demo,
  }: {
    onresult: (text: string) => void
    hint?: string
    placeholder?: string
    manualLabel?: string
    demo?: Snippet
  } = $props()

  let video: HTMLVideoElement
  let stream: MediaStream | null = null
  let raf = 0
  let live = $state(false)
  let denied = $state(false)
  let typed = $state('')
  const canvas = document.createElement('canvas')

  async function start() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      video.srcObject = stream
      await video.play()
      live = true
      tick()
    } catch {
      denied = true
    }
  }

  function tick() {
    raf = requestAnimationFrame(tick)
    if (video.readyState !== 4) return
    const w = 320
    const h = Math.round((video.videoHeight / video.videoWidth) * w) || 320
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    ctx.drawImage(video, 0, 0, w, h)
    const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h)
    if (found?.data) {
      stop()
      onresult(found.data)
    }
  }

  function stop() {
    cancelAnimationFrame(raf)
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    live = false
  }

  $effect(() => {
    start()
    return stop
  })
  onDestroy(stop)
</script>

<div class="cam">
  <!-- svelte-ignore a11y_media_has_caption -->
  <video bind:this={video} playsinline muted class:on={live}></video>
  {#if !live}
    <div class="off">
      <Icon n={denied ? 'eyeoff' : 'camera'} size={30} />
      <p>{denied ? 'No camera here. Type the code instead.' : 'Starting camera…'}</p>
    </div>
  {/if}
  <div class="reticle"><i></i><i></i><i></i><i></i></div>
</div>

{#if hint}<p class="hint">{hint}</p>{/if}

<div class="manual">
  <p class="label">{manualLabel}</p>
  <form
    onsubmit={(e) => {
      e.preventDefault()
      if (typed.trim()) onresult(typed.trim())
    }}
  >
    <input class="field mono" bind:value={typed} {placeholder} autocapitalize="off" spellcheck="false" autocomplete="off" />
    <button class="btn btn-go" type="submit" disabled={!typed.trim()}>Go</button>
  </form>
</div>

{#if demo}<div class="demo">{@render demo()}</div>{/if}

<style>
  .cam {
    position: relative;
    aspect-ratio: 1 / 1;
    border: 3px solid var(--ink);
    border-radius: 24px;
    overflow: hidden;
    background: #1a1712;
    box-shadow: 4px 4px 0 var(--ink);
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: opacity 300ms ease;
  }
  video.on {
    opacity: 1;
  }
  .off {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.6rem;
    color: #fff8ec;
    text-align: center;
    padding: 1.5rem;
  }
  .off p {
    margin: 0;
    font-size: 0.85rem;
    max-width: 15rem;
  }
  .reticle {
    position: absolute;
    inset: 16%;
    pointer-events: none;
  }
  .reticle i {
    position: absolute;
    width: 30px;
    height: 30px;
    border: 4px solid var(--color-sun);
    border-radius: 4px;
  }
  .reticle i:nth-child(1) {
    top: 0;
    left: 0;
    border-right: 0;
    border-bottom: 0;
    border-top-left-radius: 12px;
  }
  .reticle i:nth-child(2) {
    top: 0;
    right: 0;
    border-left: 0;
    border-bottom: 0;
    border-top-right-radius: 12px;
  }
  .reticle i:nth-child(3) {
    bottom: 0;
    left: 0;
    border-right: 0;
    border-top: 0;
    border-bottom-left-radius: 12px;
  }
  .reticle i:nth-child(4) {
    bottom: 0;
    right: 0;
    border-left: 0;
    border-top: 0;
    border-bottom-right-radius: 12px;
  }
  .hint {
    margin: 0.9rem 0 0;
    text-align: center;
    font-size: 0.85rem;
    color: var(--color-ink-2);
  }
  .manual {
    margin-top: 1.1rem;
  }
  .manual form {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.4rem;
  }
  .manual input {
    flex: 1;
    min-width: 0;
  }
  .demo {
    margin-top: 1.2rem;
  }
</style>
