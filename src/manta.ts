// Notification Manta par webhook signé (HMAC-SHA256 du corps brut). Non critique : un échec est journalisé, jamais levé.
import { createHmac } from 'node:crypto'
import { expurger } from './http.ts'

export interface CorpsNotification { type: 'propositions' | 'bilan'; texte: string; donnees: unknown }

export async function notifierManta(cfg: { url: string; secret: string }, corps: CorpsNotification, fetchImpl: typeof fetch = fetch): Promise<void> {
  const brut = JSON.stringify(corps)
  const signature = createHmac('sha256', cfg.secret).update(brut).digest('hex')
  try {
    const r = await fetchImpl(cfg.url, {
      method: 'POST', body: brut, signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', 'X-Manta-Signature': `sha256=${signature}` },
    })
    if (!r.ok) console.error(`notification Manta refusée : HTTP ${r.status}`)
  } catch (e) {
    console.error(expurger(`notification Manta impossible : ${(e as Error).message}`, undefined, cfg.url, cfg.secret))
  }
}

/** Statistiques de `lire-claude` utiles à la notification. */
export interface StatsNotification {
  enAttente: number; publie: number; publieNote: number; ecrites?: number; sansLecture?: number; erreurs?: number; attenteImages?: number
  arretQuota: boolean; arretBudget?: boolean; arretPrecoce?: boolean; arretPanne?: string | null; restantsALire?: number
}

/** Un passage où rien ne s'est passé (aucun document, aucun arrêt) ne mérite pas de notification. */
export const aNotifier = (s: StatsNotification): boolean =>
  s.enAttente + s.publie + s.publieNote + (s.sansLecture ?? 0) + (s.erreurs ?? 0) + (s.attenteImages ?? 0) > 0
  || s.arretQuota || !!s.arretBudget || !!s.arretPrecoce || !!s.arretPanne

/** Texte de la notification de fin de lecture Claude. « Publiée » = réellement écrite dans le calendrier (mode auto) ; une proposition
 *  sans réserve que le mode observation n'a pas écrite attend une validation, et le texte le dit. Les documents sans lecture
 *  automatique, en erreur ou laissés à lire faute d'image de page sont ajoutés quand il y en a. */
export function textePropositions(s: StatsNotification): string {
  const ecrites = s.ecrites ?? 0
  const aValider = s.publie + s.publieNote - ecrites
  const sansLecture = s.sansLecture ? `, ${s.sansLecture} document(s) sans lecture automatique à traiter à la main` : ''
  const erreurs = s.erreurs ? `, ${s.erreurs} document(s) en erreur de lecture` : ''
  const images = s.attenteImages ? `, ${s.attenteImages} document(s) en attente des images de pages (repris au prochain passage)` : ''
  const reste = s.restantsALire !== undefined ? `, reste ${s.restantsALire} documents` : ''
  const quota = s.arretQuota ? ` [quota Claude atteint${reste}]` : ''
  const budget = s.arretBudget ? ` [budget de tokens atteint${reste}]` : ''
  const precoce = s.arretPrecoce ? ' [budget de temps épuisé, lecture interrompue]' : ''
  const panne = s.arretPanne ? ` [lecteur hors service, passage arrêté : ${s.arretPanne}]` : ''
  return `Veille arrêtés : ${s.enAttente} proposition(s) à vérifier, ${aValider} sans réserve à valider, ${ecrites} publiée(s)${sansLecture}${erreurs}${images}${quota}${budget}${precoce}${panne}`
}

export const TEXTE_LECTURE_ILLISIBLE = 'Veille arrêtés : lecture Claude : résultat illisible'

/** Corps de la notification de fin de lecture Claude, depuis le JSON brut de `lire-claude` ; null quand il n'y a rien à dire.
 *  Fichier tronqué ou illisible (passage interrompu) : notification courte plutôt que le silence. */
export function corpsNotificationLecture(brut: string): CorpsNotification | null {
  let stats: any
  try { stats = JSON.parse(brut) } catch { stats = null }
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) return { type: 'propositions', texte: TEXTE_LECTURE_ILLISIBLE, donnees: null }
  return aNotifier(stats) ? { type: 'propositions', texte: textePropositions(stats), donnees: stats } : null
}
