# Assistant EFT

Petit site en français pour progresser dans les quêtes d'Escape from Tarkov : il dit quoi faire au prochain raid, suit ta progression et te localise sur la carte à partir de tes captures d'écran.

Adresse : https://alkyzer.github.io/eft-assistant/

## Utilisation

- **Prochain raid** : propose la carte et les objectifs les plus rentables selon tes quêtes en cours.
- **Carte** : carte interactive avec les sorties ; affiche ta position après « Me localiser ».
- **Quêtes** : liste filtrable. Cocher « Terminée » coche aussi les prérequis ; « Annuler » retire les quêtes qui en dépendent.
- **Histoire** : les 10 chapitres de l'histoire, traduits en français, objectifs à cocher. Un chapitre se débloque quand ses chapitres requis sont terminés ; dans un choix exclusif, cocher une option ferme l'autre.
- **À garder (FIR)** : objets à garder « trouvés en raid » pour les quêtes restantes.
- **Réglages** : niveau, faction, mode PvP/PvE, et transfert de ta progression vers un autre appareil par code (copier le code ici, le coller là-bas).

La progression est stockée dans le navigateur (localStorage), rien n'est envoyé nulle part.

## Me localiser

1. Avant le raid, ouvre l'onglet **Carte** sur la carte du raid : une capture est d'abord placée sur la carte ouverte (plusieurs cartes partagent les mêmes coordonnées). Si elle atterrit sur la mauvaise carte, choisis la bonne dans la liste : le marqueur la suit.
2. En jeu, au spawn, appuie sur **Impr. écran** (touche de capture par défaut).
3. Sur PC, dans Chrome ou Edge, clique sur « Me localiser » et choisis le dossier `Documents\Escape from Tarkov\Screenshots`. Le navigateur peut redemander l'autorisation une fois par session.
4. Seuls les **noms** des fichiers sont lus (ils contiennent la position) ; rien d'autre du jeu n'est lu.

Autres navigateurs (PC) : glisse une capture d'écran n'importe où sur la page, ou ouvre « Placer une capture à la main » dans l'onglet Carte pour la choisir ou coller son nom de fichier.

Téléphone : les captures sont sur le PC, donc colle le nom du fichier dans « Placer une capture à la main » (onglet Carte).

## Données

Les quêtes viennent de l'API tarkov.dev en direct, mises en cache 6 h, avec repli hors ligne sur le dernier cache. Ajoute `?demo` à l'adresse pour un mode démo avec des données embarquées.

Les corrections communautaires (tarkov-data-overlay) sont appliquées au chargement : depuis la 1.0, la plupart des quêtes se débloquent au **niveau de fidélité (LL)** du marchand — indique tes LL dans Réglages.

## Développement

Site statique sans build.

- Tests : `npm test`
- Local : `python3 -m http.server` puis http://localhost:8000
- Fichiers :
  - `index.html`, `styles.css` : page et styles
  - `js/app.js` : coquille, routage par hash, contexte des vues
  - `js/api.js` : récupération et cache des données tarkov.dev
  - `js/overlay.js` : corrections communautaires (fidélité des marchands, quêtes désactivées…)
  - `js/quests.js` : logique des quêtes (prérequis, disponibilité)
  - `js/story.js` : chapitres d'histoire (état des chapitres, choix exclusifs, textes français ou VO)
  - `js/progress.js` : progression, réglages, export/import par code
  - `js/geo.js`, `js/screenshot.js`, `js/locator.js` : géométrie, lecture des noms de captures, localisation
  - `js/dom.js`, `js/lifecycle.js` : utilitaires DOM et cycle de vie des vues
  - `js/views/` : raid, carte, quêtes, histoire, FIR, réglages
  - `data/` : cartes, jeu de données de démo, corrections communautaires (`overlay.json`) et traduction des chapitres d'histoire (`story-fr.json`)
  - `tests/` : tests `node --test`
- Déploiement (GitHub Pages) :
  1. le dépôt doit être **public** (Pages gratuit) ;
  2. fusionner le travail dans `main` ;
  3. Settings → Pages → Source « Deploy from a branch », branche `main`, dossier `/ (root)` ;
  4. ensuite, chaque push sur `main` republie le site (quelques minutes).

## Crédits

Données et cartes : [tarkov.dev](https://tarkov.dev) — cartes SVG par Shebuka et contributeurs ([the-hideout/tarkov-dev-svg-maps](https://github.com/the-hideout/tarkov-dev-svg-maps)).

Corrections et chapitres d'histoire : TarkovTracker [tarkov-data-overlay](https://github.com/tarkovtracker-org/tarkov-data-overlay) (MIT) — copie embarquée dans `data/overlay.json`, mise à jour en ligne au démarrage si une version plus récente est disponible.

Escape from Tarkov est une marque de Battlestate Games. Ce site est non officiel.
