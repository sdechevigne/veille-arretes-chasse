import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { alertesCollecte, aRevoir, collecter, choisirAcces, type StatsCollecte } from './collecte.ts'
import { creerDepotMemoire } from './db.ts'
import { creerArchiveMemoire } from './r2.ts'
import { sha256 } from './empreinte.ts'
import type { Telechargeur } from './types.ts'

const fx = (f: string) => readFileSync(new URL(`./__fixtures__/${f}`, import.meta.url), 'utf8')
const M = 'https://www.manche.gouv.fr'
const PDF_A = Buffer.from('%PDF-1.4 A'); const PDF_B = Buffer.from('%PDF-1.4 B')

function httpTable(table: Record<string, { statut?: number; corps?: Buffer | string }>): Telechargeur & { appels: string[] } {
  const appels: string[] = []
  return { appels, async telecharger(url) {
    appels.push(url); const r = table[url]
    if (!r) return { statut: 404, octets: Buffer.alloc(0), urlFinale: url, contentType: null }
    const octets = Buffer.isBuffer(r.corps) ? r.corps : Buffer.from(r.corps ?? '')
    return { statut: r.statut ?? 200, octets, urlFinale: url, contentType: octets.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' : null }
  } }
}

describe('collecter', () => {
  it('RAA Manche : racine → 2026 → août + septembre → PDF nouveaux archivés, documents créés, santé ok', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 's50', departement: '50', type_source: 'prefecture_raa', url: `${M}/Publications/Recueil-des-actes-administratifs`, actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const table: Record<string, any> = {
      [`${M}/Publications/Recueil-des-actes-administratifs`]: { corps: fx('manche-raa-racine.html') },
      [`${M}/Publications/Recueil-des-actes-administratifs/2026`]: { corps: fx('manche-raa-2026.html') },
      [`${M}/Publications/Recueil-des-actes-administratifs/2026/(offset)/10`]: { corps: '<html></html>' },
      [`${M}/Publications/Recueil-des-actes-administratifs/2026/10.-Aout`]: { corps: '<html><a class="fr-link" href="/contenu/telechargement/1/1/file/a.pdf">Télécharger RAA 1 PDF - 1 Mb - 01/08/2026</a></html>' },
      [`${M}/Publications/Recueil-des-actes-administratifs/2026/11.-Septembre`]: { corps: fx('manche-raa-2026-septembre.html') },
      [`${M}/contenu/telechargement/1/1/file/a.pdf`]: { corps: PDF_A },
    }
    // tous les PDF de septembre renvoient le même contenu B → 1 seul document (empreinte), les autres ignorés
    for (const u of fx('manche-raa-2026-septembre.html').matchAll(/href="(\/contenu\/telechargement\/[^"]+)"/g)) table[new URL(u[1], M).href] = { corps: PDF_B }
    const http = httpTable(table)
    const stats = await collecter({ depot, archive, http, now: () => new Date('2026-09-14') })
    expect(stats.sourcesVisitees).toBe(1); expect(stats.sourcesEnEchec).toBe(0)
    expect(stats.pdfNouveaux).toBe(2); expect(stats.pdfIgnores).toBe(stats.pdfVus - 2)
    expect(depot.etat.documents.map(d => d.sha256).sort()).toEqual([sha256(PDF_A), sha256(PDF_B)].sort())
    const doc = depot.etat.documents.find(d => d.sha256 === sha256(PDF_B))!
    expect(doc.departement).toBe('50'); expect(doc.saison).toBe('2026-2027'); expect(doc.titre).toMatch(/RAA spécial 50-2026-/)
    expect(doc.r2_key).toBe(`arretes/2026-2027/50/${sha256(PDF_B)}.pdf`); expect(archive.objets.has(doc.r2_key)).toBe(true)
    expect(depot.etat.sources[0].echecs_consecutifs).toBe(0); expect(depot.etat.sources[0].verifiee_le).not.toBeNull()
    expect(http.appels.some(u => u.includes('/2025'))).toBe(false)
  })
  it('RAA : la pagination d\'une page d\'année sans PDF est suivie (mois en page 2)', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 's50', departement: '50', type_source: 'prefecture_raa', url: 'https://x/raa', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({
      'https://x/raa': { corps: '<html><a class="fr-card__link" href="/raa/2026">2026</a></html>' },
      'https://x/raa/2026': { corps: '<html><a class="fr-card__link" href="/raa/2026/10.-Aout">Août</a><a class="fr-pagination__link" href="/raa/2026/(offset)/10">2</a></html>' },
      'https://x/raa/2026/(offset)/10': { corps: '<html><a class="fr-card__link" href="/raa/2026/11.-Septembre">Septembre</a></html>' },
      'https://x/raa/2026/10.-Aout': { corps: '<html></html>' },
      'https://x/raa/2026/11.-Septembre': { corps: '<html><a class="fr-link" href="/dl/s.pdf">Télécharger RAA septembre PDF - 1 Mb - 01/09/2026</a></html>' },
      'https://x/dl/s.pdf': { corps: PDF_B },
    })
    const stats = await collecter({ depot, archive, http, now: () => new Date('2026-09-14') })
    expect(http.appels).toContain('https://x/raa/2026/11.-Septembre')
    expect(stats.pdfNouveaux).toBe(1); expect(stats.sourcesEnEchec).toBe(0)
    expect((depot.etat.sources[0] as any).dernier_statut).toBe('ok')
  })
  it('même contenu sous deux URL dans un même passage : un seul document, pas d\'erreur', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 's', departement: '24', type_source: 'prefecture_chasse', url: 'https://x/p', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({
      'https://x/p': { corps: '<html><a class="fr-link" href="/a.pdf">A PDF</a><a class="fr-link" href="/b.pdf">B PDF</a></html>' },
      'https://x/a.pdf': { corps: PDF_A }, 'https://x/b.pdf': { corps: PDF_A },
    })
    const stats = await collecter({ depot, archive, http })
    expect(depot.etat.documents).toHaveLength(1); expect(stats.pdfNouveaux).toBe(1); expect(stats.pdfIgnores).toBe(1); expect(stats.erreurs).toEqual([])
  })
  it('deuxième passage : URL vues récemment non retéléchargées, aucun nouveau document', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 's1', departement: '24', type_source: 'federation', url: 'https://fdc24/a.pdf', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({ 'https://fdc24/a.pdf': { corps: PDF_A } })
    await collecter({ depot, archive, http }); const s2 = await collecter({ depot, archive, http })
    expect(depot.etat.documents).toHaveLength(1); expect(s2.pdfNouveaux).toBe(0)
  })
  it('PDF déjà archivé : jamais retéléchargé à chaque passage, même des mois plus tard ; revu une fois par cycle de 30 jours', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 's', departement: '24', type_source: 'prefecture_chasse', url: 'https://x/p', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({ 'https://x/p': { corps: '<html><a class="fr-link" href="/a.pdf">Arrêté PDF</a></html>' }, 'https://x/a.pdf': { corps: PDF_A } })
    const jour = (n: number) => new Date(Date.UTC(2027, 0, 1) + n * 86400e3)
    const telechargements = () => http.appels.filter(u => u === 'https://x/a.pdf').length
    for (let n = 0; n < 90; n++) {
      depot.etat.sources[0].verifiee_le = n ? jour(n - 1).toISOString() : null
      await collecter({ depot, archive, http, now: () => jour(n) })
    }
    // 90 passages quotidiens : la découverte, puis une revisite par cycle de 30 jours (3 au plus), au lieu de 90 téléchargements.
    expect(telechargements()).toBeGreaterThanOrEqual(3); expect(telechargements()).toBeLessThanOrEqual(4)
    expect(depot.etat.documents).toHaveLength(1)
  })
  it('aRevoir : dû une fois par cycle, quel que soit le rythme des passages ; jamais sans visite précédente', () => {
    const t = (n: number) => new Date(Date.UTC(2027, 0, 1) + n * 86400e3)
    expect(aRevoir('https://x/a.pdf', null, t(0), 30)).toBe(false)
    // Passages hebdomadaires sur 30 semaines : 7 échéances de 30 jours tombent dans l'intervalle, chacune vue une seule fois.
    const dus = Array.from({ length: 30 }, (_, i) => aRevoir('https://x/a.pdf', t(7 * i), t(7 * (i + 1)), 30)).filter(Boolean).length
    expect(dus).toBe(7)
  })
  it('contenu remplacé sous la même adresse : vu à la revisite, nouveau document', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 's', departement: '24', type_source: 'prefecture_chasse', url: 'https://x/p', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const table: Record<string, any> = { 'https://x/p': { corps: '<html><a class="fr-link" href="/a.pdf">Arrêté PDF</a></html>' }, 'https://x/a.pdf': { corps: PDF_A } }
    await collecter({ depot, archive, http: httpTable(table), now: () => new Date('2027-01-01') })
    table['https://x/a.pdf'] = { corps: PDF_B }
    depot.etat.sources[0].verifiee_le = '2027-01-01T00:00:00Z'
    await collecter({ depot, archive, http: httpTable(table), now: () => new Date('2027-02-15') })
    expect(depot.etat.documents.map(d => d.url)).toEqual(['https://x/a.pdf', 'https://x/a.pdf']); expect(new Set(depot.etat.documents.map(d => d.sha256)).size).toBe(2)
  })
  it('page de fédération qui répond sans proposer de PDF (hors saison) : pas une panne', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 'f', departement: '24', type_source: 'federation', url: 'https://fdc24/reglementation', actif: true, verifiee_le: null, echecs_consecutifs: 2 })
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http: httpTable({ 'https://fdc24/reglementation': { corps: '<html><p>Les dates de la prochaine saison seront publiées ici.</p></html>' } }) })
    expect(stats.sourcesEnEchec).toBe(0); expect(depot.etat.sources[0].echecs_consecutifs).toBe(0); expect((depot.etat.sources[0] as any).dernier_statut).toBe('aucun_pdf')
  })
  it('RAA après une interruption : les mois manqués depuis la dernière visite réussie sont rattrapés', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 's', departement: '50', type_source: 'prefecture_raa', url: 'https://x/raa', actif: true, verifiee_le: '2026-10-14T06:00:00Z', echecs_consecutifs: 9 })
    const mois = ['10.-Octobre', '11.-Novembre', '12.-Decembre']
    const http = httpTable({
      'https://x/raa': { corps: '<html><a class="fr-card__link" href="/raa/2026">2026</a><a class="fr-card__link" href="/raa/2027">2027</a><a class="fr-card__link" href="/raa/2025">2025</a></html>' },
      'https://x/raa/2026': { corps: `<html>${['09.-Septembre', ...mois].map(m => `<a class="fr-card__link" href="/raa/2026/${m}">${m}</a>`).join('')}</html>` },
      'https://x/raa/2027': { corps: '<html><a class="fr-card__link" href="/raa/2027/01.-Janvier">Janvier</a></html>' },
    })
    await collecter({ depot, archive: creerArchiveMemoire(), http, now: () => new Date('2027-01-20') })
    for (const m of mois) expect(http.appels).toContain(`https://x/raa/2026/${m}`)
    expect(http.appels).toContain('https://x/raa/2027/01.-Janvier')
    expect(http.appels).not.toContain('https://x/raa/2026/09.-Septembre'); expect(http.appels).not.toContain('https://x/raa/2025')
  })
  it('source en 404 : santé http_404, échecs +1, les autres sources continuent', async () => {
    const depot = creerDepotMemoire(); const archive = creerArchiveMemoire()
    depot.etat.sources.push({ id: 'a', departement: '08', type_source: 'prefecture_chasse', url: 'https://x/absente', actif: true, verifiee_le: null, echecs_consecutifs: 2 },
                            { id: 'b', departement: '24', type_source: 'federation', url: 'https://fdc24/a.pdf', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const stats = await collecter({ depot, archive, http: httpTable({ 'https://fdc24/a.pdf': { corps: PDF_A } }) })
    expect(stats.sourcesEnEchec).toBe(1); expect(depot.etat.sources[0].echecs_consecutifs).toBe(3); expect((depot.etat.sources[0] as any).dernier_statut).toBe('http_404')
    expect(depot.etat.documents).toHaveLength(1)
  })
  it('page 200 sans aucun lien utile : structure_changee', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 'a', departement: '08', type_source: 'prefecture_raa', url: 'https://x/raa', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    await collecter({ depot, archive: creerArchiveMemoire(), http: httpTable({ 'https://x/raa': { corps: '<html><p>maintenance</p></html>' } }) })
    expect((depot.etat.sources[0] as any).dernier_statut).toBe('structure_changee')
  })
  it('filtre par départements', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 'a', departement: '08', type_source: 'federation', url: 'https://a/a.pdf', actif: true, verifiee_le: null, echecs_consecutifs: 0 },
                            { id: 'b', departement: '24', type_source: 'federation', url: 'https://b/b.pdf', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({ 'https://a/a.pdf': { corps: PDF_A }, 'https://b/b.pdf': { corps: PDF_B } })
    await collecter({ depot, archive: creerArchiveMemoire(), http }, { departements: ['24'] })
    expect(http.appels).toEqual(['https://b/b.pdf'])
  })
  it('RAA : racine → mois en 200 sans PDF (début de mois) : santé ok, 0 nouveau', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 's', departement: '50', type_source: 'prefecture_raa', url: 'https://x/raa', actif: true, verifiee_le: null, echecs_consecutifs: 1 })
    const http = httpTable({
      'https://x/raa': { corps: '<html><a class="fr-card__link" href="/raa/2026">2026</a></html>' },
      'https://x/raa/2026': { corps: '<html><a class="fr-card__link" href="/raa/2026/11.-Septembre">Septembre</a></html>' },
      'https://x/raa/2026/11.-Septembre': { corps: '<html><p>Aucun document ce mois-ci</p></html>' },
    })
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http, now: () => new Date('2026-09-02') })
    expect((depot.etat.sources[0] as any).dernier_statut).toBe('ok'); expect(depot.etat.sources[0].echecs_consecutifs).toBe(0)
    expect(stats.pdfNouveaux).toBe(0); expect(stats.sourcesEnEchec).toBe(0)
  })
  it('RAA : racine avec sous-page suivie en 404 et aucun PDF : aucun_pdf', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 's', departement: '50', type_source: 'prefecture_raa', url: 'https://x/raa', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({ 'https://x/raa': { corps: '<html><a class="fr-card__link" href="/raa/2026">2026</a></html>' } })
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http, now: () => new Date('2026-09-02') })
    expect((depot.etat.sources[0] as any).dernier_statut).toBe('aucun_pdf'); expect(stats.sourcesEnEchec).toBe(1)
    expect(stats.erreurs.some(e => e.includes('/raa/2026'))).toBe(true)
  })
  it('page source avec erreur curl (statut 0 ou erreur) : erreur_reseau ; compté une seule fois si la mise à jour lève', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 'a', departement: '08', type_source: 'federation', url: 'https://x/a', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http: Telechargeur = { async telecharger(url) { return { statut: 200, octets: Buffer.alloc(0), urlFinale: url, contentType: null, erreur: 'taille 99 > max 1' } } }
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http })
    expect((depot.etat.sources[0] as any).dernier_statut).toBe('erreur_reseau'); expect(stats.sourcesEnEchec).toBe(1)
    const depotCasse = { ...depot, async majSanteSource() { throw new Error('base indisponible') } }
    const s2 = await collecter({ depot: depotCasse, archive: creerArchiveMemoire(), http: httpTable({ 'https://x/a': { statut: 500 } }) })
    expect(s2.sourcesEnEchec).toBe(1)
  })
  it('plafond de pages par source : parcours interrompu et consigné', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 's', departement: '50', type_source: 'prefecture_raa', url: 'https://x/raa', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({
      'https://x/raa': { corps: '<html><a class="fr-card__link" href="/raa/2026">2026</a></html>' },
      'https://x/raa/2026': { corps: '<html><a class="fr-card__link" href="/raa/2026/10.-Aout">Août</a><a class="fr-card__link" href="/raa/2026/11.-Septembre">Septembre</a></html>' },
      'https://x/raa/2026/10.-Aout': { corps: '<html><p>vide</p></html>' },
      'https://x/raa/2026/11.-Septembre': { corps: '<html><p>vide</p></html>' },
    })
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http, now: () => new Date('2026-09-14') }, { maxPagesParSource: 2 })
    expect(http.appels).toEqual(['https://x/raa', 'https://x/raa/2026'])
    expect(stats.erreurs.some(e => e.includes('plafond de 2 pages'))).toBe(true)
  })
  it('échéance déjà passée : aucune source visitée, arrêt précoce', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 'a', departement: '08', type_source: 'federation', url: 'https://a/a.pdf', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({ 'https://a/a.pdf': { corps: PDF_A } })
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http, now: () => new Date('2026-09-14T10:00:00Z') }, { echeance: new Date('2026-09-14T09:00:00Z') })
    expect(stats.sourcesVisitees).toBe(0); expect(stats.arretPrecoce).toBe(true); expect(http.appels).toEqual([])
    expect(depot.etat.sources[0].verifiee_le).toBeNull(); expect(depot.etat.documents).toHaveLength(0)
  })
  it('sans échéance : arretPrecoce reste faux', async () => {
    const stats = await collecter({ depot: creerDepotMemoire(), archive: creerArchiveMemoire(), http: httpTable({}) })
    expect(stats.arretPrecoce).toBe(false); expect(stats.sourcesEcartees).toBe(0)
  })
  it('exclureHotes : la source .gouv.fr est écartée (non visitée), la fédération visitée', async () => {
    const depot = creerDepotMemoire()
    depot.etat.sources.push({ id: 'a', departement: '24', type_source: 'prefecture_chasse', url: 'https://www.dordogne.gouv.fr/chasse', actif: true, verifiee_le: null, echecs_consecutifs: 0 },
                            { id: 'b', departement: '24', type_source: 'federation', url: 'https://fdc24.com/a.pdf', actif: true, verifiee_le: null, echecs_consecutifs: 0 })
    const http = httpTable({ 'https://fdc24.com/a.pdf': { corps: PDF_A }, 'https://www.dordogne.gouv.fr/chasse': { corps: '<html></html>' } })
    const stats = await collecter({ depot, archive: creerArchiveMemoire(), http }, { exclureHotes: h => h.endsWith('.gouv.fr') })
    expect(stats.sourcesEcartees).toBe(1); expect(stats.sourcesVisitees).toBe(1)
    expect(http.appels).toEqual(['https://fdc24.com/a.pdf']); expect(depot.etat.sources[0].verifiee_le).toBeNull()
  })
})

