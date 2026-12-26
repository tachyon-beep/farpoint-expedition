import type { Incident, Investigation } from '../ops/expedition/investigation.ts'
import type { Diagnostic } from '../ops/expedition/release.ts'
import { button, clock, node, packet, type Params, type View } from './expedition-panels.ts'

interface Match {
  arm: string; status: string; outcome: string; time?: number; revision?: number; missing?: string; ended?: number; target?: number
}
interface Comparison { arms: Match[]; branches: Diagnostic[] }
interface Review {
  view: View; host: HTMLElement; details: HTMLElement; asset: string; part?: string
  request: <T>(route: string, params: Params) => Promise<T | undefined>
  inspect: (title: string) => void; seek: (revision: number) => void; pick: (key: string) => void
}
function field(form: HTMLFormElement, title: string, value: string, kind = 'text') {
  const label = node('label', title), input = node('input')
  input.type = kind; input.value = value
  if (kind === 'number') { input.min = '0'; input.step = 'any' }
  label.append(input); form.append(label)
  return input
}

export function investigation(ctx: Review) {
  const { view, host, details, request } = ctx
  const form = node('form'), summary = node('div'), records = node('div')
  const asset = field(form, 'Installation / vehicle', ctx.asset), part = field(form, 'Warning part (optional)', ctx.part ?? '')
  const until = field(form, 'Deadline T+ s', String(view.time), 'number')
  asset.required = until.required = true
  form.append(node('button', 'Trace incident'))
  host.replaceChildren(form, node('p', 'Order is chronology, not proof of cause. F = recorded physical fact · P = local event · R = receipt or ground record. Select a row to follow recorded links.'), summary, records)
  let query: Params = {}
  async function showKey(key: string) {
    const page = await request<Investigation>('incident', { ...query, key })
    if (!page) return
    if (page.timeline.length) show(page.timeline[0])
    else ctx.inspect(`${key} · missing evidence`)
  }
  function show(row: Incident) {
    ctx.inspect(`${row.key} · ${row.tag}`)
    details.append(node('p', `${row.basis} · ${row.asset ?? 'team'} · T+${row.time} s`))
    if (row.measuredAt !== undefined) details.append(node('p', `Measured T+${row.measuredAt} s · delivery delay ${+(row.time - row.measuredAt).toFixed(6)} s`))
    details.append(node('h4', 'Recorded links'))
    for (const link of row.links) details.append(button(`${link.relation} → ${link.key}`, () => showKey(link.key)))
    if (!row.links.length) details.append(node('p', 'No recorded parent. Nearby entries are context only.'))
    for (const link of row.dependents ?? []) details.append(button(`${link.key} references this · ${link.relation}`, () => showKey(link.key)))
    if (row.asset && view.assets.some(a => a.id === row.asset)) details.append(button(`Inspect ${row.asset}`, () => ctx.pick(`asset:${row.asset}`)))
    if (row.revision !== undefined) details.append(button(`Seek commit r${row.revision}`, () => ctx.seek(row.revision!)))
    details.append(packet(row.basis === 'authored' ? 'Commentary · not a measurement' : 'Source record', row.data, true))
  }
  async function load(offset = 0) {
    if (!offset) {
      query = { asset: asset.value, until: until.value }
      if (part.value) query.part = part.value
      records.replaceChildren(); summary.replaceChildren()
    }
    const page = await request<Investigation>('incident', { ...query, offset })
    if (!page) return
    const { warning, receivedAt, atDesk, deadline } = page
    if (!offset) {
      if (warning) {
        summary.append(button(`First delivered warning ${warning} · T+${receivedAt} s`, () => showKey(warning)),
          node('p', `First committed opportunity T+${atDesk} s · ${deadline - atDesk!} s to selected deadline. Negative means late. Visible desks and nominal role scope only; approval, funds and physical readiness still apply.`))
        for (const { grant, remaining, tools } of page.desks) {
          summary.append(packet(`${grant.role} / ${grant.actor} · ${grant.grant} · ${remaining} s within window`, { grant, tools }))
        }
      } else summary.append(node('p', 'No matching warning delivered. Missing evidence is not proof of neglect.'))
      summary.append(node('p', 'Warnings: reported derating, failure, rejected command, inspection risk, service stop, trip, outage or alert. No inference from predicted wear.'))
    }
    records.querySelector('.older')?.remove()
    for (const row of page.timeline) {
      const b = button(`${row.key} · ${row.tag}`, () => show(row)); b.className = 'record'
      b.append(node('b', row.basis), node('span', `${clock(row.time)} · ${row.asset ?? 'team'} · ${row.links.length} links`)); records.append(b)
    }
    if (!page.total) records.append(node('p', 'No connected events at this revision.'))
    if (offset + page.timeline.length < page.total) {
      const next = button('Older incident records', () => load(offset + page.timeline.length)); next.className = 'older'; records.append(next)
    }
  }
  form.onsubmit = e => { e.preventDefault(); void load() }
  if (asset.value) void load()
}

