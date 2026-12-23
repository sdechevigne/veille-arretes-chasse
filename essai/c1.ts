// Rejoue le contrôle des preuves (C1) sur les lectures déjà faites, sans appeler Claude : mesure l'effet d'un changement de règle.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verifierPreuves } from '../src/preuve.ts'
import { TRAVAIL } from './commun.ts'

const natures: Record<string, number> = {}; let periodes = 0, enEchec = 0, props = 0, propsOk = 0
const exemples: string[] = []; const filtre = process.argv[2]
for (const passage of (process.env.ESSAI_PASSAGES ?? 'p1,p2,p3').split(',')) for (const f of readdirSync(join(TRAVAIL, 'passages', passage)).filter(f => !f.includes('rpc'))) {
  const j = JSON.parse(readFileSync(join(TRAVAIL, 'passages', passage, f), 'utf8')); const p = j.proposition; if (!p) continue
  const doc = JSON.parse(readFileSync(join(TRAVAIL, 'docs', f), 'utf8')).document
  const pages = JSON.parse(readFileSync(join(TRAVAIL, 'archive', doc.texte_r2_key), 'utf8')).pages
  const per = p.payload.periodes
  const v = verifierPreuves({ periodes: per, suppressions: [] } as any, pages, p.saison)
  props++; if (v.ok) propsOk++
  periodes += per.length
  const ko = new Set<number>()
  for (const e of v.echecs) {
    natures[e.nature] = (natures[e.nature] ?? 0) + 1
    const i = +(/^période (\d+)/.exec(e.detail)?.[1] ?? 0) - 1; ko.add(i)
    if (filtre && e.nature === filtre && per[i]) exemples.push(`${j.dep} ${per[i].espece_code} ${per[i].date_ouverture}→${per[i].date_fermeture} | ${e.detail.replace(/^période \d+ \(\w+\) : /, '').slice(0, 60)} | « ${per[i].preuve.citation.replace(/\s+/g, ' ').slice(0, 170)} » ${JSON.stringify(per[i].preuve.extraits.map((x: string) => x.replace(/\s+/g, ' ').slice(0, 70)))}`)
  }
  enEchec += ko.size
}
console.log(JSON.stringify({ propositions: props, propositionsVertes: propsOk, periodes, periodesEnEchec: enEchec, natures }))
if (filtre) { const n = +(process.argv[3] ?? 30); const pas = Math.max(1, Math.floor(exemples.length / n)); console.log(exemples.filter((_, i) => i % pas === 0).slice(0, n).join('\n')) }
