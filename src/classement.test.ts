import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { classer, extraireMetadonnees, departementDuTexte, departementsDuTexte, garde, ressembleAUnActe } from './classement.ts'

const fx = (f: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}`, import.meta.url), 'utf8'))
const texte54 = fx('54-ap.texte.json').pages.map((p: any) => p.texte).join('\n')
const texte69 = fx('69-fdc.texte.json').pages.map((p: any) => p.texte).join('\n')
const NOMS = { '54': 'Meurthe-et-Moselle', '69': 'Rhône', '50': 'Manche', '59': 'Nord', '36': 'Indre', '28': 'Eure-et-Loir' }

describe('classer', () => {
  it('arrêté annuel signé (54, 69)', () => { expect(classer('', texte54)).toBe('annuel'); expect(classer('', texte69)).toBe('annuel') })
  it('projet en consultation', () => {
    expect(classer('Projet d’arrêté', 'PROJET D’ARRÊTÉ relatif à l’ouverture et à la clôture de la chasse 2027-2028\nConsultation du public du 3 au 23 avril 2027\nArticle 1')).toBe('projet')
  })
  it('modificatif, esod, ponctuel, hors sujet', () => {
    expect(classer('Arrêté modifiant l’arrêté du 12 mai 2026 relatif à la chasse', 'Article 1 : la date de clôture du sanglier est reportée')).toBe('modificatif')
    expect(classer('', 'Arrêté fixant la liste des espèces susceptibles d’occasionner des dégâts (ESOD) dans le département')).toBe('esod')
    expect(classer('', 'Arrêté ordonnant une battue administrative aux sangliers sur la commune de X')).toBe('ponctuel')
    expect(classer('', 'Arrêté portant réglementation de la pêche en eau douce')).toBe('hors_sujet')
  })
  it('modèle vierge ou visa « signé » : projet ; projet signé dans le dispositif : pas projet', () => {
    expect(classer('', 'PROJET D’ARRÊTÉ relatif à la chasse\nConsultation du public\nArticle 1\nFait à ……, le ……\nLe Préfet')).toBe('projet')
    expect(classer('', 'PROJET D’ARRÊTÉ relatif à la chasse, consultation du public\nVU l’arrêté signé le 3 mai 2026\nARRÊTE\nArticle 1')).toBe('projet')
    expect(classer('', 'Arrêté relatif à l’ouverture et à la clôture de la chasse, consultation du public\nVU le code\nARRÊTE\nArticle 1\nLe présent arrêté est signé')).toBe('annuel')
  })
  it('arrêté annuel nommé par sa campagne, sans « ouverture » ni « clôture » (22, 51, 56)', () => {
    const visas = "Vu l'arrêté du 1er août 1986 relatif à divers procédés de chasse, de destruction des animaux nuisibles ;\nVu le plan de chasse ;\nARRÊTE\n"
    expect(classer('', `Arrêté relatif à l'exercice de la chasse dans le département des Côtes-d'Armor\npour la campagne 2026-2027\n${visas}`)).toBe('annuel')
    expect(classer('', `ARRÊTÉ RELATIF À LA PÉRIODE DE CHASSE\npour la campagne 2026 / 2027\n${visas}`)).toBe('annuel')
    expect(classer('', `Arrêté fixant le plan de chasse pour la campagne 2026-2027\n${visas}`)).toBe('ponctuel')
    expect(classer('', `Arrêté portant suspension de la chasse\nVu l'arrêté relatif à la chasse pour la campagne 2026-2027 ;\n`)).toBe('ponctuel')
  })
  it('couverture de recueil : l’arrêté annuel du sommaire l’emporte, pas son modificatif', () => {
    const couverture = 'RECUEIL DES ACTES ADMINISTRATIFS SPÉCIAL\nSommaire\nArrêté préfectoral classant le pigeon ramier sur la liste des espèces susceptibles d\'occasionner des dégâts. (2 pages)\n'
    expect(classer('', `${couverture}Arrêté préfectoral relatif à l'ouverture et à la\nclôture de la chasse pour la campagne 2026-2027. (8 pages)\n`)).toBe('annuel')
    expect(classer('', `${couverture}Arrêté modifiant l'arrêté relatif à l'ouverture et à la clôture de la chasse. (2 pages)\n`)).not.toBe('annuel')
  })
  it('prolongation / prorogation : modificatif', () => {
    expect(classer('', 'Arrêté portant prorogation de la période de chasse du sanglier')).toBe('modificatif')
  })
  it('un acte ponctuel qui vise l’arrêté d’ouverture et de clôture n’est pas l’arrêté annuel', () => {
    const visa = 'VU l’arrêté du 12 mai 2027 relatif à l’ouverture et à la clôture de la chasse pour la campagne 2027-2028\nARRÊTE\nArticle 1'
    expect(classer('', `Arrêté portant suspension de la chasse en raison du risque d’incendie\n${visa}`)).toBe('ponctuel')
    expect(classer('', `Arrêté fixant le plan de chasse du grand gibier\n${visa}`)).toBe('ponctuel')
    expect(classer('', `Arrêté relatif à l’exercice de la chasse pour la campagne 2027-2028\nVU le code de l’environnement\nARRÊTE\nArticle 1 : ouverture générale le 12 septembre, clôture générale le 29 février`)).toBe('annuel')
  })
  it('le mot chasse en passant ne fait pas un acte chasse', () => {
    expect(classer('', 'Arrêté portant interdiction de circulation ; sont exclus les véhicules de la fédération des chasseurs')).toBe('indetermine')
  })
})
describe('ressembleAUnActe', () => {
  it('actes signés, projets, extraits et textes sans autorité visible', () => {
    for (const t of [texte54, texte69, '— ARRETE —', 'PROJET D’ARRÊTÉ relatif à la chasse', '   Extrait de l’Arrêté du 2 juin 2026', 'Article 1 - ouverture générale', 'vu le code de l’environnement', 'La Préfète du Lot']) expect(ressembleAUnActe('', t)).toBe(true)
    expect(ressembleAUnActe('Arrêté du 2 juin 2026', 'sanglier 1er juin')).toBe(true)
  })
  it('formulaire, notice, assurance : pas un acte, même s’ils parlent de dates de chasse', () => {
    expect(ressembleAUnActe('Formulaire-demande-battue-anticipee-26-27', 'Demande de battue anticipée\nOuverture et clôture de la chasse fixées par arrêté préfectoral\nSociété de chasse : ……')).toBe(false)
    expect(ressembleAUnActe('Souscription-assurance-CHIENS', 'Garantie des chiens de chasse\nSaison 2026-2027')).toBe(false)
  })
})
describe('extraireMetadonnees', () => {
  it('numéro et date de signature du 54', () => {
    const m = extraireMetadonnees(texte54)
    expect(m.numero_acte).toBe('2026/DDT/ABER/48')
    // Signature OCR « Nancy,le {6 AVR. 2026 » : jour incertain → null, jamais la date d'un visa.
    expect(m.date_acte === null || m.date_acte >= '2026-04-09').toBe(true)
  })
  it('signature du 54 illisible (« {6 AVR. ») → null ; 69 « Fait, le 2 3 JUIN 2026 » → 2026-06-23', () => {
    expect(extraireMetadonnees(texte54).date_acte).toBeNull(); expect(extraireMetadonnees(texte69).date_acte).toBe('2026-06-23')
    expect(extraireMetadonnees(texte69).numero_acte).toBe('DDT - 2026-A43')
  })
  it('pas de repli sur une date de visa ; signature antérieure à une date de l’en-tête → null', () => {
    expect(extraireMetadonnees('ARRÊTÉ N° 12\nVU le décret du 29 avril 2004').date_acte).toBeNull()
    expect(extraireMetadonnees('ARRÊTÉ N° 12\nVU la consultation du 3 juin 2026\nFait à Nancy, le 12 mai 2026').date_acte).toBeNull()
  })
  it('numéro : au moins un chiffre, point final retiré', () => {
    expect(extraireMetadonnees('Arrêté n° de la préfecture\nn° 2026-12.').numero_acte).toBe('2026-12')
    expect(extraireMetadonnees('ARRÊTÉ N° 12').numero_acte).toBe('12')
  })
  it('date « Fait à Nancy, le 12 mai 2026 » prioritaire', () => {
    expect(extraireMetadonnees('ARRÊTÉ N° 12\nVU le décret du 29 avril 2004\n…\nFait à Nancy, le 12 mai 2026\nLe Préfet').date_acte).toBe('2026-05-12')
  })
})
describe('departementDuTexte + garde', () => {
  it('« La préfète » est reconnue ; un nom de département en début de phrase ne l’est pas', () => {
    const N = { '24': 'Dordogne', '19': 'Corrèze', '46': 'Lot', '59': 'Nord' }
    expect(departementsDuTexte('LA PRÉFÈTE DE LA DORDOGNE\nVu l’avis du préfet de la Corrèze', N)).toEqual(['24', '19'])
    expect(garde({ departementSource: '24', saisonAttendue: '2027-2028' }, 'LA PRÉFÈTE DE LA DORDOGNE\nVu l’avis du préfet de la Corrèze', N)).toEqual({ ok: true })
    expect(departementsDuTexte('PRÉFÈTE DE LA DORDOGNE\nLot n° 3 : parcelles du massif\nNord de la commune', N)).toEqual(['24'])
    expect(departementsDuTexte('PRÉFET\nDU NORD\nArrêté', N)).toEqual(['59'])
    expect(departementsDuTexte('PRÉFECTURE\nLot\nArrêté', N)).toEqual(['46'])
  })
  it('lit le département en tête', () => {
    expect(departementDuTexte(texte54, NOMS)).toBe('54'); expect(departementDuTexte(texte69, NOMS)).toBe('69')
    expect(departementDuTexte('PRÉFET\nDU NORD\nArrêté…', NOMS)).toBe('59')
  })
  it('refuse un PDF d’un autre département (piège 28 → Indre) ; accepte sans indice', () => {
    expect(garde({ departementSource: '28', saisonAttendue: '2026-2027' }, 'PRÉFET DE L’INDRE\nArrêté… campagne 2026-2027', NOMS)).toEqual({ ok: false, motif: expect.stringMatching(/département/) })
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, texte54, NOMS)).toEqual({ ok: true })
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, 'texte sans rien', NOMS)).toEqual({ ok: true })
  })
  it('plusieurs départements (préfet de zone) et élision d’', () => {
    const N = { ...NOMS, '42': 'Loire' }
    expect(departementsDuTexte('PRÉFET D’EURE-ET-LOIR', N)).toEqual(['28'])
    expect(departementsDuTexte('Préfet de la Loire, Préfet du Rhône', N)).toEqual(['42', '69'])
    expect(garde({ departementSource: '69', saisonAttendue: '2026-2027' }, 'Préfet de la Loire,\nPréfet du Rhône', N)).toEqual({ ok: true })
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, 'Préfet de la Loire,\nPréfet du Rhône', N).ok).toBe(false)
  })
  it('saison : une paire à ± 1 suffit (arrêtés visant plusieurs saisons)', () => {
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, 'pour les saisons 2024-2025, 2025-2026 et 2026-2027', NOMS)).toEqual({ ok: true })
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, 'campagne 2023-2024', NOMS).ok).toBe(false)
  })
  it('refuse une saison lointaine, accepte la précédente (prolongation)', () => {
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, 'campagne 2023-2024', NOMS).ok).toBe(false)
    expect(garde({ departementSource: '54', saisonAttendue: '2026-2027' }, 'campagne 2025-2026', NOMS).ok).toBe(true)
  })
})
