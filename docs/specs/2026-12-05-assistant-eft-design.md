# Assistant EFT — document de conception

Date : 2026-12-05 · Statut : en attente de validation par Arthur

## 1. Intention

Arthur joue à Escape from Tarkov et veut un assistant web qui l'accompagne pendant ses sessions :

- savoir à tout moment **quoi faire ensuite** dans ses quêtes ;
- progresser **de façon lisse et sans embûche** : ne jamais être bloqué, ne jamais découvrir trop tard qu'il manque un objet, un niveau ou une clé ;
- à chaque spawn, **se situer sur une carte interactive** et voir les sorties disponibles.

Il ne vise ni le speedrun ni Kappa à tout prix. Ce qui compte, c'est l'absence de frustration.

**Contexte d'usage :** le site est ouvert sur l'écran du dessus du PC (Chrome ou Edge) pendant le jeu, ou sur son téléphone posé à côté. On le consulte d'un coup d'œil, entre deux actions.

## 2. Objectifs, non-objectifs, anti-objectifs

**Objectifs**

1. Suivi des quêtes : cocher une quête terminée, ce qui coche aussi automatiquement toutes celles qui la précèdent. Cela permet de reprendre en cours de wipe en quelques clics.
2. Vue « Prochain raid » :
   - pour chaque carte, le nombre de quêtes disponibles qui ont des objectifs sur cette carte ;
   - une carte suggérée (celle qui fait avancer le plus de quêtes) ;
   - les objectifs regroupés ;
   - ce qu'il faut emporter : clés, objets à déposer, marqueurs.
3. Garde-fous anti-embûche :
   - liste des objets **trouvés en raid (FIR)** nécessaires aux quêtes futures, à ne pas vendre, avec les quantités restantes ;
   - quêtes bloquées, avec la raison : niveau requis, quête précédente, réputation de marchand ;
   - quêtes à choix exclusif signalées : en choisir une ferme l'autre.
4. Carte interactive par map :
   - sorties PMC et Scav, avec leurs conditions (levier, paiement, sans sac à dos, coop, etc.) ;
   - zones d'objectifs des quêtes en cours ;
   - zoom et déplacement au doigt et à la souris ;
   - étages pour les cartes qui en ont.
5. Localisation par capture d'écran : sur le PC, le site surveille le dossier `Documents\Escape from Tarkov\Screenshots`. Quand une nouvelle capture apparaît, il lit les coordonnées dans le nom du fichier et place un marqueur avec la direction du regard sur la bonne carte, qu'il ouvre automatiquement.
6. Interface entièrement en français, lisible sur un téléphone en portrait et sur un écran secondaire.

**Non-objectifs (version 1)**

- Synchronisation automatique entre appareils. Remplacée par un code « Transférer ma progression » à copier-coller.
- Position en direct sur le téléphone. C'est l'option C, prévue plus tard.
- Planque (hideout), prix du marché, munitions, builds d'armes.
- Compte utilisateur, serveur, base de données.

**Anti-objectifs (échec même si « ça marche »)**

- Lire la mémoire ou les fichiers du jeu, ou interagir avec le jeu. La seule entrée est le nom de fichier de capture. Il ne doit y avoir aucun risque de ban.
- Des données obsolètes affichées comme vraies : si l'API ne répond pas, le site le dit et affiche la dernière copie en cache, avec sa date.
- Une interface chargée qu'on ne peut pas lire d'un coup d'œil en raid.

## 3. Contraintes

- **Hébergement :** site statique sur GitHub Pages, sans serveur. HTML, CSS et JavaScript, sans étape de build obligatoire, pour qu'Arthur puisse le modifier ou le redéployer simplement.
- **Données :** API GraphQL publique de tarkov.dev (`https://api.tarkov.dev/graphql`), appelée directement depuis le navigateur.
  - Paramètre `lang: fr`.
  - Paramètre `gameMode` selon le mode de jeu d'Arthur (voir §8).
  - Mise en cache locale (IndexedDB ou localStorage), rafraîchie au chargement si elle a plus de 6 heures.
