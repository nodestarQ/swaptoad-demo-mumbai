<script lang="ts">
  import Screen from '../components/Screen.svelte'
  import FlyCoin from '../components/FlyCoin.svelte'
  import PackRip, { type Stage } from '../components/PackRip.svelte'
  import { CATALOGUE, RARITY, SUPPLY, VARIANT, type Rarity, type Variant } from '../lib/pool'
  import { short } from '../lib/util'
  import { toast } from '../lib/store.svelte'

  const GIGATOAD_ULTRA = CATALOGUE.find((c) => c.id === 31 && c.variant === 'ultra')!.tokenId

  // dev only (`pnpm dev`, #/packlab): the pack screen with a pretend wallet. No chain, no Flies, as often as you like

  type Step = Exclude<Stage, 'idle' | 'reveal'>
  // roughly what a pull takes for real: the proof and the block are the slow parts. Unmeasured on phones
  const REAL: Record<Step, number> = { join: 13, flies: 18, shop: 1.5, prove: 18, confirm: 12 }

  // for recording clips: #/packlab?token=1055&speed=5&clean pulls that card, at that speed, without the lab around it.
  // #/packlab?record is the real pack screen for filming a phone: GigaToad Ultra Foil every time, real timing,
  // a purse that goes down and the refund coming back, no dev switches anywhere
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '')
  const record = q.has('record')
  const clean = record || q.has('clean')
  const fixed = Number(q.get('token')) || (record ? GIGATOAD_ULTRA : null)
  /** the pretend purse while recording, wei-free: whole flies */
  let purse = $state(Number(q.get('flies')) || 90)
  let note = $state('')
  let refunded = $state(false)
  // recording: the face up card as big as the screen allows, nothing under it. R or Escape starts the next take
  // measured on the phone frame, not the window: on a desktop the app sits in a phone sized box
  let bigW = $state(220)
  function fit() {
    // inside its border, which the desktop frame has
    const el = document.querySelector('.phone') ?? document.body
    bigW = Math.floor(Math.min(el.clientWidth - 48, ((el.clientHeight - 150) * 63) / 88, 420))
  }
  $effect(() => {
    if (!record) return
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  })
  function key(e: KeyboardEvent) {
    if (record && (e.key === 'r' || e.key === 'Escape')) reset()
  }
  // &nocursor: no mouse pointer in a screen recording, whatever the recorder does
  $effect(() => {
    if (!q.has('nocursor')) return
    const st = document.createElement('style')
    st.textContent = '*, *::before, *::after { cursor: none !important; }'
    document.head.appendChild(st)
    return () => st.remove()
  })

  let rarity = $state<Rarity | 'odds'>('odds')
  let variant = $state<Variant | 'any'>('any')
  // recording: the whole wait under 5 s (shop, proof, block take ~32 s for real)
  let speed = $state(Number(q.get('speed')) || (record ? 7 : 1))
  let withJoin = $state(false)
  let withFlies = $state(false)
  let failAt = $state<Step | 'none'>('none')
  let holdAt = $state<Step | 'none'>('none')

  let stage = $state<Stage>('idle')
  let tokenId = $state<number | null>(null)
  let release: (() => void) | null = $state(null)
  let run = 0

  function pick(): number {
    if (fixed) return fixed
    // the gacha pulls uniformly from the pool, so a random token id has the real odds
    if (rarity === 'odds' && variant === 'any') return 1 + Math.floor(Math.random() * SUPPLY)
    const fit = CATALOGUE.filter((c) => (rarity === 'odds' || c.rarity === rarity) && (variant === 'any' || c.variant === variant))
    return fit.length ? fit[Math.floor(Math.random() * fit.length)].tokenId : 1
  }

  async function step(s: Step, me: number) {
    if (me !== run) throw new Error('stopped')
    stage = s
    if (failAt === s) {
      await wait(Math.min(REAL[s], 3) * 1000)
      throw new Error(`pretend failure while "${s}"`)
    }
    if (holdAt === s) await new Promise<void>((r) => (release = r))
    else await wait((REAL[s] * 1000) / speed)
    release = null
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  async function open() {
    if (stage !== 'idle' || (clean && purse < 30)) return
    const me = ++run
    tokenId = pick()
    try {
      if (withJoin) await step('join', me)
      if (withFlies) await step('flies', me)
      await step('shop', me)
      await step('prove', me)
      await step('confirm', me)
      if (me === run) {
        stage = 'reveal'
        if (clean) {
          // what the real pull does: 30 paid, 15 back, a fresh private note
          purse -= 30
          note = `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`
          refunded = false
          setTimeout(() => {
            purse += 15
            refunded = true
          }, 2500)
        }
      }
    } catch (e) {
      if (me !== run) return
      stage = 'idle'
      toast(e instanceof Error ? e.message : String(e), true)
    }
  }

  function reset() {
    run++
    release?.()
    release = null
    stage = 'idle'
  }
</script>

<svelte:window onkeydown={key} />

<Screen showBack={stage === 'idle' && !clean} backTo="/gallery" flush={record}>
  <div class="lab" class:clean class:rec={record}>
    <details class="panel ctl" open hidden={clean}>
      <summary>pack lab · pretend wallet</summary>
      <div class="grid">
        <label>
          card
          <select bind:value={rarity}>
            <option value="odds">real odds</option>
            {#each Object.keys(RARITY) as r}<option value={r}>{RARITY[r as Rarity].label}</option>{/each}
          </select>
        </label>
        <label>
          variant
          <select bind:value={variant}>
            <option value="any">any</option>
            {#each Object.keys(VARIANT) as v}<option value={v}>{VARIANT[v as Variant].label}</option>{/each}
          </select>
        </label>
        <label>
          speed
          <select bind:value={speed}>
            <option value={1}>real (~32 s)</option>
            <option value={3}>3×</option>
            <option value={10}>10×</option>
          </select>
        </label>
        <label>
          fail at
          <select bind:value={failAt}>
            <option value="none">never</option>
            <option value="shop">shop</option>
            <option value="prove">prove</option>
            <option value="confirm">confirm</option>
          </select>
        </label>
        <label>
          hold at
          <select bind:value={holdAt}>
            <option value="none">nothing</option>
            <option value="join">join</option>
            <option value="flies">flies</option>
            <option value="shop">shop</option>
            <option value="prove">prove</option>
            <option value="confirm">confirm</option>
          </select>
        </label>
        <div class="checks">
          <label class="ck"><input type="checkbox" bind:checked={withJoin} /> invite join first</label>
          <label class="ck"><input type="checkbox" bind:checked={withFlies} /> flies merge first</label>
        </div>
      </div>
      <div class="row">
        {#if release}<button class="btn btn-sm btn-go" onclick={() => release?.()}>next step</button>{/if}
        <button class="btn btn-sm" onclick={reset}>reset</button>
        <span class="mono now">{stage}{tokenId ? ` · #${tokenId}` : ''}</span>
      </div>
    </details>

    <PackRip
      {stage}
      {tokenId}
      invite={withJoin}
      onopen={open}
      cardW={bigW}
      canOpen={!clean || purse >= 30}
      cta={!clean ? 'swipe across the pack to rip it open (pretend, nothing is spent)' : purse >= 30 ? 'swipe across the pack to rip it open for 30 flies' : 'not enough flies right now'}
    >
      {#snippet top()}
        {#if clean}
          <p class="purse"><FlyCoin size={26} /><span><b>{purse}</b> flies · a pack costs <b>30</b></span></p>
        {:else}
          <p class="purse"><FlyCoin size={26} /><span><b>∞</b> pretend flies</span></p>
        {/if}
      {/snippet}
      {#snippet after()}
        {#if record}
          <!-- nothing: the card alone -->
        {:else if clean}
          <!-- Claim.svelte's, with the pretend purse -->
          <div class="gain">
            <span class="coinpop"><FlyCoin size={34} /></span>
            <div>
              <b>+15 flies</b>
              <small>30 flies paid, 15 come back {refunded ? '· arrived' : 'in a few seconds'}</small>
            </div>
          </div>
          <p class="proof mono">note {short(note, 10, 6)}</p>
          <p class="only">It went straight into the pool as a private note. Only this phone can spend it.</p>
          <div class="acts">
            {#if Math.floor(purse / 30) > 0}
              <button class="btn btn-lg btn-go" onclick={reset}>Open another ({Math.floor(purse / 30)})</button>
              <button class="btn" onclick={reset}>To my cards</button>
            {:else}
              <button class="btn btn-lg btn-go" onclick={reset}>To my cards</button>
            {/if}
          </div>
        {:else}
          <div class="acts">
            <button class="btn btn-lg btn-go" onclick={reset}>Open another</button>
          </div>
        {/if}
      {/snippet}
    </PackRip>
  </div>
</Screen>

<style>
  .lab {
    display: grid;
    gap: 0.5rem;
    min-height: 100%;
    grid-template-rows: auto 1fr;
  }
  /* recording: only the pack, in the middle of the screen */
  .lab.clean {
    grid-template-rows: 1fr;
  }
  /* recording: the whole screen height, and the card in the middle of it. Screen's body gets to be a grid, so
     the lab fills it; the pack screen's own room at the bottom would push everything up */
  :global(.body:has(> .lab.rec)) {
    display: grid;
  }
  .lab.rec {
    min-height: 0;
  }
  /* the card itself in the middle, the rarity line hangs under it: half that line's height down */
  .lab.rec :global(.reveal) {
    translate: 0 1.6rem;
  }
  .lab.rec :global(.stage) {
    min-height: 0;
    height: 100%;
    padding: 0;
  }
  .ctl {
    padding: 0.5rem 0.75rem;
    font-size: 0.8rem;
  }
  summary {
    cursor: pointer;
    font-family: var(--font-display);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
    gap: 0.4rem 0.6rem;
    margin-top: 0.5rem;
  }
  label {
    display: grid;
    gap: 0.1rem;
    color: var(--color-ink-2);
  }
  select {
    padding: 0.2rem;
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    background: #fff;
  }
  .checks {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1rem;
  }
  .ck {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .now {
    margin-left: auto;
    color: var(--color-ink-3);
  }
  .purse {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0.35rem 0.8rem 0.35rem 0.4rem;
    font-size: 0.85rem;
    background: #fff;
    border: 2px solid var(--ink);
    border-radius: 999px;
  }
  .acts {
    margin-top: 1.3rem;
  }
  .clean .acts {
    display: grid;
    gap: 0.6rem;
    justify-items: center;
  }
  /* the rest is Claim.svelte's */
  .gain {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin: 0.3rem 0 0.6rem;
    padding: 0.5rem 0.9rem 0.5rem 0.5rem;
    text-align: left;
    background: #fff8d6;
    border: 2.5px solid var(--ink);
    border-radius: 18px;
    box-shadow: 3px 3px 0 var(--ink);
  }
  .gain div {
    display: grid;
  }
  .gain b {
    font-family: var(--font-display);
    font-size: 1.15rem;
  }
  .gain small {
    font-size: 0.72rem;
    color: var(--color-ink-2);
  }
  .coinpop {
    display: inline-grid;
    animation: spin 900ms 500ms ease-out both;
  }
  @keyframes spin {
    from {
      transform: rotateY(0deg) scale(0.4);
    }
    to {
      transform: rotateY(720deg) scale(1);
    }
  }
  .proof {
    margin: 0.1rem 0 0;
    font-size: 0.75rem;
    color: var(--color-ink-3);
  }
  .only {
    margin: 0.5rem 0 0;
    font-size: 0.86rem;
    color: var(--color-ink-2);
  }
</style>
