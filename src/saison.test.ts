import { describe, it, expect } from 'vitest'
import { saisonDepuisTexte, saisonDeCampagne, saisonsDepuisTexte } from './saison.ts'

describe('saison', () => {
  it('saison de campagne : bascule au 1er avril (projets et arrêtés paraissent avant le 1er juillet)', () => {
    expect(saisonDeCampagne(new Date('2027-03-31T12:00:00Z'))).toBe('2026-2027')
    expect(saisonDeCampagne(new Date('2027-04-01T00:00:00Z'))).toBe('2027-2028')
    expect(saisonDeCampagne(new Date('2027-06-15T12:00:00Z'))).toBe('2027-2028')
    expect(saisonDeCampagne(new Date('2028-01-10T12:00:00Z'))).toBe('2027-2028')
  })
  it('lit la saison citée dans un texte, quel que soit le séparateur', () => {
    expect(saisonDepuisTexte('campagne 2026-2027 dans le département')).toBe('2026-2027')
    expect(saisonDepuisTexte('campagne 2026/2027')).toBe('2026-2027')
    expect(saisonDepuisTexte('saison 2026 – 2027')).toBe('2026-2027')
    expect(saisonDepuisTexte('ap_2027_2028_signe')).toBe('2027-2028')
    expect(saisonDepuisTexte('AP_ouverture_cloture_2027-2028')).toBe('2027-2028')
    expect(saisonDepuisTexte('AP chasse 2027-28')).toBe('2027-2028')
    expect(saisonDepuisTexte('AP chasse 2027 2028')).toBe('2027-2028')
    expect(saisonDepuisTexte('arrêté du 12 mai 2026 sans saison')).toBeNull()
  })
  it("ne prend pas un numéro d'acte ni une date pour une saison", () => {
    expect(saisonDepuisTexte('arrêté n° 2026-2027-0012')).toBeNull()
    expect(saisonDepuisTexte('acte 24-2026-2027')).toBeNull()
    expect(saisonDepuisTexte('RAA 2026-05 du 12/05/2026')).toBeNull()
    expect(saisonDepuisTexte('du 15 août 2026 au 28 février 2027')).toBeNull()
    expect(saisonDepuisTexte('le 20 décembre 2026 27 chasseurs')).toBeNull()
  })
  it('saisonsDepuisTexte : toutes les paires consécutives, sans doublon', () => {
    expect(saisonsDepuisTexte('2024-2025, 2025-2026 et 2026-2027 ; période 2020-2026 ; 2025-2026')).toEqual(['2024-2025', '2025-2026', '2026-2027'])
  })
})
