// Étape 3 pour un département et un passage : lecture par Claude (vrai code du robot), proposition capturée.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { creerDepotMemoire } from '../src/db.ts'
import { chargerConsigne } from '../src/consigne.ts'
import { lireAvecClaude } from '../src/lecture-claude.ts'
import { archiveDisque, lecteurCli, NOMS, TRAVAIL } from './commun.ts'

const [dep, passage] = process.argv.slice(2); const dossier = join(TRAVAIL, 'passages', passage); const cible = join(dossier, `${dep}.json`)
if (existsSync(cible)) process.exit(0)
mkdirSync(dossier, { recursive: true })
if (!existsSync(join(TRAVAIL, 'docs', `${dep}.json`))) process.exit(0)
const prep = JSON.parse(readFileSync(join(TRAVAIL, 'docs', `${dep}.json`), 'utf8'))
if (prep.document?.statut_traitement !== 'a_lire') process.exit(0)
const depot = creerDepotMemoire(); depot.etat.documents.push(structuredClone(prep.document))
const appels: object[] = []; const journal: string[] = []
const t0 = Date.now()
const stats = await lireAvecClaude({ depot, archive: archiveDisque(), lecteur: lecteurCli(appels), consigne: chargerConsigne(), noms: NOMS, log: l => journal.push(l) }, { limite: 1, lectures: +(process.env.ESSAI_LECTURES ?? 1) })
const doc = depot.etat.documents[0]; const p = depot.etat.propositions[0]
writeFileSync(cible, JSON.stringify({ dep, passage, ms: Date.now() - t0, stats, journal, appels, statut: doc.statut_traitement, erreur: doc.erreur, proposition: p ?? null }, null, 1))
console.log([dep, passage, Math.round((Date.now() - t0) / 1000) + 's', doc.statut_traitement, p ? `${p.payload?.periodes?.length ?? '?'} périodes` : '', p ? `c1=${p.c1.ok}` : '', (doc.erreur ?? '').slice(0, 100), appels.length + ' appel(s)'].join('\t'))
