# Entrepôt de rimes

Détecteur de rimes pour le rap français. Il vit dans `MuseHik/rhymes/` (le code et les réglages). Il lit tes textes dans `Documents\textsDataBase` sans jamais les modifier.
Tout ce qu'il télécharge ou calcule (`rimes.db`, Lexique, les pages HTML) est rangé **hors de l'app**, dans `Documents\textsDataBase\rimes\` (`[chemins] donnees` dans `config/config.toml`).
Le plan est dans `PLAN.md`, et le journal des règles (ce que fait le détecteur, et pourquoi) dans `REGLES.md`.

## Commandes (depuis ce dossier)

| Commande | Ce que ça fait |
|---|---|
| `uv run rimes html --eval` | analyse les 6 textes de référence et écrit le surligneur dans `textsDataBase\rimes\html\` (ouvre `index.html`) |
| `uv run rimes html <id> <id>…` | pareil pour d'autres textes |
| `uv run rimes cherche "oxmo"` | retrouve l'id d'un texte par titre ou artiste |
| `uv run rimes incertains --eval` | les mots dont la prononciation est devinée, les plus fréquents d'abord |
| `uv run rimes indexer` | analyse tous les textes en français et remplit l'index des rimes (~10 min la première fois, ensuite seulement ce qui a changé ; Ctrl+C puis relancer = ça reprend) |
| `uv run rimes son "hameur"` | tous les vers indexés dont la fin rime avec ce son, les plus forts d'abord, artistes mélangés (`--artiste "Hugo"` pour filtrer) |
| `uv run rimes trouve "j'ai la rage au ventre"` | Rime finder : les 5 meilleures rimes différentes du corpus pour la fin de ta phrase, avec des vers d'exemple (`-n 10` pour plus) |
| `uv run rimes etat` | combien de textes sont analysés avec les réglages actuels |
| `uv run rimes stats` | par artiste : rimes riches, multisyllabiques, densité (`uv run rimes stats "Swift Guad" "Hugo TSR"` pour comparer) |
| `uv run rimes eval` | compare la détection à tes verdicts (`eval/verdicts.jsonl`) et à la fois précédente |
| `uv run rimes html --eval --set detection.fenetre_vers=4` | essai d'un réglage sans toucher au fichier |
| `uv run pytest` | les tests |

## Régler

Tous les réglages sont dans `config/` :
- `config.toml` : seuils, poids du score, e muets, liaisons… (chaque ligne est commentée) ;
- `prononciations.tsv` : tes corrections (mot, tabulation, phonétique) ;
- `anglicismes.tsv`, `onomatopees.txt`, `marqueurs.txt` : les listes.

Un changement de réglage ou de code de détection relance automatiquement l'analyse (le cache se base sur les deux).
Après un tel changement, relance `uv run rimes indexer` pour que la recherche par son et les stats le prennent en compte.
Les sections `[recherche]` et `[stats]` se règlent sans rien relancer.

## L'index (dans `textsDataBase\rimes\rimes.db`)

- table `fin` : un vers par ligne, sa fin phonétique (6 dernières syllabes), la plus longue rime de fin trouvée dessus, sa place dans le couplet ;
- table `rhyme` : les rimes à 8 vers d'écart au plus (`base.distance_max_stockee`). Les rimes plus lointaines sont trouvées et affichées dans le surligneur, mais pas écrites dans la base (ce serait ~2 Go, surtout des coïncidences).

## Dans MuseHik

Page *Lyrics* → ouvre un texte → **Detect rhymes**.
Un texte déjà analysé affiche ses rimes dès qu'on l'ouvre (après « Hide rhymes », MuseHik s'en souvient et ne les montre plus d'office ; « Detect rhymes » les remet).
Tuile **Lyrics analysis** sur l'accueil : combien de textes sont analysés et le bouton **Analyse every text** (le même travail que `rimes indexer`), deux artistes comparés côte à côte, et le tableau de tous les artistes (clic sur une colonne pour trier).
Tuile **Rhyme finder** : écris une phrase (Entrée), les 5 meilleures rimes du corpus pour sa fin, chacune avec des vers d'exemple ; clic sur un exemple = le texte ouvert sur ce vers.
Page *Lyrics* → bouton **Rhymes** à côté de la recherche → tape un son (« hameur ») : les vers de tous les textes indexés qui riment avec, clique pour ouvrir le texte sur ce vers. MuseHik appelle ce dossier (`uv run` n'est pas nécessaire, il utilise `.venv`).
MuseHik le trouve tout seul dans `rhymes/` (sinon `"rimesDir"` dans `MuseHik/backend/config.json`).

## Installé une fois

- espeak-ng (`winget install eSpeak-NG.eSpeak-NG`)
- Lexique 3.83 dans `Documents\textsDataBase\rimes\Lexique383.tsv` (lexique.org)
- `uv sync` (dans `MuseHik/rhymes`)

## Journal perso (MuseHik)

Un texte ajouté dans MuseHik avec « Save in my personal journal » (colonne `journal` de `index.db`) n'entre dans aucune analyse de l'archive : ni l'index, ni `son`, ni `trouve`, ni `stats`, ni `etat`. `rimes json <id>` détecte quand même ses rimes (le résultat reste en cache pour le réafficher), puis ses lignes sont retirées de l'index (`etat.purger_journal`, lancé par chaque commande).
