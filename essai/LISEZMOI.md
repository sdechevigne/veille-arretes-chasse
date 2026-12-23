# Banc d'essai de bout en bout

Rejoue toute la chaîne hors production, sur les arrêtés déjà publiés : téléchargement, lecture mécanique, lecture par
Claude (plusieurs passages), contrôles de la base sur une copie locale. Rien n'est écrit en production.

- `preparer.ts <dép>` : télécharge l'arrêté publié du département et fait la lecture mécanique (code du robot).
- `lire.ts <dép> <passage>` : lecture par Claude (code du robot, lecteur = ligne de commande `claude`, sans relecture d'image).
- `socle.py`, `monter.sh` : base PostgreSQL locale avec les fonctions de veille et le calendrier publié.
- `controles.py` : rejoue chaque proposition dans `robot_soumettre_proposition`.
- `analyse.py` : compare les passages entre eux et au calendrier publié.

Les chemins de `socle.py`, `monter.sh`, `controles.py`, `analyse.py` et `lancer.sh` sont ceux de la session d'origine :
à adapter avant de relancer. `ESSAI_TRAVAIL` et `ESSAI_CALENDRIER` règlent les deux scripts TypeScript.

Résultat du 2026-12-23 : `resultats-2026-12-23.txt` (une ligne par département : qualité du texte, nombre de périodes lues
à chaque passage, stabilité, périodes du calendrier publié retrouvées, décision et contrôles bloquants).