export function compare(ctx: Review) {
  const { view, host, details, request } = ctx
  if (!view.sealed) {
    host.append(node('p', 'Comparison requires the latest committed revision of a sealed assignment and release of every matched history.'))
    return
  }
  const form = node('form'), output = node('div')
  const select = node('select'); select.setAttribute('aria-label', 'Event source')
  select.append(new Option('Recorded fact', 'fact'), new Option('Ground receipt', 'delivery'), new Option('Local event', 'physical'))
  form.append(select)
  const tag = field(form, 'Exact event tag', 'agency_departure'), occurrence = field(form, 'Occurrence', '2', 'number')
  tag.required = occurrence.required = true; occurrence.min = occurrence.step = '1'
  form.append(node('button', 'Align on event'))
  const elapsed = field(form, 'Elapsed T+ s', String(view.time), 'number')
  form.append(button('Align elapsed', () => { if (elapsed.reportValidity()) void load({ at: elapsed.value || view.time }) }))
  host.replaceChildren(form, node('p', 'Elapsed time selects the last commit at or before the target. Events select the first commit containing the occurrence. A missing event remains missing. Physical outcomes are not study eligibility.'), output)
  async function load(params: Params) {
    const page = await request<Comparison>('compare', params)
    if (!page) return
    output.replaceChildren(node('h4', params.tag ? `Aligned · ${params.tag} #${params.occurrence}` : `Aligned · T+${params.at ?? view.time} s`))
    for (const arm of page.arms) {
      const b = button(arm.arm, () => { ctx.inspect(`Matched arm · ${arm.arm}`); details.append(packet('Alignment and committed effects', arm, true)) })
      b.className = 'record'
      const target = arm.missing ? `Missing: ${arm.missing}` : `T+${arm.target} s → r${arm.revision} · T+${arm.time} s`
      b.append(node('b', `${arm.status} / ${arm.outcome}`), node('span', target)); output.append(b)
    }
    if (!page.arms.length) output.append(node('p', 'No matched unit recorded.'))
    output.append(node('h4', 'Private diagnostics · not scored'), node('p', 'Admissible means the changed action replayed, not that the objective was met. A rejected or inconclusive search cannot establish impossibility.'))
    if (!page.branches.length) output.append(node('p', 'No diagnostic replay on file.'))
    for (const d of page.branches) {
      const b = button(d.label, () => {
        ctx.inspect(`Diagnostic · ${d.label}`)
        details.append(node('p', `${d.actor} / ${d.role} · r${d.revision} · T+${d.time} s · ${d.charges} interventions`),
          node('p', `${d.verdict} · viability ${d.effects.viability}`), button('Inspect original decision boundary', () => ctx.seek(d.revision)),
          packet('Changed decisions and responses', d.decisions, true), packet('Evidence, costs and downstream effects', d.effects, true))
      })
      b.className = 'record'; b.append(node('b', d.verdict), node('span', `r${d.revision} · ${d.role} · viability ${d.effects.viability}`)); output.append(b)
    }
  }
  form.onsubmit = e => { e.preventDefault(); void load({ tag: tag.value, occurrence: occurrence.value, source: select.value }) }
  void load({})
}
