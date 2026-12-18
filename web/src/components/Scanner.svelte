<script lang="ts">
  import { onDestroy } from 'svelte'
  import jsQR from 'jsqr'
  import Icon from './Icon.svelte'
  import { cameraHelp } from '../lib/camerahelp'
  import { t } from '../lib/i18n.svelte'
  import type { Snippet } from 'svelte'

  let {
    onresult,
    hint = '',
    placeholder = t('paste the link'),
    manualLabel = t('or type the code'),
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
  let gone = false
  // each start gets a number: only the newest one reports a failure
  let attempt = 0
  let live = $state(false)
  /** why there's no picture: blocked by the user or the browser, no camera at all, or the prompt is still open */
  let why = $state<'blocked' | 'none' | 'slow' | null>(null)
  let typed = $state('')
  let field: HTMLInputElement | undefined = $state()
  const canvas = document.createElement('canvas')

  async function start() {
    const mine = ++attempt
    why = null
    if (!navigator.mediaDevices?.getUserMedia) {
      why = 'none'
      return
    }
    // Chrome remembers a "no": asking again shows nothing and the promise may never settle
    try {
      const p = await navigator.permissions?.query({ name: 'camera' as PermissionName })
      if (p?.state === 'denied') {
        why = 'blocked'
        // allowed in the site settings while this screen is open: start right away
        p.onchange = () => p.state !== 'denied' && !gone && start()
        return
      }
    } catch {
      /* Firefox and older Safari don't know "camera" here, just ask */
    }
    // a prompt that was swiped away can leave the promise hanging: say so instead of a black square
    const slow = setTimeout(() => !live && !why && (why = 'slow'), 8000)
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      // a late answer to an older prompt is fine, as long as nothing is running yet
      if (gone || live) {
        s.getTracks().forEach((t) => t.stop())
        return
      }
      await use(s)
    } catch (e) {
      if (mine !== attempt) return
      stop()
      const name = (e as DOMException)?.name
      why = name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : 'none'
    } finally {
      clearTimeout(slow)
    }
  }

  async function use(s: MediaStream) {
    stream = s
    video.srcObject = s
    await video.play()
    why = null
    live = true
    tick()
  }

  /**
   * After a "block", a page can't bring the prompt back with getUserMedia. Chrome 151+ has <usermedia>: a tap on it
   * runs Chrome's own way back to "allow", no digging in the site settings
   * (https://developer.chrome.com/blog/usermedia-html-element). Elsewhere the steps in MSG.blocked stay
   */
  const canRecover = 'HTMLUserMediaElement' in window
  let recover: HTMLDivElement | undefined = $state()
  $effect(() => {
    if (why !== 'blocked' || !canRecover || !recover) return
    const el = document.createElement('usermedia') as HTMLElement & {
      stream?: MediaStream | null
      setConstraints?: (c: MediaStreamConstraints) => void
    }
    try {
      // video only, audio: false throws. Chrome 156 still labels its button "microphone and camera"
      el.setConstraints?.({ video: { facingMode: { ideal: 'environment' } } })
    } catch {
      /* the defaults ask for the camera too */
    }
    const b = document.createElement('button')
    b.className = 'btn btn-sm btn-sun'
    b.textContent = t('Allow camera')
    el.append(b)
    el.addEventListener('stream', () => {
      if (!el.stream || gone) return
      // the permission change may have started the camera already, see start()
      if (live) return el.stream.getTracks().forEach((t) => t.stop())
      // in case a version asks for audio anyway: we only keep the picture
      el.stream.getAudioTracks().forEach((t) => t.stop())
      use(el.stream).catch(() => (why = 'none'))
    })
    recover.append(el)
    return () => el.remove()
  })

  // functions of the language: a switch on the Me tab shows up here without a reload
  const help = $derived(cameraHelp())
  const MSG = $derived({
    blocked: canRecover ? t('The camera is blocked. Tap below to allow it again, or paste the code.') : help.steps,
    none: t('No camera here. Paste or type the code below.'),
    slow: t('Waiting for camera access. Allow it in the browser prompt, or paste the code below.'),
  })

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
    if (video) video.srcObject = null
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    live = false
  }

  $effect(() => {
    gone = false
    start()
    return () => ((gone = true), stop())
  })
  onDestroy(() => ((gone = true), stop()))
</script>

<div class="cam">
  <!-- svelte-ignore a11y_media_has_caption -->
  <video bind:this={video} playsinline muted class:on={live}></video>
  {#if !live}
    <div class="off" role="status">
      <Icon n={why === 'blocked' || why === 'none' ? 'eyeoff' : 'camera'} size={30} />
      <p>{why ? MSG[why] : t('Starting camera…')}</p>
      {#if why}
        <div class="row">
          {#if why === 'blocked' && canRecover}
            <div class="recover" bind:this={recover}></div>
          {:else if why !== 'none'}
            {#if why === 'blocked' && help.reload}
              <button class="btn btn-sm btn-sun" onclick={() => location.reload()}>{t('Reload')}</button>
            {:else}
              <button class="btn btn-sm btn-sun" onclick={start}>{t('Try again')}</button>
            {/if}
          {/if}
          <button class="btn btn-sm" onclick={() => field?.focus()}>{t('Paste instead')}</button>
        </div>
      {/if}
    </div>
  {/if}
  {#if !why}<div class="reticle"><i></i><i></i><i></i><i></i></div>{/if}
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
    <input class="field mono" bind:this={field} bind:value={typed} {placeholder} autocapitalize="off" spellcheck="false" autocomplete="off" />
    <button class="btn btn-go" type="submit" disabled={!typed.trim()}>{t('Go')}</button>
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
    line-height: 1.35;
    max-width: 17rem;
  }
  .off .row {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }
  .off .btn {
    color: var(--color-ink);
    white-space: nowrap;
  }
  /* Chrome draws this button itself, these are the parts a page may style (3:1 contrast, opacity 1) */
  .recover :global(usermedia) {
    padding: 0.45rem 0.9rem;
    font-size: 0.9rem;
    font-weight: 800;
    color: var(--color-ink);
    background: var(--color-sun);
    border: 2.5px solid var(--ink);
    border-radius: 999px;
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
