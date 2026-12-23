// Étapes 1 et 2 pour un département : téléchargement de l'arrêté publié (vrai téléchargeur), lecture mécanique (vrai code).
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { creerDepotMemoire } from '../src/db.ts'
import { creerTelechargeur } from '../src/http.ts'
import { lireMecaniquement } from '../src/lecture.ts'
import { outilsPoppler } from '../src/pdf.ts'
import { cleArchive } from '../src/r2.ts'
import { archiveDisque, CALENDRIER, NOMS, TRAVAIL } from './commun.ts'

const dep = process.argv[2]; const cible = join(TRAVAIL, 'docs', `${dep}.json`)
if (existsSync(cible)) process.exit(0)
mkdirSync(join(TRAVAIL, 'docs'), { recursive: true })
const d = (Object.values(CALENDRIER.departements) as any[]).find((x: any) => x.code === dep); const url: string = d.arrete.urlSource
const fichierTemp = async (octets: Buffer) => { const dir = mkdtempSync(join(tmpdir(), 'veille-pdf-')); const chemin = join(dir, 'doc.pdf'); writeFileSync(chemin, octets); return { chemin, liberer: () => rmSync(dir, { recursive: true, force: true }) } }
const res: any = { dep, url }
try {
  const rep = await creerTelechargeur({ delaiMinMs: 0, delaiMaxMs: 0 }).telecharger(url)
  res.http = { statut: rep.statut, type: (rep as any).contentType ?? (rep as any).type, octets: rep.octets?.length, erreur: (rep as any).erreur }
  const estPdf = rep.octets?.subarray(0, 5).toString() === '%PDF-'
  res.estPdf = estPdf
  if (estPdf) {
    const depot = creerDepotMemoire(); const archive = archiveDisque()
    const sha = createHash('sha256').update(rep.octets).digest('hex'); const r2_key = cleArchive(CALENDRIER.saison, dep, sha, 'pdf')
    await archive.deposer(r2_key, rep.octets, 'application/pdf')
    await depot.creerDocument({ departement: dep, saison: CALENDRIER.saison, source_id: null, url, titre: null, sha256: sha, r2_key, taille_octets: rep.octets.length })
    const t0 = Date.now()
    res.stats = await lireMecaniquement({ depot, archive, outils: outilsPoppler, noms: NOMS, fichierTemp, log: (l: string) => { (res.journal ??= []).push(l) } } as any, {})
    res.msMecanique = Date.now() - t0
    res.document = depot.etat.documents[0]
  }
} catch (e: any) { res.exception = String(e?.stack ?? e).slice(0, 600) }
writeFileSync(cible, JSON.stringify(res, null, 1))
const doc = res.document
console.log([dep, res.http?.statut, res.estPdf ? 'pdf' : 'pas-pdf', doc?.statut_traitement, doc?.type_detecte, doc?.qualite_texte, doc?.saison, (doc?.erreur ?? res.exception ?? '').slice(0, 90)].join('\t'))
