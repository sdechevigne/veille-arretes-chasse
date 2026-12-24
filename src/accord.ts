// Accord entre plusieurs lectures indépendantes du même arrêté : une période n'est retenue que si une majorité de lectures
// la donnent avec la même espèce, le même mode et les mêmes dates. Les autres sont listées, jamais retenues en silence. Module pur.
import { clePeriode, libellePeriode } from './consolidation.ts'
import type { LectureClaude, PeriodeLue } from './types.ts'

export interface Accord {
  /** Lecture retenue : acte et notes de la lecture de référence, périodes et suppressions majoritaires. */
  sortie: LectureClaude
  /** Périodes vues par une minorité de lectures (écartées), prêtes à afficher. */
  isolees: string[]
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
  // Périodes de chaque lecture, groupées par clé (une lecture peut donner deux fois la même clé : restrictions différentes).
  const groupes = lectures.map(l => {
    const g = new Map<string, PeriodeLue[]>()
    for (const p of l.periodes) g.set(clePeriode(p), [...(g.get(clePeriode(p)) ?? []), p])
    return g
  })
  const cles = [...new Set(groupes.flatMap(g => [...g.keys()]))]
  const periodes: PeriodeLue[] = [], isolees: string[] = []
  let unanimes = 0, majoritaires = 0
  for (const cle of cles) {
    const porteuses = groupes.filter(g => g.has(cle))
    if (porteuses.length < seuil) { isolees.push(`${libellePeriode(cle)} (${porteuses.length} lecture${porteuses.length > 1 ? 's' : ''} sur ${total})`); continue }
    if (porteuses.length === total) unanimes++; else majoritaires++
    // Première lecture dont toutes les preuves de cette période tiennent ; à défaut la première qui la donne.
    periodes.push(...(porteuses.find(g => g.get(cle)!.every(prouvee)) ?? porteuses[0]).get(cle)!)
  }
  const cleSuppression = (s: LectureClaude['suppressions'][number]) => `${s.espece_code}|${s.sous_type ?? ''}`
  const suppressions = [...new Map(lectures.flatMap(l => l.suppressions).map(s => [cleSuppression(s), s])).entries()]
    .filter(([k]) => lectures.filter(l => l.suppressions.some(s => cleSuppression(s) === k)).length >= seuil).map(([, s]) => s)
  // Acte : la version la plus fréquente de (signé, date, numéro) ; le reste vient de la même lecture.
  const acte = plusFrequent(lectures.map(l => l.acte), a => JSON.stringify([a.signe, a.date, a.numero]))
  return { sortie: { ...lectures[0], acte, periodes, suppressions }, isolees, unanimes, majoritaires }
}
