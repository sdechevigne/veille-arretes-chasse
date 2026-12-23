// Bilan de la veille : ce qui s'est passé en 7 jours, ce qui attend, et ce qui cloche. Comptes uniquement (le fichier est
// commité dans un dépôt public). Les alertes sont la raison d'être du bilan : une collecte muette doit se voir.
import type { UsageClaude } from './lecteur.ts'
import { estFichierDirect } from './amorcage.ts'

const JOUR_MS = 86400e3
/** Au-delà, une source active sans visite réussie est comptée muette (la collecte passe au moins une fois par semaine). */
export const JOURS_SOURCE_MUETTE = 14
/** Part de sources muettes au-delà de laquelle la collecte elle-même est jugée en panne (accès français perdu…). */
const PART_MUETTES_ALERTE = 0.1
/** Documents qui attendent une étape automatique depuis plus longtemps que cela : la lecture ne tourne plus. */
export const JOURS_RETARD_LECTURE = 7

export interface EntreeBilan {
  maintenant: Date
  /** Saison de la campagne en cours de publication (saisonDeCampagne). */
  saison: string
  /** Sources actives. */
  sources: { echecs_consecutifs: number; dernier_succes_at: string | null; url: string }[]
  /** Documents découverts depuis 7 jours. */
  documents: { statut_traitement: string; type_detecte: string | null }[]
  /** Propositions (non annulées) créées depuis 7 jours. */
  propositions: { decision: string; lecture: { usage?: Partial<UsageClaude> } | null }[]
  /** Stocks, toutes dates confondues. */
  stock: { aLire: number; enRetard: number; enAttente: number; enErreur: number; propositionsATrancher: number }
  /** Départements suivis (au moins une source active) et, pour la saison, ceux dont l'arrêté annuel est publié. */
  couverture: { departements: number; signes: number; projets: number }
}
export interface SyntheseBilan {
  genereLe: string; periodeJours: number; saison: string
  alertes: string[]
  sources: { actives: number; enPanne: number; muettes: number; fichiersDirects: number }
  documents7j: { total: number; parStatut: Record<string, number>; parType: Record<string, number> }
  propositions7j: { total: number; parDecision: Record<string, number> }
  tokens7j: UsageClaude
  stock: EntreeBilan['stock']
  couverture: EntreeBilan['couverture'] & { sansArrete: number }
}

const compter = <T>(lignes: T[], cle: (l: T) => string): Record<string, number> => {
  const r: Record<string, number> = {}
  for (const l of lignes) r[cle(l)] = (r[cle(l)] ?? 0) + 1
  return r
}
/** Mars à août : projets en consultation, signatures, premiers modificatifs. Une semaine sans document y est anormale. */
const enCampagne = (d: Date): boolean => d.getUTCMonth() >= 2 && d.getUTCMonth() <= 7

export function syntheseBilan(e: EntreeBilan): SyntheseBilan {
  const tokens7j: UsageClaude = { input: 0, output: 0, cache_creation: 0, cache_read: 0 }
  for (const p of e.propositions) for (const k of Object.keys(tokens7j) as (keyof UsageClaude)[]) tokens7j[k] += Number(p.lecture?.usage?.[k] ?? 0) || 0
  const limite = e.maintenant.getTime() - JOURS_SOURCE_MUETTE * JOUR_MS
  const sources = {
    actives: e.sources.length,
    enPanne: e.sources.filter(s => s.echecs_consecutifs >= 3).length,
    muettes: e.sources.filter(s => !s.dernier_succes_at || Date.parse(s.dernier_succes_at) < limite).length,
    fichiersDirects: e.sources.filter(s => estFichierDirect(s.url)).length,
  }
  const alertes: string[] = []
  if (sources.actives && sources.muettes / sources.actives > PART_MUETTES_ALERTE) alertes.push(`${sources.muettes} source(s) sur ${sources.actives} sans visite réussie depuis plus de ${JOURS_SOURCE_MUETTE} jours : la collecte ne passe plus (accès français ?)`)
  if (sources.fichiersDirects) alertes.push(`${sources.fichiersDirects} source(s) pointent vers un fichier PDF fixe et ne verront jamais l'arrêté suivant : y mettre la page qui publie les arrêtés`)
  if (enCampagne(e.maintenant) && !e.documents.length) alertes.push('aucun document découvert en 7 jours, en pleine campagne')
  if (e.stock.enRetard) alertes.push(`${e.stock.enRetard} document(s) attendent leur lecture depuis plus de ${JOURS_RETARD_LECTURE} jours : la lecture ne tourne plus`)
  if (e.stock.enErreur) alertes.push(`${e.stock.enErreur} document(s) en erreur définitive, à reprendre à la main`)
  return {
    genereLe: e.maintenant.toISOString(), periodeJours: 7, saison: e.saison, alertes, sources,
    documents7j: { total: e.documents.length, parStatut: compter(e.documents, d => d.statut_traitement), parType: compter(e.documents, d => d.type_detecte ?? 'non_detecte') },
    propositions7j: { total: e.propositions.length, parDecision: compter(e.propositions, p => p.decision) },
    tokens7j, stock: e.stock,
    couverture: { ...e.couverture, sansArrete: Math.max(0, e.couverture.departements - e.couverture.signes - e.couverture.projets) },
  }
}

export function texteBilan(s: SyntheseBilan): string {
  const c = s.couverture
  const lignes = [
    ...s.alertes.map(a => `ALERTE : ${a}`),
    `Veille arrêtés, bilan de la semaine (saison ${s.saison}) : ${s.documents7j.total} document(s) découvert(s), ${s.propositions7j.total} proposition(s).`,
    `Arrêtés annuels : ${c.signes} signé(s), ${c.projets} en projet, ${c.sansArrete} département(s) sans arrêté sur ${c.departements}.`,
    `À faire : ${s.stock.propositionsATrancher} proposition(s) à trancher, ${s.stock.enAttente} document(s) à traiter à la main.`,
    `Sources : ${s.sources.enPanne} en panne, ${s.sources.muettes} muette(s) sur ${s.sources.actives}.`,
  ]
  return lignes.join('\n')
}
