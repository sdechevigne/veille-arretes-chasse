// Étage 3 : lecture par Claude des documents a_lire (dossier minimal, preuves C1, consolidation) et soumission à la RPC,
// qui contrôle (C2-C6) et décide. Raccourcis : indéterminé (aucun appel), ponctuel (objet seul).
import type { Archive } from './r2.ts'
import { messageTentative, PREFIXE_ERREUR_LECTURE, tentativesLecture, type Depot, type DocumentEnBase, type VersionPubliee } from './db.ts'
import type { Lecteur, RequeteLecture, UsageClaude } from './lecteur.ts'
import { decouperArticles, saisonsEntete } from './articles.ts'
import { construireDossier } from './dossier.ts'
import { dateValide, validerVocabulaire } from './payload.ts'
import { consoliderPeriodes, deptDetecte, payloadDe, zonesNonReprises, type ModeLecture } from './consolidation.ts'
import { controlerC1, enPanne, panne, type Lu } from './controle-c1.ts'
import { ImageAbsente, pagesSansImage } from './images-pages.ts'
import type { PeriodePubliee } from './difference.ts'
import type { PageTexte, PeriodeLue, PropositionRobot, ResultatSoumission } from './types.ts'
import { accorderLectures } from './accord.ts'
import { verifierPreuves } from './preuve.ts'

export interface DepsLectureClaude {
  depot: Depot; archive: Archive; lecteur: Lecteur
  /** Consigne chargée une seule fois par l'appelant. */
  consigne: { systeme: string; schema: object }
  noms: Record<string, string>
  now?: () => Date; log?: (l: string) => void
}
export interface OptionsLectureClaude {
  limite: number; echeance?: Date; departements?: string[]
  /** Plafond de tokens du passage (entrée, sortie et cache confondus) : atteint → arrêt avant le document suivant. */
  budgetTokens?: number
  /** Nombre de lectures indépendantes du texte par document (défaut 1). Au-delà, toutes les périodes lues sont gardées ; celles
   *  qu'une minorité de lectures donne sont listées dans le contrôle C1, qui reste alors rouge (src/accord.ts). */
  lectures?: number
}
export interface StatsLectureClaude {
  traites: number; publie: number; publieNote: number; enAttente: number;
  /** Propositions réellement écrites dans le calendrier (mode auto) ; en observation, toujours 0. */
  ecrites: number; ignores: number; sansLecture: number; erreurs: number
  /** Documents laissés a_lire faute d'image de page (ImageAbsente) : ni traités, ni en erreur ; repris au passage suivant. */
  attenteImages: number
  arretQuota: boolean; arretBudget: boolean; arretPrecoce: boolean
  /** Message de la panne qui a arrêté le passage (lecteur hors service : modèle retiré, CLI absente…), sinon null. */
  arretPanne: string | null
  /** Entrée hors cache, sortie, écriture et lecture du cache (la CLI compte l'entrée en cache à part). */
  tokens: UsageClaude
  decisions: { documentId: string; departement: string; decision: string }[]
}

/** Taille maximale d'un dossier envoyé à Claude (estimation). */
export const TOKENS_MAX = 40_000

/** Quota de l'abonnement atteint : on arrête le passage, le document en cours reste intact. */
class QuotaAtteint extends Error {}
/** Le lecteur n'a rien rendu d'exploitable, en Sonnet puis en Opus : panne du lecteur, pas un défaut du document. */
class PanneLecteur extends Error {}
/** Pannes du lecteur d'affilée au-delà desquelles le passage s'arrête : le lecteur est hors service, inutile d'user les tentatives de toute la file. */
export const PANNES_CONSECUTIVES_MAX = 3

const TYPES_LISIBLES = ['projet', 'annuel', 'modificatif', 'esod', 'ponctuel'] as const
export type TypeLisible = typeof TYPES_LISIBLES[number]
export const estLisible = (t: string | null): t is TypeLisible => (TYPES_LISIBLES as readonly (string | null)[]).includes(t)
const lirePages = async (archive: Archive, cle: string): Promise<PageTexte[]> => JSON.parse((await archive.lire(cle)).toString('utf8')).pages

