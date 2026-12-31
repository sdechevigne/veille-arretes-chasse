# veille-arretes-chasse

Veille automatique des arrêtés préfectoraux de chasse pour Mes Chasses.

## Fonctionnement

1. **Collecte** (GitHub Actions, chaque jour de mars à septembre, le lundi le reste de l'année) : parcours des pages officielles (préfectures, recueils des actes administratifs, fédérations de chasseurs). Chaque PDF reçoit une empreinte SHA-256 ; un document déjà connu n'est pas retraité ; l'original est archivé dans R2.
2. **Lecture mécanique** (même job) : texte (natif ou OCR), type d'acte, département, numéro, date. La **saison est lue dans l'acte** (son objet), jamais déduite de la date du jour ; sans saison écrite, c'est la saison de campagne (bascule au 1er avril). Les documents pertinents vont dans la file `a_lire`, les autres sont ignorés avec leur motif. Un document sans aucune marque d'acte officiel (formulaire, notice, carte, assurance) est ignoré, sauf si son texte est mal reconnu.
3. **Lecture Claude** (machine Manta, chaque nuit) : chaque document de la file est lu à partir d'un dossier minimal ; chaque date doit être prouvée par une citation retrouvée dans le texte (contrôle C1), puis la base applique ses propres contrôles (C2 à C6) et décide : publiée, publiée avec note, ou en attente de vérification.
4. **Alertes** : webhook Manta signé (HMAC-SHA256). Propositions à vérifier, passage de nuit en échec, **collecte incomplète**, et bilan du lundi.

Règles de sûreté, à ne pas contourner :

- une date n'entre au calendrier que prouvée sur le texte de l'acte lu ; il n'existe aucun raccourci « projet → signé » ;
- un modificatif sans version publiée de la même saison n'est jamais lu comme un arrêté complet : il attend ;
- saison lue dans l'acte différente de celle du document, acte trop long, lecture sans date : `en_attente`, à traiter à la main ;
- une panne passagère est rejouée (3 essais), une erreur déterministe ne l'est pas ;
- trois pannes du lecteur d'affilée arrêtent le passage de nuit (`arretPanne`) au lieu d'user toute la file ;
- tant que le réglage en base est « observation », rien n'est écrit au calendrier : les propositions attendent une validation.

## Préparer une campagne (liste de contrôle, vers le 1er mars)

Rien n'est à changer dans le code d'une saison à l'autre : aucune saison n'y est écrite.

1. **Accès français** : vérifier que la collecte voit les préfectures. Lancer le workflow à la main sur deux départements (`departements: 24,50`) ; il doit finir vert. Rouge avec « pas d'accès français » : renouveler le compte hide.me ou poser le secret `VEILLE_PROXY_URL` (voir plus bas).
2. **Sources** : lire le dernier bilan (`etat/dernier-bilan.json`). `sources.fichiersDirects` doit être à 0 : une source qui pointe vers un fichier PDF fixe ne verra jamais l'arrêté suivant, il faut y mettre la page qui publie les arrêtés (table `arretes_sources`). `sources.muettes` et `sources.enPanne` doivent être proches de 0.
3. **Lecture de nuit** : `systemctl --user list-timers | grep veille` sur la machine Manta, puis un essai (`systemctl --user start veille-arretes-lecture.service`).
4. **Modèles** : si les modèles Claude ont changé, poser `VEILLE_MODELE_SONNET` / `VEILLE_MODELE_OPUS` dans le fichier de secrets de la machine (aucune modification de code).
5. **Planning GitHub** : vérifier qu'il est actif (dernière section).
6. Pendant la campagne, le bilan du lundi dit où on en est : arrêtés signés, en projet, départements sans arrêté, propositions à trancher, alertes.

## Commandes

```bash
npm ci
npm run veille       # lance le robot (src/cli.ts)
npm test             # tests unitaires (Vitest)
npm run typecheck    # vérification des types
```

Commandes du robot (`npm run -s veille -- <commande>` ; `-s` retire l'en-tête de npm quand on lit le JSON produit) :

- `collecter [--departements 24,50] [--sans-proxy] [--sortie-france] [--budget-min N]` : collecte des documents. Sans proxy, les sources `.gouv.fr` sont écartées ; `--sortie-france` (posé par le workflow une fois la sortie hide.me vérifiée en France) les rétablit en trafic direct ; `--sans-proxy` explicite reste prioritaire. La sortie JSON porte `alertes` : ce qui rend le passage incomplet (préfectures non visitées, majorité de sources en échec, budget épuisé) ; le workflow finit alors en échec et prévient. Recueils : mois courant et précédent, plus les mois manqués depuis la dernière visite réussie (12 au plus). Un PDF déjà archivé est revu une fois par cycle de 30 jours (contenu remplacé sous la même adresse).
- `lire [--limite N] [--budget-min N]` : lecture mécanique (texte, type, saison) ; une panne passagère laisse le document à extraire (3 essais avant `erreur`), un document trop long passe `en_attente` ; dépose aussi dans R2 le PNG des pages scannées retenues (`<sha256>.page-<n>.png`), relu par le contrôle C1 de `lire-claude` (la machine de lecture Claude n'a pas poppler).
- `images-pages [--limite N] [--budget-min N]` : rattrapage des images manquantes des documents déjà `a_lire` (`--limite` compte les documents traités), lancé **chaque jour** par le workflow (job `images`, budget 40 min), indépendamment du rythme de collecte : un rattrapage coupé par son budget reprend le lendemain ; JSON `{ documents, images, erreurs, sortis }`, code 0 même si un document échoue : une panne passagère (R2, délai, pdftoppm impossible à lancer ou tué, disque plein) compte dans `erreurs` et le document est repris le lendemain ; un rendu impossible (pdftoppm a tourné et sort avec un code non nul : page hors du PDF, PDF corrompu) le sort de la file (`en_attente`, motif « image de la page N impossible à produire : … », à traiter à la main), compté dans `sortis`.
- `lire-claude [--limite N] [--budget-min N] [--budget-tokens N] [--lectures N] [--departements 24,50]` : lecture Claude de la file ; `--lectures N` (1 à 5, défaut 1) lit chaque arrêté N fois : tout est gardé, les périodes qu'une minorité de lectures donne sont listées dans le contrôle C1 qui reste rouge (`src/accord.ts`) ; statistiques JSON seules sur la sortie standard (journal sur la sortie d'erreur), tokens détaillés (`input`, `output`, `cache_creation`, `cache_read`), code 0 même à l'arrêt au quota (`arretQuota`) ou au budget de tokens (`arretBudget` : tous compteurs confondus, vérifié avant chaque document ; `scripts/lecture-nocturne.sh` passe 2 000 000).
- `dossier --id <uuid>` : affiche le dossier qui serait envoyé à Claude pour un document (mode, estimation de tokens, texte), sans appel Claude.
- `notifier --fichier lecture-claude.json` : notification Manta de fin de lecture (ignorée sans webhook configuré ; silencieuse quand le passage n'a rien traité ni rien arrêté) ; appelée par `scripts/lecture-nocturne.sh` après chaque `lire-claude`. « Publiée » y désigne une proposition réellement écrite au calendrier ; en mode observation, les propositions sans réserve sont annoncées « à valider ».
- `bilan [--notifier] [--etat etat/dernier-bilan.json]` : bilan en comptes uniquement (le fichier est public) : documents et propositions des 7 derniers jours, stocks (à lire, en retard, à traiter à la main, en erreur, propositions à trancher), couverture de la saison de campagne (arrêtés signés, en projet, départements sans arrêté), état des sources (en panne, muettes depuis plus de 14 jours, fichiers PDF fixes) et `alertes`. `--etat` écrit le fichier commité chaque lundi.
- `amorcer [--fichier arretes.json] [--saison 2026-2027]` : SQL d'amorçage des sources depuis les adresses des arrêtés d'une saison (par défaut la dernière saison publiée), à relire avant de l'appliquer. Une fédération connue par un fichier PDF direct est notée « à remplacer par la page de la fédération ».

## Secrets attendus (variables d'environnement, valeurs jamais commitées)

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_VEILLE_BUCKET`
- `VEILLE_PROXY_URL` (optionnel) : proxy HTTP français. S'il est posé, le workflow l'utilise seul, sans hide.me.
- `HIDEME_USER`, `HIDEME_PASSWORD` : compte hide.me (serveur `free-fr.hideservers.net`), utilisés par le workflow pour sortir par la France quand aucun proxy n'est posé. Sans accès français vérifié, la collecte planifiée finit en échec (voir « Accès aux sites des préfectures »).
- `VEILLE_MODELE_SONNET`, `VEILLE_MODELE_OPUS` (optionnels, machine Manta) : identifiants des modèles de lecture, pour suivre un changement de modèles sans toucher au code.
- `VEILLE_OPENCODE_URL`, `VEILLE_OPENCODE_PASSWORD` (mot de passe facultatif) : adresse et accès de l'opencode local utilisé par `lire-claude` ; posés par `scripts/lecture-nocturne.sh`, jamais à la main. Sans URL, `lire-claude` s'arrête (code 2).
- `MANTA_WEBHOOK_URL`, `MANTA_WEBHOOK_SECRET` (optionnels) : webhook de notification et sa clé de signature ; absents, les notifications sont ignorées. Sur la machine Manta, le fichier de secrets porte l'adresse locale `http://127.0.0.1:8787/hook/<jeton>` (la machine se notifie elle-même, sans passer par Internet) ; GitHub garde l'adresse publique, pour le bilan hebdomadaire.

## Lecture nocturne sur la machine Manta

Chaque nuit à 02:30 (Paris), `scripts/lecture-nocturne.sh` lit la file avec Claude : il met le code à jour (`git fetch`, borné à 60 s, + avance rapide seulement ; si le réseau ou le clone l'empêche, il continue avec le code présent et le signale sur la sortie d'erreur), réinstalle les dépendances si le verrou a changé (`npm ci --ignore-scripts` : aucun script d'installation de paquet n'est exécuté), lance un opencode V2 isolé (port libre, mot de passe aléatoire transmis à `curl` par `-K -` et non en argument, dossier de travail vide, environnement minimal sans aucun secret du robot, configuration `opencode/opencode.jsonc` avec mises à jour automatiques coupées (`"update": "disable"` + `OPENCODE_DISABLE_AUTOUPDATE=1`) et partage coupé ; seule la version de la CLI Claude `ANTHROPIC_CLI_VERSION` est reprise de l'environnement effectif de l'unité `opencode-serve`, sans quoi le plugin `manta-claude-max` annonce sa version intégrée, refusée par les modèles récents — absente, avertissement et lancement sans), exécute `lire-claude` puis `notifier` (qui se tait si le passage n'a rien traité ni rien arrêté), et arrête opencode. Un document dont une page scannée (OCR ou OCR en échec) n'a pas encore son image n'est pas envoyé à Claude (vérification avant tout appel, sauf acte ponctuel, qui ne relit jamais d'image) : il reste à lire, sans décision ni erreur, et il est repris le lendemain, une fois l'image produite par `images-pages`. Un payload refusé par la validation du robot (par exemple « signé » sans date de signature, aucune période datée) est déterministe : le document passe `en_attente` avec le motif (à traiter à la main, compté dans `sansLecture`) et n'est plus relu ; seules les pannes passagères (réseau, délai, CLI) sont rejouées. Code de sortie 0 même au quota ou au budget.

Échec d'un passage (code non nul : mise à jour du code, `npm ci`, plugin `manta-claude-max` introuvable, démarrage d'opencode, fournisseur `anthropic` jamais activé, plantage de `lire-claude`, arrêt par délai de systemd) : une notification « passage nocturne en échec : <étape> » part par `scripts/notifier-echec.mjs` (node seul, sans dépendance, donc même si `npm ci` a échoué), puis le script sort avec le code d'échec pour que systemd l'enregistre. Sans fichier de secrets lisible (code 2), aucune notification n'est possible : seul le journal systemd le dit.

Emplacements (machine, hors dépôt) :

- clone de déploiement : `~/.local/share/veille-arretes/robot` (`git clone https://github.com/sdechevigne/veille-arretes-chasse …`, puis `npm ci`) ;
- secrets du robot : `~/.config/veille-arretes/env` (mode `0600`, lignes `NOM=valeur` : `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_*`, `MANTA_WEBHOOK_*`). Le script lit le fichier ligne à ligne **sans le faire interpréter par le shell** : la valeur est prise telle quelle jusqu'à la fin de la ligne, donc **sans guillemets ni échappement** (écrire avec `printf '%s=%s\n' NOM "$valeur"`) ; les lignes vides et `#…` sont ignorées, une ligne qui n'est pas `NOM=valeur` est signalée et ignorée. La lecture Claude ne fait que lire R2, le jeton R2 de cette machine est en lecture seule ;
- état : `~/.local/state/veille-arretes/` (un fichier `passages/<horodatage>.json` par passage, gardé 30 jours ; `opencode.log` ; dossier `opencode/` de l'instance isolée) ;
- le seul plugin de l'instance est le dossier `manta-claude-max` de l'opencode principal (`~/.config/opencode/plugins/manta-claude-max/`, livré par les mises à jour de Manta), recopié en entier à chaque passage (dossier des plugins refait à neuf : ni `manta` ni `manta-optimizer`) : fournisseur `anthropic` sur l'abonnement Claude sans clé, identité Claude Code, et siège Manta par conversation (visible dans `~/.manta/seat-assignments.json`). Il trouve seul, par `HOME`, le jeton de manta-server (`~/.manta/auth.json`), les sièges (`~/.manta-secrets/accounts/`) et la connexion Claude (`~/.claude/.credentials.json`) ; aucun autre fichier ni variable n'est transmis.
- échanges avec opencode V2 (`src/lecteur-opencode.ts`) : une session par lecture (agent `lecteur`, modèle `claude-sonnet-5-5` ou `claude-opus-5-5`, tout refusé : aucun outil envoyé au modèle), consigne et schéma posés comme instruction de la session, texte + images en pièces `data:image/png` (pages annoncées dans le texte, les noms des pièces n'arrivant pas au modèle), envoi asynchrone puis attente du retour au repos et lecture des messages ; session interrompue si besoin puis supprimée. Une réponse HTML (route disparue : la V2 sert alors son application web avec un code 200) est refusée sur toutes les routes, et la consigne doit être acceptée avec le code exact 204. L'agent n'a pas de limite d'étapes (`steps`) : à la dernière étape, opencode ajoute un message assistant que les modèles récents refusent.

Variables facultatives du script : `VEILLE_ETAT`, `VEILLE_SECRETS`, `OPENCODE_BIN` (emplacements), `VEILLE_DELAI_PRET` (attente du démarrage d'opencode, 180 s par défaut), `VEILLE_LIMITE` (40 par défaut) et `VEILLE_DEPARTEMENTS` (essais ciblés, via `systemctl --user set-environment`).

Déploiement :

```bash
mkdir -p ~/.config/systemd/user
install -m 0644 systemd/veille-arretes-lecture.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now veille-arretes-lecture.timer
systemctl --user list-timers | grep veille    # prochaine exécution : 02:30 Paris (un passage manqué, machine éteinte, part au réveil)
```

Exploitation :

```bash
systemctl --user start veille-arretes-lecture.service      # essai manuel (un vrai passage)
journalctl --user -u veille-arretes-lecture -n 50           # sortie du dernier passage
systemctl --user disable --now veille-arretes-lecture.timer # arrêt d'urgence
bash scripts/tests/lecture-nocturne.test.sh                 # essai du script avec des doublures (à lancer via vmtest)
```

Au démarrage, opencode V2 ouvre son port puis construit le registre des fournisseurs : le script attend que `anthropic` y soit activé par le plugin (jusqu'à 180 s, mesurés sur le temps écoulé).

## Accès aux sites des préfectures

Les préfectures (`*.gouv.fr`) refusent les adresses de serveurs hors de France.

Deux moyens, dans cet ordre :

1. le secret `VEILLE_PROXY_URL` (proxy HTTP français) : s'il est posé, le workflow l'utilise seul ;
2. sinon, une connexion hide.me vers la France (client Linux officiel `eventure/hide.client.linux`, serveur `free-fr.hideservers.net`), ouverte avant la collecte et refermée juste après (lecture mécanique et images n'utilisent que R2 et Supabase, hors VPN). Recette et pièges : `docs/superpowers/specs/2026-10-14-veille-arretes-chasse-acces-prefectures.md` §2 du dépôt meschasses.

**Une collecte qui n'a pas vu les préfectures finit en échec.** Si hide.me ne donne pas de sortie française (client, jeton, pays de sortie), la collecte visite quand même les fédérations, la lecture mécanique traite ce qui a été trouvé, puis l'étape « Passage complet ? » met le job en échec et envoie « collecte incomplète : N source(s) de préfecture non visitée(s) : pas d'accès français ». Le bilan du lundi le redit tant que les sources restent muettes. (En 2026, la formule gratuite de hide.me a cessé de répondre le 2 novembre et la collecte est restée verte sept semaines : c'est ce que cette règle empêche.)

Points d'attention de la connexion hide.me :

- le client exige un terminal pour demander son jeton (lancé dans `script -qec`, délai maximal de 90 s) ;
- les identifiants passent par un fichier de configuration (jamais en argument de commande) ;
- l'étape « Connexion France » attend « Link: Up » dans le journal hide.me, puis vérifie le pays de sortie par Cloudflare (`https://www.cloudflare.com/cdn-cgi/trace`, ligne `loc=FR`), puis par `https://ipinfo.io/country` si Cloudflare ne répond pas `FR` ; la collecte reçoit alors `--sortie-france` ;
- tout le trafic de la machine (Supabase, R2) passe par le VPN pendant la collecte ; la machine GitHub est jetable, rien à restaurer ;
- lancement manuel avec l'option `sans_proxy` : fédérations seulement, par choix ; ce passage-là reste vert.

## Spécification

Voir le dépôt meschasses : `docs/superpowers/specs/2026-10-14-veille-arretes-chasse-design.md`.

## Réactivation du planning

GitHub suspend le planning (cron) d'un dépôt public après 60 jours sans commit. Le job « bilan » du lundi commite `etat/dernier-bilan.json` (comptes seulement) pour l'éviter. Si le planning a malgré tout été suspendu :

```bash
gh workflow enable veille-arretes.yml --repo sdechevigne/veille-arretes-chasse
```
