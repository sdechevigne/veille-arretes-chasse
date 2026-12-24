// Accord entre plusieurs lectures indépendantes du même arrêté, sur l'espèce et les deux dates. Rien n'est retiré : une période
// vue par une minorité de lectures reste dans la proposition, mais elle est listée pour être vérifiée à la main (essai du
// 2026-12-24 : 32 de ces périodes sur 56 étaient justes). Le mode de chasse, lui, varie d'une lecture à l'autre sans que les
// dates changent (128 cas sur 184) : un mode différent n'est qu'une note. Module pur.
import { clePeriode } from './consolidation.ts'
import type { LectureClaude, PeriodeLue } from './types.ts'

export interface Accord {
  /** Lecture retenue : acte le plus fréquent, toutes les périodes lues, suppressions majoritaires. */
  sortie: LectureClaude
  /** Périodes vues par une minorité de lectures (gardées, à vérifier), prêtes à afficher. */
  isolees: string[]
  /** Périodes concordantes sur les dates dont le mode de chasse diffère selon les lectures. */
  modesDifferents: string[]
  /** Nombre de périodes distinctes vues par toutes les lectures / par une majorité seulement. */
  unanimes: number; majoritaires: number
}

const plusFrequent = <T>(valeurs: T[], cle: (v: T) => string): T => {
  const n = new Map<string, number>()
  for (const v of valeurs) n.set(cle(v), (n.get(cle(v)) ?? 0) + 1)
  // À égalité, la première lecture l'emporte (ordre d'insertion conservé).
  const gagnante = [...n.entries()].reduce((m, e) => (e[1] > m[1] ? e : m))[0]
  return valeurs.find(v => cle(v) === gagnante)!
}

/** `lectures` : au moins une, la première sert de référence. `prouvee` dit si la preuve d'une période tient sur le texte :
 *  parmi les lectures qui donnent une même période, celle dont la preuve tient est préférée. */
export function accorderLectures(lectures: LectureClaude[], prouvee: (p: PeriodeLue) => boolean = () => true): Accord {
  const total = lectures.length
  const seuil = Math.floor(total / 2) + 1
  // Clé d'accord : espèce, sous-type et dates, sans le mode.
  const cleDates = (p: PeriodeLue): string => { const [e, st, , o, f] = JSON.parse(clePeriode(p)) as (string | null)[]; return JSON.stringify([e, st, o, f]) }
  const libelle = (cle: string): string => { const [e, st, o, f] = JSON.parse(cle) as (string | null)[]; return `${e}${st ? ` ${st}` : ''} ${o}→${f}` }
  // Périodes de chaque lecture, groupées par clé (une lecture peut donner la même clé pour plusieurs modes ou restrictions).
  const groupes = lectures.map(l => {
    const g = new Map<string, PeriodeLue[]>()
    for (const p of l.periodes) g.set(cleDates(p), [...(g.get(cleDates(p)) ?? []), p])
    return g
  })
  const modes = (ps: PeriodeLue[]) => [...new Set(ps.map(p => (JSON.parse(clePeriode(p)) as string[])[2]))].sort().join(' + ')
  const cles = [...new Set(groupes.flatMap(g => [...g.keys()]))]
  const periodes: PeriodeLue[] = [], isolees: string[] = [], modesDifferents: string[] = []
  let unanimes = 0, majoritaires = 0
  for (const cle of cles) {
    const porteuses = groupes.filter(g => g.has(cle))
    if (porteuses.length < seuil) isolees.push(`${libelle(cle)} (${porteuses.length} lecture${porteuses.length > 1 ? 's' : ''} sur ${total})`)
    else if (porteuses.length === total) unanimes++; else majoritaires++
    // Première lecture dont toutes les preuves de cette période tiennent ; à défaut la première qui la donne.
    const retenue = (porteuses.find(g => g.get(cle)!.every(prouvee)) ?? porteuses[0]).get(cle)!
    periodes.push(...retenue)
    const vus = [...new Set(porteuses.map(g => modes(g.get(cle)!)))]
    if (vus.length > 1) modesDifferents.push(`${libelle(cle)} : ${vus.join(' / ')} (retenu : ${modes(retenue)})`)
  }
  const cleSuppression = (s: LectureClaude['suppressions'][number]) => `${s.espece_code}|${s.sous_type ?? ''}`
  const suppressions = [...new Map(lectures.flatMap(l => l.suppressions).map(s => [cleSuppression(s), s])).entries()]
    .filter(([k]) => lectures.filter(l => l.suppressions.some(s => cleSuppression(s) === k)).length >= seuil).map(([, s]) => s)
  // Acte : la version la plus fréquente de (signé, date, numéro) ; le reste vient de la même lecture.
  const acte = plusFrequent(lectures.map(l => l.acte), a => JSON.stringify([a.signe, a.date, a.numero]))
  return { sortie: { ...lectures[0], acte, periodes, suppressions }, isolees, modesDifferents, unanimes, majoritaires }
}