export async function lireAvecClaude(deps: DepsLectureClaude, o: OptionsLectureClaude): Promise<StatsLectureClaude> {
  // Journal défaillant : ne doit jamais faire échouer ni re-marquer un document (la trace est un confort, pas un état).
  const log = (l: string) => { try { deps.log?.(l) } catch { /* journal indisponible */ } }
  const now = deps.now ?? (() => new Date())
  const stats: StatsLectureClaude = { traites: 0, publie: 0, publieNote: 0, enAttente: 0, ecrites: 0, ignores: 0, sansLecture: 0, erreurs: 0, attenteImages: 0, arretQuota: false, arretBudget: false, arretPrecoce: false, arretPanne: null, tokens: { input: 0, output: 0, cache_creation: 0, cache_read: 0 }, decisions: [] }
  let pannesDAffilee = 0
  for (const doc of await deps.depot.documentsALire(o.limite, now(), o.departements)) {
    if (o.echeance && now() >= o.echeance) { stats.arretPrecoce = true; log('échéance atteinte : lecture Claude interrompue'); break }
    if (o.budgetTokens !== undefined && totalTokens(stats.tokens) >= o.budgetTokens) {
      stats.arretBudget = true; log(`budget de tokens atteint (${totalTokens(stats.tokens)} / ${o.budgetTokens}) : lecture Claude interrompue`); break
    }
    let r: ResultatSoumission | null
    try {
      r = await lireDocument(deps, doc, stats, log, o.lectures ?? 1)
    } catch (e) {
      if (e instanceof QuotaAtteint) { stats.arretQuota = true; log(`quota Claude atteint : passage arrêté (${e.message})`); break }
      if (e instanceof ImageAbsente) { stats.attenteImages++; log(`${doc.departement} en attente d’images : ${e.message}, document laissé à lire`); continue }
      stats.traites++; stats.erreurs++
      const message = messageErreur((e as Error).message, tentativesLecture(doc.erreur) + 1)
      log(`${doc.departement} erreur : ${message}`)
      try { await deps.depot.marquerErreur(doc.id, message) } catch (e2) { log(`${doc.departement} : marquerErreur a échoué (${(e2 as Error).message}) après « ${message} »`) }
      pannesDAffilee = e instanceof PanneLecteur ? pannesDAffilee + 1 : 0
      if (pannesDAffilee >= PANNES_CONSECUTIVES_MAX) { stats.arretPanne = (e as Error).message; log(`lecteur hors service (${pannesDAffilee} pannes d’affilée) : passage arrêté`); break }
      continue
    }
    pannesDAffilee = 0
    // Hors du try : une fois la proposition enregistrée, plus rien ne doit marquer le document en erreur (doublon au rejeu).
    stats.traites++
    if (!r) continue
    if (r.decision === 'publie') stats.publie++; else if (r.decision === 'publie_note') stats.publieNote++; else stats.enAttente++
    if (r.ecrit) stats.ecrites++
    stats.decisions.push({ documentId: doc.id, departement: doc.departement, decision: r.decision })
    log(`${doc.departement} ${r.decision} : ${r.motif}`)
  }
  return stats
}

/** Tokens consommés, tous compteurs confondus. */
export const totalTokens = (u: UsageClaude): number => u.input + u.output + u.cache_creation + u.cache_read

/** Motif d'erreur de lecture Claude : le corps est tronqué AVANT le compteur, qui survit donc toujours à la limite de la colonne
 *  (sans lui, le compteur repartirait à 1 et le document serait relu indéfiniment). */
export function messageErreur(message: string, tentative: number): string {
  return messageTentative(PREFIXE_ERREUR_LECTURE, message, tentative)
}

