import { describe, it, expect } from 'vitest'
import { accorderLectures } from './accord.ts'
import type { LectureClaude, PeriodeLue } from './types.ts'

const p = (espece: string, ouverture: string, fermeture: string, citation = 'c'): PeriodeLue => ({
  espece_code: espece, sous_type: null, date_ouverture: ouverture, date_fermeture: fermeture, mode_chasse: 'tous_modes',
  restriction_dates: null, source_article: '1', preuve: { article: '1', citation, page: 1, annee_deduite: false, extraits: [] },
})
const lecture = (periodes: PeriodeLue[], acte: Partial<LectureClaude['acte']> = {}): LectureClaude => ({
  acte: { numero: null, date: '2026-05-20', objet: 'o', signe: true, departement_lu: null, saison_lue: null, ...acte },
  periodes, suppressions: [], notes: '', pages_illisibles: [],
})
const SANGLIER = p('sanglier', '2026-06-01', '2027-02-28'), LIEVRE = p('lievre', '2026-09-20', '2026-12-06')

describe('accorderLectures', () => {
  it('trois lectures identiques : tout est unanime, rien d’isolé', () => {
    const a = accorderLectures([lecture([SANGLIER, LIEVRE]), lecture([LIEVRE, SANGLIER]), lecture([SANGLIER, LIEVRE])])
    expect(a).toMatchObject({ unanimes: 2, majoritaires: 0, isolees: [] })
    expect(a.sortie.periodes).toHaveLength(2)
  })
  it('retient une période oubliée par une lecture sur trois, écarte une date vue une seule fois', () => {
    const autreDate = p('lievre', '2026-09-27', '2026-12-06')
    const a = accorderLectures([lecture([SANGLIER, autreDate]), lecture([SANGLIER, LIEVRE]), lecture([LIEVRE])])
    expect(a.sortie.periodes.map(x => x.espece_code).sort()).toEqual(['lievre', 'sanglier'])
    expect(a.sortie.periodes.find(x => x.espece_code === 'lievre')!.date_ouverture).toBe('2026-09-20')
    expect(a).toMatchObject({ unanimes: 0, majoritaires: 2 })
    expect(a.isolees).toEqual(['lievre tous_modes 2026-09-27→2026-12-06 (1 lecture sur 3)'])
  })
  it('deux lectures : il faut les deux', () => {
    const a = accorderLectures([lecture([SANGLIER, LIEVRE]), lecture([SANGLIER])])
    expect(a.sortie.periodes).toEqual([SANGLIER])
    expect(a.isolees).toHaveLength(1)
  })
  it('préfère la lecture dont la preuve tient', () => {
    const bonne = p('sanglier', '2026-06-01', '2027-02-28', 'bonne')
    const a = accorderLectures([lecture([SANGLIER]), lecture([bonne]), lecture([SANGLIER])], x => x.preuve.citation === 'bonne')
    expect(a.sortie.periodes).toEqual([bonne])
  })
  it('acte : la date de signature la plus fréquente l’emporte', () => {
    const a = accorderLectures([lecture([SANGLIER], { date: null, signe: false }), lecture([SANGLIER]), lecture([SANGLIER])])
    expect(a.sortie.acte).toMatchObject({ date: '2026-05-20', signe: true })
  })
  it('une seule lecture : rendue telle quelle', () => {
    const a = accorderLectures([lecture([SANGLIER, LIEVRE])])
    expect(a.sortie.periodes).toEqual([SANGLIER, LIEVRE])
    expect(a.isolees).toEqual([])
  })
})
