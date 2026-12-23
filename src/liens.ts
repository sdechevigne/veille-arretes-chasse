// Extraction des liens utiles sur une page de préfecture (gabarit DSFR : fr-card__link, fr-link, fr-pagination__link).
// Pas de parseur DOM : les pages sont régulières, des expressions suffisent et restent lisibles.
import { sansAccents as sansAccentsBrut } from './texte.ts'
export interface Lien { url: string; texte: string }
export interface Liens { pdfs: Lien[]; sousPages: Lien[]; pagination: string[] }

// href entre guillemets ou entre apostrophes (certains sites de fédérations écrivent href='…').
const RE_A = /<a\b([^>]*)href=(?:"([^"]+)"|'([^']+)')([^>]*)>([\s\S]*?)<\/a>/gi
const MOIS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre']

const sansAccents = (s: string) => sansAccentsBrut(s).toLowerCase()

const ENTITES_NOMMEES: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ',
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', ocirc: 'ô', ccedil: 'ç', ugrave: 'ù',
}
// Décodage en une seule passe (« &amp;lt; » devient « &lt; », pas « < »).
export function decoderEntites(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (tout, dec, hex, nom) => {
    if (nom) return ENTITES_NOMMEES[nom.toLowerCase()] ?? tout
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16)
    try { return String.fromCodePoint(code) } catch { return tout }
  })
}
const texteBrut = (html: string) => decoderEntites(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()

// Un pourcentage mal formé (« %E0%A4%A ») fait lever decodeURIComponent : on garde alors la valeur brute.
function decoderSansErreur(s: string): string {
  try { return decodeURIComponent(s) } catch { return s }
}

function absolue(href: string, base: string): string | null {
  const h = decoderEntites(href).trim()
  if (!h || h.startsWith('#') || /^(javascript|mailto|tel):/i.test(h)) return null
  try {
    const u = new URL(h, base); if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    // Page servie en https qui écrit ses propres liens en http:// : même site, donc https (une adresse http est refusée plus loin).
    const b = new URL(base); if (u.protocol === 'http:' && b.protocol === 'https:' && u.hostname === b.hostname) u.protocol = 'https:'
    u.hash = ''; return u.href
  } catch { return null }
}
const estPdf = (url: string) => {
  // Adresses de téléchargement sans extension (préfectures : /contenu/telechargement/ ; certaines fédérations : /download_file/).
  // Le contenu est vérifié après téléchargement : un lien qui ne livre pas un PDF est simplement écarté.
  try { const chemin = new URL(url).pathname; return /\.pdf$/i.test(chemin) || /\/contenu\/telechargement\/|\/download_file\//i.test(chemin) } catch { return false }
}
function dernierSegment(url: string): string {
  try { return new URL(url).pathname.split('/').pop() ?? '' } catch { return url.split(/[?#]/)[0].split('/').pop() ?? '' }
}
const estPartage = (url: string) => /twitter\.com|facebook\.com|linkedin\.com/i.test(url)

export function extraireLiens(html: string, urlPage: string): Liens {
  const pdfs: Lien[] = []; const sousPages: Lien[] = []; const pagination: string[] = []
  const vus = new Set<string>()
  for (const m of html.matchAll(RE_A)) {
    const attrs = `${m[1]} ${m[4]}`; const url = absolue(m[2] ?? m[3], urlPage); if (!url || estPartage(url)) continue
    const texte = texteBrut(m[5])
    if (/fr-pagination__link/.test(attrs)) { if (!/aria-current/.test(attrs) && !pagination.includes(url)) pagination.push(url); continue }
    if (estPdf(url)) { if (!vus.has(url)) { vus.add(url); pdfs.push({ url, texte }) }; continue }
    // Carte de sous-page : lien `fr-card__link` (pages d'année) ou lien nu dans le titre de carte `fr-card__title` (racines).
    const dansTitreCarte = /fr-card__title[^>]*>\s*$/.test(html.slice(Math.max(0, m.index - 200), m.index))
    if (/fr-card__link/.test(attrs) || dansTitreCarte) { if (!vus.has(url)) { vus.add(url); sousPages.push({ url, texte }) } }
  }
  return { pdfs, sousPages, pagination }
}

/** Mois (année, mois 0-11) à couvrir : du mois de `depuis` au mois courant, au moins le mois précédent, douze mois au plus. */
export function moisACouvrir(now: Date, depuis?: Date | null): { mois: number; annee: number }[] {
  const rang = (d: Date) => d.getUTCFullYear() * 12 + d.getUTCMonth()
  const fin = rang(now); const debut = Math.max(fin - 11, Math.min(fin - 1, depuis ? rang(depuis) : fin - 1))
  return Array.from({ length: fin - debut + 1 }, (_, i) => ({ mois: (debut + i) % 12, annee: Math.floor((debut + i) / 12) }))
}

// Sous-pages à suivre (texte de la carte et dernier segment d'URL, accents ignorés ; le chemin parent ne compte pas) :
// - une carte qui nomme un mois est retenue pour les mois à couvrir (et, si elle cite une année, la bonne) ;
// - une carte sans mois est retenue si elle cite l'année d'un mois à couvrir.
// `depuis` = dernière visite réussie de la source : après une interruption de la collecte, les mois manqués sont rattrapés.
export function pagesRaaAVisiter(liens: Liens, now: Date, depuis?: Date | null): string[] {
  const cibles = moisACouvrir(now, depuis)
  const out: string[] = []
  for (const s of liens.sousPages) {
    const cle = sansAccents(`${s.texte} ${decoderSansErreur(dernierSegment(s.url))}`)
    const annees = [...cle.matchAll(/(?<![0-9])(20\d\d)(?![0-9])/g)].map(a => +a[1])
    const moisNomme = MOIS.findIndex(m => new RegExp(`(^|[^a-z])${m}([^a-z]|$)`).test(cle))
    const retenu = moisNomme >= 0
      ? cibles.some(c => c.mois === moisNomme && (annees.length === 0 || annees.includes(c.annee)))
      : annees.some(a => cibles.some(c => c.annee === a))
    if (retenu && !out.includes(s.url)) out.push(s.url)
  }
  return out
}

/** Nom de fichier d'une URL, décodé (« AP%20chasse%202027-2028.pdf » → « AP chasse 2027-2028.pdf »). */
export const nomFichier = (url: string): string => decoderSansErreur(dernierSegment(url))

export function titreDocument(lien: Lien): string {
  let t = lien.texte.replace(/^t[ée]l[ée]charger\s+/i, '')
  t = t.replace(/\s+PDF\s*-\s*[\d,.]+\s*[KMG][bo]\s*-\s*\d{2}\/\d{2}\/\d{4}\s*$/i, '')
  t = t.replace(/\s*\(?PDF\)?\s*$/i, '')
  if (!t) t = nomFichier(lien.url).replace(/\.pdf$/i, '')
  return t.trim()
}
