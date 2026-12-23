// Saison de chasse d'un document : « 2027-2028 ». Elle se lit dans le texte ; la date du jour n'est qu'un défaut.
// Deux années consécutives séparées par un tiret, un slash, un souligné ou une espace (« 2027-2028 », « 2027/2028 »,
// « ap_2027_2028 », « 2027 2028 »), ou la forme courte « 2027-28 » (jamais après une simple espace : « 2026 27 chasseurs »). Un numéro d'acte (« n° 2026-2027-0012 ») n'en est pas une.
const RE_SAISON = /(?<![0-9-])(20\d\d)(?:\s*[-–/_]\s*(20\d\d|\d\d)|\s+(20\d\d))(?![0-9])(?!\s*[-–/]\s*\d)/g

/** Toutes les saisons citées, sans doublon, dans l'ordre du texte. */
export function saisonsDepuisTexte(texte: string): string[] {
  const saisons = new Set<string>()
  for (const m of texte.matchAll(RE_SAISON)) {
    const debut = +m[1]; const brut = m[2] ?? m[3]; const fin = brut.length === 2 ? Math.floor(debut / 100) * 100 + +brut : +brut
    if (fin === debut + 1) saisons.add(`${debut}-${fin}`)
  }
  return [...saisons]
}
/** Première saison citée, sinon null. */
export const saisonDepuisTexte = (texte: string): string | null => saisonsDepuisTexte(texte)[0] ?? null

/**
 * Saison par défaut d'un document découvert sans saison lisible dans son titre : la campagne en cours de publication.
 * Bascule au 1er avril : les projets paraissent dès le printemps et les arrêtés sont signés en mai-juin, avant le 1er juillet.
 * La lecture mécanique corrige ensuite la saison d'après l'en-tête de l'acte (`saisonEntete`).
 */
export function saisonDeCampagne(now: Date = new Date()): string {
  const an = now.getUTCFullYear(); const debut = now.getUTCMonth() + 1 >= 4 ? an : an - 1
  return `${debut}-${debut + 1}`
}