- **Fonds de carte :** SVG communautaires de `the-hideout/tarkov-dev-svg-maps`, servis par `assets.tarkov.dev`. Le calage (transform, coordinateRotation, bounds, calques d'étages) vient de `the-hideout/tarkov-dev/src/data/maps.json`, copié dans le dépôt. Il faut créditer les auteurs (Shebuka et al.) et tarkov.dev dans le pied de page.
- **Surveillance du dossier :**
  - File System Access API (`showDirectoryPicker`), disponible uniquement sur Chrome et Edge pour ordinateur.
  - Le handle du dossier est mémorisé dans IndexedDB pour ne pas redemander le dossier à chaque fois. Le navigateur peut redemander la permission une fois par session.
  - Lecture du dossier toutes les 1 à 2 secondes.
  - Repli pour les autres navigateurs : glisser-déposer une capture, ou coller son nom.
- **Progression :** stockée dans le navigateur (localStorage). Export et import par un code texte compressé (JSON en base64).

## 4. Approches envisagées

| | Approche | Points forts | Limites |
|---|---|---|---|
| A | Page hébergée sur Claude | Rien à installer ; progression synchronisée entre appareils | Données figées à republier à chaque patch ; pas de surveillance de dossier (page isolée) ; localisation par glisser-déposer seulement |
| **B** | **Site personnel sur GitHub Pages** | **Données toujours à jour ; localisation automatique sur PC ; gratuit** | **Progression par appareil (transfert manuel) ; compte GitHub requis** |
| C | B + script Python sur le PC | Position en direct sur le téléphone ; synchronisation | Installation et lancement d'un script avant chaque session |

**Choix d'Arthur : B.** C'est la seule option qui donne la localisation automatique sans installation, avec des données toujours à jour. C reste possible plus tard, par-dessus B.

## 5. Conception

### Écrans (barre d'onglets en bas sur mobile, latérale sur grand écran)

```
┌ Prochain raid ┬ Carte ┬ Quêtes ┬ À garder (FIR) ┬ Réglages ┐
```

1. **Prochain raid** (écran d'accueil)
   - Rangée de cartes avec un compteur de quêtes faisables ; la suggérée est mise en avant.
   - Pour la carte choisie :
     - objectifs à faire, groupés par quête ;
     - « à emporter » ;
     - bouton « Ouvrir la carte ».
2. **Carte**
   - Fond SVG zoomable (Leaflet, projection simple avec le calage de maps.json).
   - Calques activables : sorties PMC, sorties Scav, objectifs de mes quêtes, spawns.
   - Sélecteur d'étage.
   - Marqueur « Moi » avec la flèche de direction, et l'heure de la capture.
   - Bouton « Me localiser » qui donne accès au dossier.
   - Liste des sorties avec leurs conditions, sous la carte (ou en panneau sur grand écran).
3. **Quêtes**
   - Filtres : Disponibles, Bloquées, Terminées, et par marchand.
   - Recherche.
   - Fiche de quête : objectifs, prérequis, récompenses principales, lien vers le wiki.
   - Bouton « Terminée » (coche aussi les prérequis) et bouton « Annuler ».
4. **À garder (FIR)** : objets nécessaires aux quêtes non terminées, avec la quantité et la quête concernée, triés par urgence (quêtes disponibles d'abord).
5. **Réglages**
   - Niveau PMC.
   - Faction (USEC / BEAR), qui détermine les sorties et certaines quêtes.
   - Mode de jeu (PvP / PvE).
   - Transférer ma progression (exporter / importer).
   - Dossier de captures.
   - Date des données.

### Logique de disponibilité d'une quête

Une quête est **disponible** si les quatre conditions suivantes sont réunies :

- elle n'est pas terminée ;
- toutes ses `taskRequirements` (statut `complete`) sont terminées ;
- le niveau PMC est supérieur ou égal à `minPlayerLevel` ;
- elle correspond à la faction.

Elle est **bloquée** sinon, et la première raison est affichée. Les exigences de réputation des marchands sont affichées à titre indicatif, sans bloquer (le site ne connaît pas la réputation réelle). Les quêtes qui en excluent une autre (statut `failed` dans les prérequis) sont signalées.

### Suggestion de carte

Score d'une carte = nombre d'objectifs non optionnels de quêtes disponibles localisés sur cette carte, plus un bonus si une quête se termine entièrement sur cette carte. En cas d'égalité, la carte qui débloque le plus de quêtes suivantes l'emporte.

### Localisation par capture

Le nom de fichier d'une capture EFT a la forme :
`2026-12-05[10-12]_123.45, 2.10, -67.89_0.0, 0.70711, 0.0, 0.70711_12.34 (0).png`

- Position (x, y, z), puis quaternion de rotation.
- La carte est déduite de la carte ouverte. Si les coordonnées tombent hors de ses bornes, la carte dont les `bounds` contiennent le point est choisie.
- L'étage est déduit de y à l'aide des `heightRange` et `extents` des calques.
- La conversion jeu vers carte reprend celle de tarkov.dev (rotation des coordonnées, puis `transform`).

## 6. Ce qui reste au choix du constructeur

- Structure exacte des fichiers et des modules JavaScript.
- Composition de la requête GraphQL (champs à prendre).
- Style visuel, dans l'esprit de l'interface EFT : sombre, sobre, très lisible.
- Algorithme de score de carte, à affiner tant qu'il reste simple et explicable.

## 7. Critères de réussite

- Sur un téléphone, ouvrir le site et savoir quoi faire au prochain raid en moins de 10 secondes.
- Sur le PC, une capture en raid fait apparaître la position au bon endroit en moins de 3 secondes, vérifié sur au moins Customs, Woods et Interchange.
- Aucune quête affichée « disponible » alors qu'elle est bloquée par un prérequis ou par le niveau.
- Après un patch, les nouvelles quêtes apparaissent sans aucune modification du code.

## 8. Décisions d'Arthur à confirmer

Voir le message accompagnant ce document.
