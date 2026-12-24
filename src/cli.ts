// CLI du robot de veille. Secrets lus dans l'environnement (jamais affichés).
import { writeFileSync, mkdtempSync, rmSync, readFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { lireEnv, lireManta, type Env } from './env.ts'
import { creerTelechargeur } from './http.ts'
import { creerArchiveR2 } from './r2.ts'
import { creerDepotSupabase, toutesLesPages, type DocumentEnBase } from './db.ts'
import { alertesCollecte, collecter, choisirAcces } from './collecte.ts'
import { lireMecaniquement } from './lecture.ts'
import { produireImagesPages } from './images-pages.ts'
import { lireAvecClaude, preparerDossier, estLisible, TOKENS_MAX } from './lecture-claude.ts'
import { creerLecteurOpencode } from './lecteur-opencode.ts'
import { chargerConsigne } from './consigne.ts'
import { corpsNotificationLecture, notifierManta } from './manta.ts'
import { JOURS_RETARD_LECTURE, syntheseBilan, texteBilan } from './bilan.ts'
import { saisonDeCampagne } from './saison.ts'
import { outilsPoppler } from './pdf.ts'
import { deriverSources, sqlAmorcage, type ArreteUrl } from './amorcage.ts'
import { createClient } from '@supabase/supabase-js'

const [,, commande, ...reste] = process.argv
/** Valeur d'une option `--nom valeur` ; absente → undefined ; valeur manquante ou commençant par `--` → arrêt (code 2). */
const opt = (nom: string) => {
  const i = reste.indexOf(`--${nom}`); if (i < 0) return undefined
  const valeur = reste[i + 1]
  if (valeur === undefined || valeur.startsWith('--')) { console.error(`--${nom} attend une valeur`); process.exit(2) }
  return valeur
}
const flag = (nom: string) => reste.includes(`--${nom}`)
/** `--budget-min n` (entier > 0) → heure limite = maintenant + n minutes ; absent → aucun budget. */
const echeanceBudget = (): Date | undefined => {
  const brut = opt('budget-min'); if (brut === undefined) return undefined
  const n = +brut
  if (!Number.isInteger(n) || n <= 0) { console.error('--budget-min doit être un entier strictement positif'); process.exit(2) }
  return new Date(Date.now() + n * 60_000)
}
/** `--budget-tokens n` (entier > 0) → plafond de tokens du passage ; absent → aucun plafond. */
const budgetTokensOpt = (): number | undefined => {
  const brut = opt('budget-tokens'); if (brut === undefined) return undefined
  const n = +brut
  if (!Number.isInteger(n) || n <= 0) { console.error('--budget-tokens doit être un entier strictement positif'); process.exit(2) }
  return n
}
/** `--lectures n` (1 à 5) : lectures indépendantes du texte par document ; absent → 1 (l'essai du 2026-12-24 n'a pas montré de gain à 3). */
const lecturesOpt = (): number => {
  const n = +(opt('lectures') ?? 1)
  if (!Number.isInteger(n) || n < 1 || n > 5) { console.error('--lectures doit être un entier de 1 à 5'); process.exit(2) }
  return n
}
/** `--departements 24,50` → codes en majuscules ; absent → undefined (tous). */
const departementsOpt = () => opt('departements')?.split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
/** `--limite n` (entier > 0), `defaut` si absent. */
const limiteOpt = (defaut: number) => {
  const limite = +(opt('limite') ?? defaut)
  if (!Number.isInteger(limite) || limite <= 0) { console.error('--limite doit être un entier strictement positif'); process.exit(2) }
  return limite
}
const log = (l: string) => console.log(l)
/** Journal sur stderr : commandes dont stdout ne porte que le JSON final (lu par le workflow). */
const logErr = (l: string) => console.error(l)
const USAGE = 'usage: veille <collecter|lire|images-pages|lire-claude|dossier|notifier|bilan|amorcer> [--departements 24,50] [--sans-proxy] [--sortie-france] [--limite N] [--budget-min N] [--budget-tokens N] [--lectures N] [--fichier f.json] [--saison 2026-2027] [--id uuid] [--notifier] [--etat etat/dernier-bilan.json]'
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const clientSupabase = (env: Env) => createClient(env.supabaseUrl, env.serviceRoleKey, { auth: { persistSession: false } }) as any
/** Noms des départements par code (dossier envoyé à Claude, texte extrait). */
async function nomsDepartements(sb: any): Promise<Record<string, string>> {
  const { data, error } = await sb.from('ref_departements').select('code, nom'); if (error) throw new Error(error.message)
  return Object.fromEntries((data ?? []).map((d: any) => [d.code, d.nom]))
}
const fichierTemp = async (octets: Buffer) => { const dir = mkdtempSync(join(tmpdir(), 'veille-pdf-')); const chemin = join(dir, 'doc.pdf'); writeFileSync(chemin, octets); return { chemin, liberer: () => rmSync(dir, { recursive: true, force: true }) } }

/** Amorçage des sources : adresses des arrêtés généraux d'une saison (fichier JSON, ou base : `--saison`, à défaut la dernière saison publiée) ;
 *  SQL d'insertion imprimé sur la sortie standard, à relire avant de l'appliquer. */
async function amorcer() {
  const fichier = opt('fichier')
  let arretes: ArreteUrl[]
  if (fichier) {
    arretes = JSON.parse(readFileSync(fichier, 'utf8'))
  } else {
    const sb = clientSupabase(lireEnv())
    let saison = opt('saison')
    if (!saison) {
      const { data, error } = await sb.from('arretes').select('saison').eq('type_arrete', 'prefectoral_general').order('saison', { ascending: false }).limit(1)
      if (error) throw new Error(error.message)
      saison = data?.[0]?.saison
      if (!saison) throw new Error('amorcer : aucun arrêté en base, préciser --fichier')
    }
    console.error(`amorçage depuis les arrêtés de la saison ${saison}`)
    const { data, error } = await sb.from('arretes').select('departement, url_source').eq('saison', saison).eq('type_arrete', 'prefectoral_general').order('departement')
    if (error) throw new Error(error.message)
    arretes = data ?? []
  }
  process.stdout.write(sqlAmorcage(deriverSources(arretes)))
}

/** Notification de fin de lecture Claude, depuis le JSON de `lire-claude` (illisible → notification courte ; passage où rien ne
 *  s'est passé → silence) ; seul le webhook Manta est requis. */
async function notifier() {
  const fichier = opt('fichier'); if (!fichier) { console.error('--fichier attendu (sortie JSON de lire-claude)'); process.exit(2) }
  const corps = corpsNotificationLecture(readFileSync(fichier, 'utf8'))
  if (!corps) { console.error('passage sans événement : aucune notification'); return }
  const manta = lireManta()
  if (!manta) { console.error('webhook Manta non configuré : notification ignorée'); return }
  await notifierManta(manta, corps)
}

/** Lecture Claude : stdout = statistiques JSON seules (lues par le workflow), journal sur stderr ; code 0 même au quota. */
async function lireClaude(env: Env) {
  if (!env.opencode) { console.error('VEILLE_OPENCODE_URL absent : lecture Claude impossible'); process.exit(2) }
  const limite = limiteOpt(40)
  const echeance = echeanceBudget()
  const departements = departementsOpt()
  const budgetTokens = budgetTokensOpt()
  const consigne = chargerConsigne()
  const sb = clientSupabase(env)
  const stats = await lireAvecClaude({
    depot: creerDepotSupabase(env.supabaseUrl, env.serviceRoleKey), archive: creerArchiveR2(env.r2), lecteur: creerLecteurOpencode(env.opencode),
    consigne, noms: await nomsDepartements(sb), log: logErr,
  }, { limite, echeance, departements, budgetTokens, lectures: lecturesOpt() })
  // Reste de la file (message de quota ou de budget) : information d'appoint, son échec n'invalide pas le passage.
  let restantsALire: number | undefined
  if (stats.arretQuota || stats.arretBudget) {
    let q = sb.from('arretes_documents').select('id', { count: 'exact', head: true }).eq('statut_traitement', 'a_lire')
    if (departements?.length) q = q.in('departement', departements)
    const { count, error } = await q
    if (error) console.error(`comptage de la file impossible : ${error.message}`); else restantsALire = count ?? undefined
  }
  console.log(JSON.stringify({ ...stats, restantsALire }, null, 2))
}

/** Inspection : dossier qui serait envoyé à Claude pour un document (mode, estimation, texte), sans appel Claude. */
async function dossier(env: Env) {
  const id = opt('id'); if (!id || !RE_UUID.test(id)) { console.error('--id <uuid> attendu'); process.exit(2) }
  const sb = clientSupabase(env)
  const { data: doc, error } = await sb.from('arretes_documents').select('*').eq('id', id).maybeSingle() as { data: DocumentEnBase | null; error: { message: string } | null }
  if (error) throw new Error('dossier : ' + error.message)
  if (!doc) throw new Error(`document introuvable : ${id}`)
  const type = doc.type_detecte
  if (!estLisible(type)) throw new Error(`type ${type ?? 'absent'} : aucune lecture Claude pour ce document`)
  if (!doc.texte_r2_key) throw new Error('texte extrait absent : aucune lecture Claude pour ce document')
  const p = await preparerDossier({ depot: creerDepotSupabase(env.supabaseUrl, env.serviceRoleKey), archive: creerArchiveR2(env.r2), noms: await nomsDepartements(sb) },
    { ...doc, type_detecte: type, texte_r2_key: doc.texte_r2_key })
  const d = p.dossier
  const entete = [
    `# document ${doc.id} — ${doc.departement} ${doc.saison} — ${type} (statut ${doc.statut_traitement})`,
    `# mode : ${p.mode}`,
    `# estimation : ${d.estimationTokens} tokens (limite ${TOKENS_MAX}${d.estimationTokens > TOKENS_MAX ? ' : DÉPASSÉE, le document serait refusé' : ''})`,
    `# pages incluses : ${d.pagesIncluses.join(', ') || '-'}${d.sansArticles ? ' (sans article numéroté : texte entier)' : ''}`,
  ]
  console.log(`${entete.join('\n')}\n---\n${d.texte}`)
}

/** Bilan (comptes seulement ; propositions annulées exclues) : stdout, fichier d'état commité (`--etat`), notification Manta (`--notifier`). */
async function bilan(env: Env) {
  const sb = clientSupabase(env)
  const maintenant = new Date(); const saison = saisonDeCampagne(maintenant)
  const ilYA = (jours: number) => new Date(maintenant.getTime() - jours * 86400e3).toISOString()
  /** Nombre de lignes d'une requête (`head` : aucune ligne rapatriée). */
  const nombre = async (ctx: string, q: PromiseLike<{ count: number | null; error: { message: string } | null }>): Promise<number> => {
    const { count, error } = await q; if (error) throw new Error(`bilan/${ctx} : ${error.message}`); return count ?? 0
  }
  const documentsEn = (statuts: string[]) => sb.from('arretes_documents').select('id', { count: 'exact', head: true }).in('statut_traitement', statuts)
  const AUTOMATIQUES = ['a_extraire', 'a_lire']
  const sources = await toutesLesPages<{ departement: string; url: string; echecs_consecutifs: number; dernier_succes_at: string | null }>('bilan/sources', (de, a) =>
    sb.from('arretes_sources').select('departement, url, echecs_consecutifs, dernier_succes_at').eq('actif', true).order('id').range(de, a))
  const documents = await toutesLesPages<{ statut_traitement: string; type_detecte: string | null }>('bilan/documents', (de, a) =>
    sb.from('arretes_documents').select('statut_traitement, type_detecte').gte('decouvert_le', ilYA(7)).order('id').range(de, a))
  const propositions = await toutesLesPages<{ decision: string; usage: Record<string, number> | null }>('bilan/propositions', (de, a) =>
    sb.from('arretes_propositions').select('decision, usage:lecture->usage').is('annulee_le', null).gte('created_at', ilYA(7)).order('id').range(de, a))
  const arretes = await toutesLesPages<{ statut: string }>('bilan/arretes', (de, a) =>
    sb.from('arretes').select('statut').eq('saison', saison).eq('type_arrete', 'prefectoral_general').order('id').range(de, a))
  const synthese = syntheseBilan({
    maintenant, saison, sources, documents,
    propositions: propositions.map(p => ({ decision: p.decision, lecture: { usage: p.usage ?? undefined } })),
    stock: {
      aLire: await nombre('à lire', documentsEn(AUTOMATIQUES)),
      enRetard: await nombre('en retard', documentsEn(AUTOMATIQUES).lt('decouvert_le', ilYA(JOURS_RETARD_LECTURE))),
      enAttente: await nombre('en attente', documentsEn(['en_attente'])),
      enErreur: await nombre('en erreur', documentsEn(['erreur'])),
      // Proposition ni écrite ni tranchée par un humain : en mode observation, toutes celles du robot.
      propositionsATrancher: await nombre('à trancher', sb.from('arretes_propositions').select('id', { count: 'exact', head: true }).is('annulee_le', null).eq('ecrit', false).eq('decide_par', 'robot')),
    },
    couverture: { departements: new Set(sources.map(s => s.departement)).size, signes: arretes.filter(a => a.statut === 'signe').length, projets: arretes.filter(a => a.statut !== 'signe').length },
  })
  const json = JSON.stringify(synthese, null, 2)
  const etat = opt('etat')
  if (etat) { mkdirSync(dirname(etat), { recursive: true }); writeFileSync(etat, json + '\n') }
  if (flag('notifier')) {
    if (env.manta) await notifierManta(env.manta, { type: 'bilan', texte: texteBilan(synthese), donnees: synthese })
    else console.error('webhook Manta non configuré : notification ignorée')
  }
  console.log(json)
}

async function main() {
  if (commande === 'amorcer') return amorcer()
  if (commande === 'notifier') return notifier()
  if (!['collecter', 'lire', 'images-pages', 'lire-claude', 'dossier', 'bilan'].includes(commande)) { console.error(USAGE); process.exit(2) }
  const env = lireEnv()
  if (commande === 'lire-claude') return lireClaude(env)
  if (commande === 'dossier') return dossier(env)
  if (commande === 'bilan') return bilan(env)
  if (commande === 'collecter') {
    const depot = creerDepotSupabase(env.supabaseUrl, env.serviceRoleKey)
    const archive = creerArchiveR2(env.r2)
    // `--sortie-france` : posé par le workflow une fois la sortie hide.me vérifiée en France ; sans lui ni proxy, les .gouv.fr sont écartées (cf. choisirAcces).
    const acces = choisirAcces({ sansProxy: flag('sans-proxy'), sortieFrance: flag('sortie-france'), proxy: env.proxy })
    const http = creerTelechargeur({ proxy: acces.proxy })
    const departements = departementsOpt()
    const echeance = echeanceBudget()
    const stats = await collecter({ depot, archive, http, log }, { departements, echeance, exclureHotes: acces.ecarterGouv ? h => h.endsWith('.gouv.fr') : undefined })
    if (departements?.length && stats.sourcesVisitees === 0) console.error(`Avertissement : aucune source active ne correspond aux départements demandés (${departements.join(', ')})`)
    // `alertes` : ce qui rend ce passage incomplet. Le workflow s'en sert pour finir en échec (visible) au lieu d'un vert trompeur.
    const alertes = alertesCollecte(stats, { gouvEcarteesParChoix: flag('sans-proxy') })
    for (const a of alertes) console.error(`ALERTE : ${a}`)
    console.log(JSON.stringify({ ...stats, alertes }, null, 2)); return
  }
  if (commande === 'lire') {
    const depot = creerDepotSupabase(env.supabaseUrl, env.serviceRoleKey)
    const archive = creerArchiveR2(env.r2)
    const limite = limiteOpt(50)
    const echeance = echeanceBudget()
    const noms = await nomsDepartements(clientSupabase(env))
    const stats = await lireMecaniquement({ depot, archive, outils: outilsPoppler, noms, fichierTemp, log }, { limite, echeance })
    console.log(JSON.stringify(stats, null, 2)); return
  }
  if (commande === 'images-pages') {
    // Rattrapage : images des pages scannées des documents déjà a_lire. JSON seul sur stdout ; une panne par document n'invalide pas le passage.
    const stats = await produireImagesPages({ depot: creerDepotSupabase(env.supabaseUrl, env.serviceRoleKey), archive: creerArchiveR2(env.r2), outils: outilsPoppler, fichierTemp, log: logErr },
      { limite: limiteOpt(200), echeance: echeanceBudget() })
    console.log(JSON.stringify(stats, null, 2)); return
  }
}
main().catch(e => { console.error(e.message); process.exit(1) })
