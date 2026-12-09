<script lang="ts">
  import { onMount } from 'svelte'
  import { SURVEY, answerText, type Question } from '@swaptoad/sdk'
  import Screen from '../../components/Screen.svelte'
  import { S, adminSurvey, type SurveyResponse } from '../../lib/store.svelte'

  // staff view of the side quest: everything comes from the SurveyCompleted events, nothing is stored elsewhere
  let rows = $state<SurveyResponse[]>([])
  let loaded = $state(false)

  async function load() {
    rows = await adminSurvey()
    loaded = true
  }
  onMount(() => {
    load()
    const t = setInterval(load, 10_000)
    return () => clearInterval(t)
  })

  const members = $derived(S.stats?.memberCount ?? 0)
  // the current survey's answers; older versions only show up in the exports
  const current = $derived(rows.filter((r) => r.survey.version === SURVEY.version))

  /** per option: how many picked it, and the share of everyone who answered */
  function tally(qi: number, q: Question) {
    if (q.kind === 'text') return []
    return q.options.map((o, n) => {
      const count = current.filter((r) => {
        const a = r.answers[qi]
        return Array.isArray(a) ? a.includes(n) : a === n
      }).length
      return { ...o, count, pct: current.length ? Math.round((count / current.length) * 100) : 0 }
    })
  }
  const mean = (qi: number) => {
    const xs = current.map((r) => r.answers[qi]).filter((a): a is number => typeof a === 'number')
    return xs.length ? (xs.reduce((n, x) => n + x + 1, 0) / xs.length).toFixed(1) : '–'
  }
  const texts = (qi: number) => current.map((r) => r.answers[qi]).filter((a): a is string => typeof a === 'string' && !!a)

  function download(name: string, body: string, type: string) {
    const url = URL.createObjectURL(new Blob([body], { type }))
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    a.click()
    URL.revokeObjectURL(url)
  }

  const cell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')

  /** one row per answer, one column per question, words instead of codes. Opens in Excel and Sheets */
  function exportCsv() {
    const head = ['member', 'block', 'tx', 'survey_version', ...SURVEY.questions.map((q) => q.id)]
    const lines = rows.map((r) => [
      r.member,
      r.block.toString(),
      r.tx,
      String(r.survey.version),
      ...r.survey.questions.map((q, i) => answerText(q, r.answers[i])),
    ])
    // a BOM so Excel reads the emoji and umlauts as utf8
    download(`swaptoad-survey-${stamp()}.csv`, '﻿' + [head, ...lines].map((l) => l.map(cell).join(',')).join('\n'), 'text/csv')
  }

  function exportJson() {
    const data = rows.map((r) => ({
      member: r.member,
      block: Number(r.block),
      tx: r.tx,
      version: r.survey.version,
      answers: Object.fromEntries(r.survey.questions.map((q, i) => [q.id, { raw: r.answers[i], text: answerText(q, r.answers[i]) }])),
    }))
    download(`swaptoad-survey-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json')
  }
</script>

<Screen tabs showBack backTo="/admin" title="Survey" sub="Straight from the chain, everyone's answers are public.">
  <div class="tiles">
    <div class="t big"><b>{rows.length}</b><span>answered</span></div>
    <div class="t"><b>{members ? Math.round((rows.length / members) * 100) : 0}%</b><span>of {members} members</span></div>
  </div>

  <div class="exp">
    <button class="btn btn-go" disabled={!rows.length} onclick={exportCsv}>Export CSV (Excel)</button>
    <button class="btn" disabled={!rows.length} onclick={exportJson}>JSON</button>
  </div>

  {#if loaded && !rows.length}
    <p class="sm">Nobody answered yet.</p>
  {/if}

  {#each SURVEY.questions as q, qi (q.id)}
    <div class="panel q">
      <p class="label">{qi + 1}. {q.id}</p>
      <h3>{q.q}</h3>
      {#if q.kind === 'text'}
        {#each texts(qi) as t}<p class="said">“{t}”</p>{:else}<p class="sm">No wishes yet.</p>{/each}
      {:else}
        {#if q.kind === 'scale'}<p class="sm">average {mean(qi)} of 5 · from {q.low} to {q.high}</p>{/if}
        {#each tally(qi, q) as o}
          <div class="opt">
            <span class="em">{o.emoji}</span>
            <div class="bar">
              <i style="width:{o.pct}%"></i>
              <span>{o.label}</span>
            </div>
            <b class="mono">{o.count}</b>
          </div>
        {/each}
      {/if}
    </div>
  {/each}
</Screen>

<style>
  .tiles {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
    margin-bottom: 0.7rem;
  }
  .t {
    display: grid;
    padding: 0.7rem 0.8rem;
    background: #fff;
    border: 2.5px solid var(--ink);
    border-radius: 16px;
  }
  .t b {
    font-family: var(--font-display);
    font-size: 1.6rem;
  }
  .t span {
    font-size: 0.75rem;
    color: var(--color-ink-2);
  }
  .exp {
    display: flex;
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .exp .btn:first-child {
    flex: 1;
  }
  .q {
    margin-bottom: 0.8rem;
    padding: 0.8rem 0.9rem;
  }
  .q .label {
    margin: 0;
  }
  h3 {
    margin: 0.2rem 0 0.6rem;
    font-size: 1rem;
  }
  .opt {
    display: grid;
    grid-template-columns: 1.6rem 1fr 2rem;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.3rem;
  }
  .em {
    font-size: 1.1rem;
  }
  .bar {
    position: relative;
    height: 1.6rem;
    background: var(--color-paper-2);
    border: 1.5px solid var(--ink);
    border-radius: 8px;
    overflow: hidden;
  }
  .bar i {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--color-toad-lite);
  }
  .bar span {
    position: relative;
    padding: 0 0.45rem;
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.6rem;
    white-space: nowrap;
  }
  .opt b {
    text-align: right;
  }
  .said {
    margin: 0 0 0.4rem;
    font-size: 0.85rem;
    font-style: italic;
  }
  .sm {
    margin: 0 0 0.5rem;
    font-size: 0.8rem;
    color: var(--color-ink-2);
  }
</style>