async function lireDocument(deps: DepsLectureClaude, doc: DocumentEnBase, stats: StatsLectureClaude, log: (l: string) => void, nbLectures = 1): Promise<ResultatSoumission | null> {
  const { depot } = deps; const dept = doc.departement; const saison = doc.saison; const type = doc.type_detecte
  // Sans lecture possible (pas une panne rejouable) : en attente d'un opérateur, aucun appel Claude (même sortie, plus bas,
  // pour un payload refusé par la validation).
  if (!estLisible(type) || !doc.texte_r2_key) {
    const motif = type === 'indetermine' ? 'type non déterminé mécaniquement'
      : !estLisible(type) ? `type ${type ?? 'absent'} : pas de lecture Claude` : 'texte extrait absent : lecture Claude impossible'
    await depot.majStatut(doc.id, 'en_attente', motif); stats.sansLecture++; log(`${dept} en attente : ${motif}`); return null
  }
  // Refus déterministe (une relecture donnerait le même) : sorti de la file, en attente d'un opérateur, avec son motif.
  const enAttente = async (motif: string): Promise<null> => {
    await depot.majStatut(doc.id, 'en_attente', motif); stats.sansLecture++; log(`${dept} en attente : ${motif}`); return null
  }
  const pages = await lirePages(deps.archive, doc.texte_r2_key)
  const articles = decouperArticles(pages)
  const notes: string[] = []

  // Saison : celle que l'acte s'attribue doit être celle du document (la lecture mécanique l'a déjà corrigée quand elle le pouvait).
  const saisons = saisonsEntete(articles)
  if (saisons.length === 1 && saisons[0] !== saison) return enAttente(`saison de l'acte ${saisons[0]} ≠ saison du document ${saison}`)

  const usage: UsageClaude = { input: 0, output: 0, cache_creation: 0, cache_read: 0 }
  const appeler = async (req: Omit<RequeteLecture, 'systeme' | 'schema'>) => {
    const r = await deps.lecteur.lire({ systeme: deps.consigne.systeme, schema: deps.consigne.schema, ...req })
    if (enPanne(r)) {
      if (r.erreur === 'quota') throw new QuotaAtteint(r.message)
      return r
    }
    for (const k of ['input', 'output', 'cache_creation', 'cache_read'] as const) { usage[k] += r.usage[k]; stats.tokens[k] += r.usage[k] }
    return r
  }
  // Lecture Sonnet ; panne technique (schéma, délai, CLI) → relance unique en Opus, puis erreur.
  const lire = async (texte: string): Promise<Lu> => {
    const r = await appeler({ modele: 'sonnet', texte })
    if (!enPanne(r)) return { sortie: r.sortie, modele: r.modele, relanceOpus: false }
    const r2 = await appeler({ modele: 'opus', texte })
    if (enPanne(r2)) throw new PanneLecteur(panne(r2))
    return { sortie: r2.sortie, modele: r2.modele, relanceOpus: true }
  }
  const prep = await preparerDossier(deps, { ...doc, type_detecte: type, texte_r2_key: doc.texte_r2_key }, { pages })
  const d = prep.dossier
  const { mode, publiee } = prep
  // Un modificatif ne se lit que sur une version publiée : lu seul, il remplacerait tout le calendrier par ses deux ou trois lignes.
  if (mode === 'difference' && !publiee.arrete) return enAttente(`${type} sans version publiée pour ${saison} : à reprendre une fois l'arrêté annuel publié`)
  if (d.estimationTokens > TOKENS_MAX) return enAttente(`document trop long pour la lecture (${d.estimationTokens} tokens estimés)`)
  if (d.sansArticles) notes.push('document sans article numéroté : texte envoyé entier')
  // Garde avant tout appel Claude : une page scannée sans image empêcherait le C1 d'aboutir (lecture payée pour rien).
  // Inutile pour un ponctuel, dont seul l'objet est lu.
  if (mode !== 'objet') {
    const sansImage = await pagesSansImage(deps.archive, doc, pages)
    if (sansImage.length) throw new ImageAbsente(sansImage[0])
  }

  // Ponctuel (E5) : seul l'objet est lu, pour l'historique ; aucune proposition.
  if (mode === 'objet' || type === 'ponctuel') {
    const { acte } = (await lire(d.texte)).sortie
    await depot.marquerIgnore(doc.id, 'ponctuel sans effet sur les dates', { numero: acte.numero, date: acte.date, objet: acte.objet })
    stats.ignores++; log(`${dept} ignoré : ponctuel (${acte.objet})`); return null
  }
  // Lectures indépendantes du même texte : tout est gardé, les périodes sans majorité sont signalées (src/accord.ts).
  // Une lecture supplémentaire en panne est ignorée (tracée) ; il en faut au moins deux pour parler d'accord.
  let premiere = await lire(d.texte)
  let isolees: string[] = []
  if (nbLectures > 1) {
    const lectures = [premiere.sortie]
    for (let i = 1; i < nbLectures; i++) {
      const r = await appeler({ modele: 'sonnet', texte: d.texte })
      if (enPanne(r)) notes.push(`lecture ${i + 1} sur ${nbLectures} impossible : ${panne(r)}`); else lectures.push(r.sortie)
    }
    if (lectures.length > 1) {
      const prouvee = (p: PeriodeLue) => verifierPreuves({ ...premiere.sortie, periodes: [p], suppressions: [] }, pages, saison).ok
      const accord = accorderLectures(lectures, prouvee)
      premiere = { ...premiere, sortie: accord.sortie }
      isolees = accord.isolees.map(l => `période à vérifier, lectures en désaccord : ${l}`)
      notes.push(...accord.modesDifferents.map(l => `mode de chasse différent selon les lectures : ${l}`))
      notes.push(`${lectures.length} lectures du texte : ${accord.unanimes} période(s) unanime(s), ${accord.majoritaires} majoritaire(s), ${accord.isolees.length} isolée(s)`)
    } else notes.push('une seule lecture du texte aboutie : aucun accord possible')
  }
  const { lu, c1: c1Lectures, doubleLecture, lecturesImage } = await controlerC1(deps, doc, pages, d, premiere, appeler, notes)
  const c1Preuves = isolees.length ? { ok: false, details: [...c1Lectures.details, ...isolees] } : c1Lectures
  const acte = { ...lu.sortie.acte }
  // Date d'un acte non signé : simple repère d'historique. Illisible, elle est écartée plutôt que de faire échouer l'enregistrement.
  if (acte.date !== null && !acte.signe && !dateValide(acte.date)) { notes.push(`date de l'acte illisible écartée (« ${acte.date} »)`); acte.date = null }

  // Saison lue par Claude dans le texte : elle doit être celle du document, sinon les années déduites seraient fausses.
  if (acte.saison_lue && acte.saison_lue !== saison) return enAttente(`saison lue ${acte.saison_lue} ≠ saison du document ${saison}`)
  // Modificatif dont rien n'a été lu : ni proposition (elle recopierait la version publiée), ni oubli silencieux.
  if (mode === 'difference' && !lu.sortie.periodes.length && !lu.sortie.suppressions.length) return enAttente(`${type} sans modification de dates lue (${acte.objet})`)

  // Consolidation, zones publiées perdues (jamais en silence), payload et refus locaux avant la RPC.
  const conso = consoliderPeriodes(mode, lu.sortie, publiee.periodes)
  notes.push(...conso.journal)
  const zones = zonesNonReprises(publiee.periodes, conso.periodes)
  const c1 = zones.length ? { ok: false, details: [...c1Preuves.details, ...zones] } : c1Preuves
  // Signataire lu mais date de signature illisible (tampon dateur d'un scan) : la lecture n'est pas jetée, elle part en
  // contrôle comme non signée, avec sa note. Un statut signé sans date serait refusé plus bas (validerVocabulaire).
  // Date de signature hors de la campagne (tampon mal lu : « 29/07/2024 » pour 2026-2027) : jamais retenue comme preuve de signature.
  const [an1, an2] = saison.split('-')
  if (acte.signe && acte.date && (acte.date < `${an1}-01-01` || acte.date > `${an2}-06-30`)) {
    notes.push(`date de signature ${acte.date} hors de la campagne ${saison} : écartée, à vérifier sur le document`); acte.date = null
  }
  if (acte.signe && !acte.date) { acte.signe = false; notes.push('signataire lu, date de signature illisible : statut signé non retenu, à vérifier sur le document') }
  if (type === 'projet' && acte.signe) notes.push('projet lu comme signé : statut signé retenu')
  const nom = deps.noms[dept] ?? dept
  const noteDept = deptDetecte(acte.departement_lu, nom).note
  if (noteDept) notes.push(noteDept)
  // Preuve de la saison : celle que Claude a lue, sinon celle que l'acte s'attribue dans son en-tête. Jamais celle du document recopiée.
  const saisonProuvee = acte.saison_lue ?? (saisons.length === 1 ? saisons[0] : null)
  if (!saisonProuvee) notes.push(`${saisons.length ? `plusieurs saisons dans l'en-tête (${saisons.join(', ')})` : "aucune saison dans l'en-tête"} : saison non prouvée par le texte`)
  const payload = payloadDe({ departement: dept, saison, saisonProuvee, nom, statut: acte.signe ? 'signe' : 'en_attente_signature', acte, url: doc.url, periodes: conso.periodes, notes: lu.sortie.notes, suppressions: lu.sortie.suppressions })
  const refus = validerVocabulaire(payload)
  if (refus.length) return enAttente(`payload refusé : ${refus.join(' ; ')}`)

  const proposition: PropositionRobot = {
    document_id: doc.id, departement: dept, saison, mode, type_acte: type, payload, acte: { numero: acte.numero, date: acte.date, objet: acte.objet },
    base_arrete_maj: publiee.arrete?.updated_at ?? null, c1,
    lecture: { modele: lu.modele, relance_opus: lu.relanceOpus, double_lecture: doubleLecture, lectures_image: lecturesImage, usage, notes: [lu.sortie.notes, ...notes].filter(Boolean).join('\n') },
    suppression_explicite: conso.suppressionExplicite,
  }
  try {
    return await depot.soumettre(proposition)
  } catch (e) {
    // Réponse perdue après enregistrement : re-marquer le document en erreur provoquerait une seconde proposition au rejeu.
    // Vérification impossible : comportement par défaut (erreur rejouable), l'échec de la vérification est journalisé.
    let existe = false
    try { existe = await depot.propositionExiste(doc.id) } catch (e2) { log(`${dept} : vérification de la proposition impossible (${(e2 as Error).message})`) }
    if (!existe) throw e
    log(`${dept} : soumission en échec (${(e as Error).message}) mais proposition déjà enregistrée : document laissé tel quel`)
    return null
  }
}

export interface DossierPrepare {
  /** `objet` : acte ponctuel, dont seul l'objet est lu (aucune période, aucun contrôle de preuve). */
  mode: ModeLecture | 'objet'
  /** Version publiée du couple (non consultée pour un ponctuel : vide). */
  publiee: VersionPubliee
  dossier: ReturnType<typeof construireDossier>
}

/** Mode de lecture et dossier qui serait envoyé à Claude pour un document lisible, sans aucun appel Claude.
 *  Partagé entre la lecture et la commande d'inspection `dossier`. */
export async function preparerDossier(
  deps: Pick<DepsLectureClaude, 'depot' | 'archive' | 'noms'>,
  doc: Pick<DocumentEnBase, 'departement' | 'saison'> & { type_detecte: TypeLisible; texte_r2_key: string },
  texte?: { pages: PageTexte[] },
): Promise<DossierPrepare> {
  const dept = doc.departement; const saison = doc.saison; const type = doc.type_detecte
  const pages = texte?.pages ?? await lirePages(deps.archive, doc.texte_r2_key)
  const construire = (mode: DossierPrepare['mode'], publiees?: PeriodePubliee[]) =>
    construireDossier({ departement: dept, nom: deps.noms[dept] ?? dept, saison, type, mode, pages, publiees })
  if (type === 'ponctuel') return { mode: 'objet', publiee: { arrete: null, periodes: [] }, dossier: construire('objet') }
  // Complet (projet, annuel) ou différence sur la version publiée (modificatif, ESOD).
  const mode: ModeLecture = type === 'modificatif' || type === 'esod' ? 'difference' : 'complet'
  const publiee = await deps.depot.versionPubliee(dept, saison)
  return { mode, publiee, dossier: construire(mode, mode === 'difference' ? publiee.periodes : undefined) }
}
