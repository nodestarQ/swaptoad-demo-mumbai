<script lang="ts">
  import Screen from '../../components/Screen.svelte'
  import Icon from '../../components/Icon.svelte'
  import { go } from '../../lib/router.svelte'
  import { S, forgetWallet, refresh, run, wallet } from '../../lib/store.svelte'

  const st = $derived(S.stats)
  const cutoff = $derived(st?.cutoff ? new Date(st.cutoff * 1000) : null)

  function toLocalInput(d: Date) {
    const off = d.getTimezoneOffset() * 60_000
    return new Date(d.getTime() - off).toISOString().slice(0, 16)
  }
  let when = $state(toLocalInput(new Date(Date.now() + 3 * 3600_000)))

  async function setCutoff(ts: number) {
    await run('Setting the cutoff', 'sponsored transaction', () => wallet().setCutoff(ts))
    await refresh()
  }
</script>

<Screen tabs title="Event" sub="The one switch that matters.">
  <div class="panel sw">
    <div>
      <b>Event is {st?.withdrawOpen ? 'over' : 'running'}</b>
      <small>
        {st?.withdrawOpen
          ? 'Codes stopped working. Users can move their cards to a fresh wallet.'
          : `Codes work, withdrawals are closed.${cutoff ? ` Ends ${cutoff.toLocaleString()}.` : ''}`}
      </small>
    </div>
  </div>

  <p class="label sec">cutoff</p>
  <div class="panel cut">
    <input class="field" type="datetime-local" bind:value={when} />
    <button class="btn btn-go w" onclick={() => setCutoff(Math.floor(new Date(when).getTime() / 1000))}>
      <Icon n="clock" size={18} /> Set cutoff
    </button>
    <button class="btn btn-hot w" onclick={() => setCutoff(st?.chainNow ?? Math.floor(Date.now() / 1000))}>
      End the event now
    </button>
    <p class="disc">
      One timestamp does both: sign-ups and new codes stop, withdrawals open. Setting it later again reopens sign-ups.
    </p>
  </div>

  <p class="label sec">this device</p>
  <div class="acts">
    <button class="btn w" onclick={() => { forgetWallet(); go('/gate', { replace: true }) }}>
      <Icon n="user" size={18} /> Leave staff mode
    </button>
  </div>
</Screen>

<style>
  .cut {
    display: grid;
    gap: 0.6rem;
    padding: 0.9rem;
  }
  .sw {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.9rem 0.95rem;
    margin-bottom: 0.7rem;
  }
  .sw div {
    flex: 1;
    display: grid;
  }
  b {
    font-family: var(--font-display);
    font-size: 1rem;
  }
  small {
    font-size: 0.77rem;
    color: var(--color-ink-2);
    line-height: 1.35;
  }
  .sec {
    margin: 1.5rem 0 0.55rem;
  }
  .acts {
    display: grid;
    gap: 0.5rem;
  }
  .w {
    width: 100%;
  }
  .disc {
    margin-top: 2rem;
    font-size: 0.74rem;
    line-height: 1.5;
    color: var(--color-ink-3);
    text-align: center;
  }
</style>