describe('choisirAcces (--sans-proxy / --sortie-france)', () => {
  it('ni proxy ni sortie France : les .gouv.fr sont écartées, trafic direct', () => {
    expect(choisirAcces({ sansProxy: false, sortieFrance: false })).toEqual({ proxy: undefined, ecarterGouv: true })
  })
  it('proxy seul : utilisé, rien écarté (secours)', () => {
    expect(choisirAcces({ sansProxy: false, sortieFrance: false, proxy: 'http://p:1' })).toEqual({ proxy: 'http://p:1', ecarterGouv: false })
  })
  it('--sortie-france sans proxy : les .gouv.fr ne sont plus écartées', () => {
    expect(choisirAcces({ sansProxy: false, sortieFrance: true })).toEqual({ proxy: undefined, ecarterGouv: false })
  })
  it('--sortie-france avec proxy : trafic direct par la sortie France, proxy ignoré', () => {
    expect(choisirAcces({ sansProxy: false, sortieFrance: true, proxy: 'http://p:1' })).toEqual({ proxy: undefined, ecarterGouv: false })
  })
  it('--sans-proxy explicite reste prioritaire, même avec --sortie-france', () => {
    expect(choisirAcces({ sansProxy: true, sortieFrance: true, proxy: 'http://p:1' })).toEqual({ proxy: undefined, ecarterGouv: true })
  })
})

