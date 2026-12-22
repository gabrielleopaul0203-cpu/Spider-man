# Mode Histoire (solo) : comment ajouter des chapitres

Tout le contenu de l'histoire est dans **`game/story.js`**, dans la liste `CHAPTERS`. Rien d'autre à toucher
pour écrire de nouveaux chapitres avec les étapes déjà disponibles.

## Ajouter un chapitre

```js
{
  id: 'ch2', title: 'Titre du chapitre', reward: 200,          // reward = pièces ◎ données à la fin
  intro: ['Ligne 1.', 'Ligne 2.', 'Ligne 3.'],                   // carte affichée avant le chapitre
  steps: [
    { type: 'reach', text: 'Rejoins le toit', at: { x: 300, z: -120 } },
    { type: 'ko', text: 'Mets K.O. les tireurs', count: 4, enemy: 'shooter', tier: 2 },
  ],
  outro: ['Texte de fin.'],                                      // carte affichée après le chapitre
}
```

Le chapitre « La suite » (`{ id: 'ch2', title: 'La suite', soon: true }`) est un marqueur : tant qu'il est
là, le jeu affiche « La suite — bientôt » à la fin du chapitre 1. Remplace-le par ton vrai chapitre 2.

## Types d'étapes disponibles

| `type` | Champs | Effet |
|---|---|---|
| `reach` | `text`, `at: { x, z }` **ou** `dist: [min, max]` (mètres, au hasard), `radius` (14 par défaut) | Une balise jaune apparaît ; l'étape se termine quand on l'atteint. |
| `ko` | `text`, `count` (3), `enemy` (`thug`, `brute`, `shooter`), `tier` (1) | Des ennemis apparaissent autour du dernier point ; l'étape se termine quand ils sont tous K.O. |

Chaque étape accepte aussi `hint` : un texte d'aide affiché en bulle 1,8 s après le début de l'étape.
Pour un texte différent selon l'appareil : `hint: { mouse: 'Clic gauche…', touch: 'Maintiens TOILE G…' }`.

## Créer un nouveau type d'étape

Ajoute une entrée dans l'objet `STEPS` de `game/story.js` :

```js
mon_type: {
  start(def, pos, last) { /* prépare l'étape, renvoie un objet d'état */ },
  update(st, dt, pos)   { return { done, line, prog, count, pins, beam }; },   // appelé à chaque image
  stop(st)              { /* nettoie (ennemis, balises…) */ },
}
```

`update` renvoie : `done` (étape finie), `line` (objectif affiché), `prog` (0 à 1), `count` (texte à droite,
ex. « 2 / 3 » ou « 120 m »), `pins` (repères à l'écran : `{ x, y, z, css, icon, dist }`) et `beam` (point
d'une colonne lumineuse, ou `null`).

## Comment ça se comporte

- Menu → **📖 Mode Histoire solo** (devient « Continuer l'histoire » quand il y a une progression).
- Le mode est **solo** : il quitte le salon multijoueur, masque les autres joueurs et coupe les missions libres.
  « Jouer · mode libre » (ou le bouton Menu) ramène au jeu normal.
- La progression est enregistrée dans la sauvegarde existante (clé `story` : `{ ch, step, chapters }`), donc
  elle suit aussi la synchronisation Google. Les anciennes sauvegardes (sans `story`) restent valides.

## Tester vite depuis la console du navigateur

```js
__story.start()      // lance l'histoire
__story.info()       // objectif en cours
__story.exit()       // retour au mode libre
```
