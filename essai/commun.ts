// Banc d'essai de bout en bout (hors production) : archive sur disque, lecteur Claude par la ligne de commande.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import type { Archive } from '../src/r2.ts'
import { extraireJson } from '../src/lecteur-opencode.ts'
import { schemaSansMeta, validerSortie, type Lecteur, type RequeteLecture } from '../src/lecteur.ts'

export const TRAVAIL = process.env.ESSAI_TRAVAIL ?? join(import.meta.dirname, 'travail')
export const CALENDRIER = JSON.parse(readFileSync(process.env.ESSAI_CALENDRIER ?? '../meschasses-landing/src/data/calendrier-chasse.json', 'utf8'))
export const NOMS: Record<string, string> = Object.fromEntries(Object.values(CALENDRIER.departements).map((d: any) => [d.code, d.nom]))

export function archiveDisque(): Archive {
  const chemin = (cle: string) => join(TRAVAIL, 'archive', cle)
  return {
    async deposer(cle, octets) { mkdirSync(dirname(chemin(cle)), { recursive: true }); writeFileSync(chemin(cle), octets) },
    async lire(cle) { return readFileSync(chemin(cle)) },
    async existe(cle) { return existsSync(chemin(cle)) },
  }
}

const MODELES = { sonnet: process.env.VEILLE_MODELE_SONNET ?? 'claude-sonnet-5-5', opus: process.env.VEILLE_MODELE_OPUS ?? 'claude-opus-5-5' }
function claude(args: string[], entree: string, delaiMs: number): Promise<{ code: number | null; sortie: string; err: string; delai: boolean }> {
  return new Promise((resolve) => {
    mkdirSync(join(TRAVAIL, 'vide'), { recursive: true })
    const p = spawn('claude', args, { cwd: join(TRAVAIL, 'vide'), stdio: ['pipe', 'pipe', 'pipe'] })
    let sortie = '', err = '', delai = false
    const t = setTimeout(() => { delai = true; p.kill('SIGKILL') }, delaiMs)
    p.stdout.on('data', d => { sortie += d }); p.stderr.on('data', d => { err += d })
    p.on('close', code => { clearTimeout(t); resolve({ code, sortie, err, delai }) })
    p.stdin.end(entree)
  })
}
/** Même consigne et même validation que le lecteur de nuit ; pas de relance corrective. */
export function lecteurCli(journal: object[]): Lecteur {
  return {
    async lire(req: RequeteLecture) {
      const debut = Date.now()
      const fin = (r: any) => { journal.push({ modele: req.modele, ms: Date.now() - debut, images: req.images?.length ?? 0, ok: r.ok, erreur: r.erreur, message: r.message?.slice(0, 300), usage: r.usage }); return r }
      // Texte et images de pages dans un seul message, comme le lecteur de nuit (pages annoncées dans l'ordre des pièces).
      const images = req.images ?? []
      const texte = images.length ? `${req.texte}\n\nImages jointes, dans l’ordre : ${images.map(im => `page ${im.page}`).join(', ')}.` : req.texte
      const message = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: texte },
        ...images.map(im => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: im.png.toString('base64') } }))] } })
      const systeme = `${req.systeme}\n\n## Format de sortie\nRéponds UNIQUEMENT par un objet JSON conforme au schéma JSON ci-dessous : aucun texte avant ni après, aucun bloc de code.\n${JSON.stringify(schemaSansMeta(req.schema))}`
      const r = await claude(['-p', '--model', MODELES[req.modele], '--system-prompt', systeme, '--tools', '', '--strict-mcp-config', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], message + '\n', req.delaiMs ?? 240_000)
      r.sortie = r.sortie.trim().split('\n').filter(l => l.includes('"type":"result"')).at(-1) ?? r.sortie
      if (r.delai) return fin({ ok: false, erreur: 'timeout', message: 'délai dépassé' })
      let env: any
      try { env = JSON.parse(r.sortie) } catch { return fin({ ok: false, erreur: 'cli', message: `sortie illisible (code ${r.code}) : ${(r.sortie || r.err).slice(0, 300)}` }) }
      if (env.is_error) return fin({ ok: false, erreur: /rate.?limit|usage limit|\b429\b/i.test(String(env.result)) ? 'quota' : 'cli', message: String(env.result).slice(0, 300) })
      const u = env.usage ?? {}
      const usage = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cache_creation: u.cache_creation_input_tokens ?? 0, cache_read: u.cache_read_input_tokens ?? 0 }
      let sortie: unknown
      try { sortie = extraireJson(String(env.result)) } catch (e: any) { return fin({ ok: false, erreur: 'schema', message: `réponse non JSON : ${e.message}` }) }
      const invalide = validerSortie(req.schema, sortie)
      if (invalide) return fin({ ok: false, erreur: 'schema', message: invalide })
      return fin({ ok: true, sortie, usage, modele: Object.keys(env.modelUsage ?? {})[0] ?? MODELES[req.modele] })
    },
  }
}
