import { describe, it, expect } from 'vitest'
import { syntheseBilan, texteBilan, type EntreeBilan } from './bilan.ts'

const MAINTENANT = new Date('2027-05-17T05:30:00Z')
const recent = '2027-05-16T06:00:00Z'; const ancien = '2027-03-01T06:00:00Z'
const source = (o: Partial<EntreeBilan['sources'][number]> = {}) => ({ echecs_consecutifs: 0, dernier_succes_at: recent, url: 'https://www.exemple.fr/arretes/', ...o })
const entree = (o: Partial<EntreeBilan> = {}): EntreeBilan => ({
  maintenant: MAINTENANT, saison: '2027-2028',
  sources: [...Array.from({ length: 18 }, () => source()), source({ echecs_consecutifs: 4 }), source({ dernier_succes_at: ancien })],
  documents: [
    { statut_traitement: 'propose', type_detecte: 'annuel' },
    { statut_traitement: 'ignore', type_detecte: null },
    { statut_traitement: 'propose', type_detecte: 'annuel' },
  ],
  propositions: [
    { decision: 'publie', lecture: { usage: { input: 1000, output: 200, cache_creation: 50, cache_read: 10 } } },
    { decision: 'en_attente', lecture: { usage: { input: 500, output: 100, cache_creation: 0, cache_read: 0 } } },
    { decision: 'publie', lecture: null },
    { decision: 'publie_note', lecture: { usage: { input: 7 } } },
  ],
  stock: { aLire: 2, enRetard: 0, enAttente: 5, enErreur: 0, propositionsATrancher: 3 },
  couverture: { departements: 95, signes: 40, projets: 12 },
  ...o,
})

describe('syntheseBilan', () => {
  const s = syntheseBilan(entree())

  it('compte la semaine, les stocks, les sources et la couverture de la saison', () => {
    expect(s).toEqual({
      genereLe: '2027-05-17T05:30:00.000Z', periodeJours: 7, saison: '2027-2028', alertes: [],
      sources: { actives: 20, enPanne: 1, muettes: 1, fichiersDirects: 0 },
      documents7j: { total: 3, parStatut: { propose: 2, ignore: 1 }, parType: { annuel: 2, non_detecte: 1 } },
      propositions7j: { total: 4, parDecision: { publie: 2, en_attente: 1, publie_note: 1 } },
      tokens7j: { input: 1507, output: 300, cache_creation: 50, cache_read: 10 },
      stock: { aLire: 2, enRetard: 0, enAttente: 5, enErreur: 0, propositionsATrancher: 3 },
      couverture: { departements: 95, signes: 40, projets: 12, sansArrete: 43 },
    })
  })

  it('ne contient que des comptes (fichier commité dans un dépôt public)', () => {
    expect(JSON.stringify(s)).not.toMatch(/https?:/)
  })

  it('texte de notification : une phrase par sujet, sans alerte quand tout va bien', () => {
    expect(texteBilan(s)).toBe([
      'Veille arrêtés, bilan de la semaine (saison 2027-2028) : 3 document(s) découvert(s), 4 proposition(s).',
      'Arrêtés annuels : 40 signé(s), 12 en projet, 43 département(s) sans arrêté sur 95.',
      'À faire : 3 proposition(s) à trancher, 5 document(s) à traiter à la main.',
      'Sources : 1 en panne, 1 muette(s) sur 20.',
    ].join('\n'))
  })
})

describe('alertes du bilan', () => {
  it('collecte muette : les sources ne sont plus visitées (cas de l’accès français perdu)', () => {
    const muettes = Array.from({ length: 95 }, () => source({ dernier_succes_at: ancien })).concat(Array.from({ length: 44 }, () => source()))
    const s = syntheseBilan(entree({ sources: muettes }))
    expect(s.sources).toEqual({ actives: 139, enPanne: 0, muettes: 95, fichiersDirects: 0 })
    expect(s.alertes).toEqual(['95 source(s) sur 139 sans visite réussie depuis plus de 14 jours : la collecte ne passe plus (accès français ?)'])
    expect(texteBilan(s).startsWith('ALERTE : 95 source(s) sur 139')).toBe(true)
  })
  it('source jamais visitée : muette', () => {
    expect(syntheseBilan(entree({ sources: [source({ dernier_succes_at: null })] })).sources.muettes).toBe(1)
  })
  it('semaine sans document : alerte en campagne (mars à août), pas en hiver', () => {
    expect(syntheseBilan(entree({ documents: [] })).alertes).toEqual(['aucun document découvert en 7 jours, en pleine campagne'])
    expect(syntheseBilan(entree({ documents: [], maintenant: new Date('2027-12-20T05:30:00Z'), sources: [] })).alertes).toEqual([])
  })
  it('sources qui pointent vers un fichier PDF fixe : elles ne verront jamais l’arrêté suivant', () => {
    const s = syntheseBilan(entree({ sources: [source(), source({ url: 'https://fdc24.fr/wp-content/uploads/2026/06/AP.pdf' })] }))
    expect(s.sources.fichiersDirects).toBe(1)
    expect(s.alertes).toEqual(["1 source(s) pointent vers un fichier PDF fixe et ne verront jamais l'arrêté suivant : y mettre la page qui publie les arrêtés"])
  })
  it('lecture arrêtée et erreurs définitives', () => {
    const s = syntheseBilan(entree({ stock: { aLire: 12, enRetard: 9, enAttente: 0, enErreur: 2, propositionsATrancher: 0 } }))
    expect(s.alertes).toEqual(['9 document(s) attendent leur lecture depuis plus de 7 jours : la lecture ne tourne plus', '2 document(s) en erreur définitive, à reprendre à la main'])
  })
})
