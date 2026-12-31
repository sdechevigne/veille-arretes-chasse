// Classement d'un document par motifs textuels, métadonnées d'en-tête, garde département / saison.
import { sansAccents as sansAccentsBrut } from './texte.ts'
import { parleDeChasse } from './lexique.ts'
import { saisonsDepuisTexte } from './saison.ts'
import type { TypeDetecte } from './types.ts'

const MOIS: Record<string, string> = { janvier: '01', fevrier: '02', mars: '03', avril: '04', mai: '05', juin: '06', juillet: '07', aout: '08', septembre: '09', octobre: '10', novembre: '11', decembre: '12' }
// Abréviations de mois fréquentes dans les blocs de signature (« 6 AVR. 2026 »).
const MOIS_ABREGES: Record<string, string> = { janv: '01', fevr: '02', avr: '04', juil: '07', sept: '09', oct: '10', nov: '11', dec: '12' }
// Sans accents, apostrophes typographiques ramenées à « ' » (l’arrêté OCR/PDF utilise ’).
const sansAccents = (s: string) => sansAccentsBrut(s).replace(/[’‘´`]/g, "'")
const tete = (texte: string, n = 40) => texte.split('\n').map(l => l.trim()).filter(Boolean).slice(0, n).join('\n')

// Bloc de signature : « Fait à Nancy, le 12 mai 2026 ». L'OCR écrit aussi « Nancy,le », « Fait, le » (lieu absent) ; la ligne commence par « Fait ».
const DEBUT_SIGNATURE = String.raw`^[ \t]*fait(?: a [^\n,]{2,60})?[ \t]*,?[ \t]*le\s+`
const RE_BLOC_SIGNE = new RegExp(DEBUT_SIGNATURE + String.raw`[^\d\n]{0,2}\d`, 'm')
// Le dispositif commence à la ligne « ARRÊTE » seule : un « signé » dans les visas (qui citent d'autres actes) ne compte pas.
const RE_DISPOSITIF = /^[ \t]*arrete[ \t]*:?[ \t]*$/m

const RE_ANNUEL = [/ouverture/, /cloture|fermeture/, /chasse/]
// Arrêté annuel nommé par sa campagne, sans les mots « ouverture » et « clôture » : « relatif à l'exercice de la chasse pour la
// campagne 2026-2027 », « relatif à la période de chasse pour la campagne 2026 / 2027 ».
const RE_CAMPAGNE = /(?:campagne|saison)(?:\s+cynegetique|\s+de\s+chasse)?\s+20\d\d\s*[-/]\s*20\d\d/
// Couverture d'un recueil : l'en-tête est un sommaire de plusieurs actes. L'arrêté annuel qui s'y trouve l'emporte sur ses voisins.
const RE_RECUEIL = /recueil\s+des\s+actes\s+administratifs/
const RE_ANNUEL_AU_SOMMAIRE = /arrete[^.]{0,200}?ouverture[^.]{0,120}?(?:cloture|fermeture)[^.]{0,120}?chasse/g
const RE_MODIFIE = /modifi|prolongation|prorogation/
const RE_PONCTUEL = /battue administrative|destruction|chasse particuliere|restriction|suspension|incendie|peste porcine|louveterie|tir de nuit|tirs? de defense|plan de chasse/

export function classer(titre: string, texte: string): TypeDetecte {
  const t = sansAccents(`${titre}\n${tete(texte)}`).toLowerCase(); const tout = sansAccents(texte).toLowerCase()
  // Objet de l'acte = titre + lignes avant le premier « VU » : les visas citent d'autres arrêtés (« modifiant l'arrêté… », « animaux nuisibles »).
  const objet = t.split(/^\s*(?:vu|considerant)\b/m)[0]
  if (!parleDeChasse(`${titre}\n${texte}`)) return 'hors_sujet'
  const dispositif = RE_DISPOSITIF.exec(tout)
  const signe = RE_BLOC_SIGNE.test(tout) || (dispositif !== null && /\bsigne\b/.test(tout.slice(dispositif.index)))
  if (RE_RECUEIL.test(objet) && [...objet.matchAll(RE_ANNUEL_AU_SOMMAIRE)].some(m => !RE_MODIFIE.test(m[0]))) return 'annuel'
  if (/projet d'?arrete|consultation du public|participation du public/.test(objet) && !signe) return 'projet'
  if (/modifiant l'?arrete|portant modification|arrete modificatif|prolongation|prorogation/.test(objet)) return 'modificatif'
  if (/susceptibles d'?occasionner des degats|\besod\b|nuisibles/.test(objet)) return 'esod'
  // L'objet décide d'abord : un acte ponctuel qui vise l'arrêté d'ouverture (« Vu l'arrêté relatif à l'ouverture et à la clôture… »)
  // n'est pas l'arrêté annuel. Le reste de l'en-tête ne sert que si l'objet ne dit rien.
  for (const zone of [objet, t]) {
    if (RE_ANNUEL.every(re => re.test(zone))) return 'annuel'
    if (RE_PONCTUEL.test(zone)) return 'ponctuel'
    // Seulement sur l'objet : dans les visas, une campagne citée ne dit rien de l'acte.
    if (zone === objet && /\bchasse\b/.test(objet) && RE_CAMPAGNE.test(objet)) return 'annuel'
  }
  return 'indetermine'
}

// Marques d'un acte officiel en début de ligne : « Arrêté… », « ARRÊTE », « Vu… », « Article 1 », ou l'autorité (« Le préfet de… »).
const RE_ACTE = /^[^\w\n]*(?:(?:projet d'|extrait de l')?arrete(?:nt)?|vu|article\s*(?:1(?:er)?|premier|ier))\b|^.{0,40}\bprefete?\b/m
/** Faux pour un formulaire, une notice, une carte ou un contrat d'assurance : aucune marque d'acte, ni dans le titre ni dans le texte. */
export const ressembleAUnActe = (titre: string, texte: string): boolean => RE_ACTE.test(sansAccents(`${titre}\n${texte}`).toLowerCase())

const ALT_MOIS = [...Object.keys(MOIS), ...Object.keys(MOIS_ABREGES)].join('|')
const numeroMois = (m: string) => MOIS[m] ?? MOIS_ABREGES[m]
// Signature lisible : « le 12 mai 2026 », « le 2 3 JUIN 2026 » (jour coupé par l'OCR), « le {6 AVR. 2026 » (jour incertain), « le 12/05/2026 ».
const RE_SIGNATURE = new RegExp(DEBUT_SIGNATURE + String.raw`(?:([^\d\n]?)(\d)\s?(\d)?\s*(?:er)?\s+(${ALT_MOIS})\.?\s+(20\d\d)|(\d{2})/(\d{2})/(20\d\d))`, 'gm')
const RE_DATE_ISO = new RegExp(String.raw`(\d{1,2})(?:er)?\s+(${ALT_MOIS})\.?\s+(20\d\d)|(\d{2})/(\d{2})/(20\d\d)`, 'g')

function datesDe(norm: string): string[] {
  return [...norm.matchAll(RE_DATE_ISO)].map(m => m[1] ? `${m[3]}-${numeroMois(m[2])}-${m[1].padStart(2, '0')}` : `${m[6]}-${m[5]}-${m[4]}`)
}

// date_acte = dernière signature lisible, sinon null (jamais une date de visa). Une signature antérieure à une date de l'en-tête est incohérente → null.
export function extraireMetadonnees(texte: string): { numero_acte: string | null; date_acte: string | null } {
  const t = tete(texte)
  const num = [...t.matchAll(/\bn\s*[°º]\s*[:.]?\s*([A-Z0-9][A-Z0-9/._-]{0,39}(?:\s-\s[A-Z0-9][A-Z0-9/._-]*)?)/gi)].map(m => m[1].replace(/\.+$/, '')).find(n => /\d/.test(n))
  const norm = sansAccents(texte).toLowerCase()
  let signature: string | null = null
  for (const s of norm.matchAll(RE_SIGNATURE)) {
    if (s[4]) signature = s[1] && !s[3] ? null : `${s[5]}-${numeroMois(s[4])}-${(s[2] + (s[3] ?? '')).padStart(2, '0')}`
    else signature = `${s[8]}-${s[7]}-${s[6]}`
  }
  if (signature && datesDe(sansAccents(t).toLowerCase()).some(d => d > signature!)) signature = null
  return { numero_acte: num ?? null, date_acte: signature }
}

const ARTICLE = String.raw`(?:de\s+la\s+|de\s+l'|de\s+|du\s+|des\s+|d')?`
// Codes de tous les départements nommés dans l'en-tête (« Préfet de la Loire, Préfet du Rhône »), dans l'ordre d'apparition.
export function departementsDuTexte(texte: string, noms: Record<string, string>): string[] {
  const t = sansAccents(tete(texte)).toLowerCase()
  const trouves: { code: string; pos: number }[] = []
  for (const [code, nom] of Object.entries(noms)) {
    const motif = sansAccents(nom).toLowerCase().replace(/[-\s]+/g, '[-\\s]+')
    // « Préfet / Préfète / Préfecture de la Manche », « département de la Manche », ou le nom seul sur sa ligne (en-tête coupé par la mise en page).
    // Un nom en début de ligne suivi d'autre chose (« Lot n° 3 », « Nord de la commune ») n'est pas un département.
    const re = new RegExp(`(?:prefet(?:e|ure)?|departement)\\s+${ARTICLE}${motif}(?![a-z-])|^[ \\t]*${ARTICLE}${motif}[ \\t]*$`, 'm')
    const m = re.exec(t); if (m) trouves.push({ code, pos: m.index })
  }
  return trouves.sort((a, b) => a.pos - b.pos).map(x => x.code)
}
export const departementDuTexte = (texte: string, noms: Record<string, string>): string | null => departementsDuTexte(texte, noms)[0] ?? null

export function garde(doc: { departementSource: string; saisonAttendue: string }, texte: string, noms: Record<string, string>): { ok: true } | { ok: false; motif: string } {
  const deps = departementsDuTexte(texte, noms)
  if (deps.length && !deps.includes(doc.departementSource)) return { ok: false, motif: `département lu ${deps.join(', ')} (${deps.map(d => noms[d]).join(', ')}) ≠ source ${doc.departementSource}` }
  const saisons = saisonsDepuisTexte(texte); const [a] = doc.saisonAttendue.split('-').map(Number)
  if (saisons.length && saisons.every(s => Math.abs(+s.split('-')[0] - a) > 1)) return { ok: false, motif: `saison lue ${saisons.join(', ')} hors ${doc.saisonAttendue} ± 1` }
  return { ok: true }
}