describe('alertesCollecte', () => {
  const stats = (o: Partial<StatsCollecte> = {}): StatsCollecte => ({ sourcesVisitees: 139, sourcesEnEchec: 4, pagesLues: 300, pdfVus: 900, pdfNouveaux: 12, pdfIgnores: 888, sourcesEcartees: 0, arretPrecoce: false, erreurs: [], ...o })
  it('passage complet : aucune alerte', () => { expect(alertesCollecte(stats(), { gouvEcarteesParChoix: false })).toEqual([]) })
  it('pas d’accès français : les préfectures écartées sont une alerte, sauf si c’est un choix (--sans-proxy)', () => {
    const s = stats({ sourcesVisitees: 44, sourcesEcartees: 99 })
    expect(alertesCollecte(s, { gouvEcarteesParChoix: false })).toEqual(["99 source(s) de préfecture non visitée(s) : pas d'accès français"])
    expect(alertesCollecte(s, { gouvEcarteesParChoix: true })).toEqual([])
  })
  it('majorité de sources en échec, ou budget épuisé', () => {
    expect(alertesCollecte(stats({ sourcesEnEchec: 90, arretPrecoce: true }), { gouvEcarteesParChoix: false })).toEqual([
      '90 source(s) en échec sur 139 visitée(s)', "collecte interrompue par son budget de temps : toutes les sources n'ont pas été visitées"])
  })
})
