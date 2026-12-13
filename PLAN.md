# Entrepôt de rimes — PLAN

> Phase : conception. Aucun code n'est écrit pour l'instant.
> Projet : `C:\Users\tyler\Documents\entrepot-rimes\` (à côté de `textsDataBase`, jamais dedans).
>
> **Périmètre : on construit le détecteur de rimes, rien d'autre.** Pas d'entraînement, pas de statistiques sur le corpus. Ce qui dépend de la composition du corpus (déséquilibre entre artistes, etc.) est rangé dans « Plus tard », à la fin.
>
> **État (1er décembre 2026) : jalon 1 livré.** Le surligneur tourne sur les 6 textes (`out/index.html`) et dans MuseHik (bouton *Detect rhymes*). Mode d'emploi : `README.md`. Règles et décisions : `REGLES.md`.
> **Jalon 1 bis livré : l'index des rimes.** `rimes indexer` analyse tout le corpus français (table `fin` : la fin phonétique de chaque vers). Recherche par son : `rimes son "hameur"` et le bouton *Rhymes* de MuseHik. Comparaison d'artistes : `rimes stats`.

---

## 1. Ce que j'ai compris de ton corpus

### Où et comment
- Dossier : `C:\Users\tyler\Documents\textsDataBase\`
  - `raw/songs/<Artiste>/<Album>/<Titre>.json` : **1 747 fichiers JSON**, un par morceau.
  - `index.db` (SQLite) : table `songs` (3 249 lignes, dont 1 718 `found`, 1 501 `not_found`, 29 `instrumental`, 1 `error`) et un index plein texte `lyrics_fts`. La colonne `genre` est vide partout.
- Tous les textes viennent de **lrclib**, au format `schema_version: 1`. Chaque JSON contient : `id`, `title`, `artist`, `featuring`, `album`, `year`, `duration_sec`, `language`, `lyrics_plain`, `lyrics_synced` (horodaté ligne par ligne, présent pour 1 221 morceaux), `instrumental`, `match_method`, `match_score`, etc.

### Volume réel
| | |
|---|---|
| Morceaux avec paroles | 1 718 |
| dont **français** | **1 650**, ~106 000 lignes non vides |
| dont anglais | 52 ($uicideboy$, A Tribe Called Quest, A$AP Rocky…) |
| autres / langue inconnue | 16 (de, ru, he, ar, 11 sans langue) |
| Mots, toutes langues confondues | ~900 000 |
| Artistes français | **29**, très déséquilibrés : IAM 204, Alkpote 154, MC Solaar 144, Seth Gueko 141, Oxmo 135, Swift Guad 117, Furax 98, Hugo TSR 78… jusqu'à 1 seul titre pour certains |

**Littérature française : rien dans le dossier pour l'instant.** Le plan la prévoit (même schéma, une source différente), mais la v1 ne traite que le rap français. Les 52 textes anglais et l'électro sont ignorés en v1.

### Saleté repérée (chiffres sur les textes FR)
| Problème | Volume | Exemple | Traitement |
|---|---|---|---|
| **Refrains recopiés en entier** | 1 034 morceaux ont une ligne répétée ≥ 3 fois | — | Les rimes **dans** le refrain sont détectées normalement à chaque apparition. Deux corrections, pour deux problèmes précis : (1) on ne compare jamais une ligne à **sa propre copie**, sinon chaque refrain produirait une fausse « rime multisyllabique parfaite » avec lui-même ; (2) un verdict posé sur une copie s'applique à toutes les copies identiques, pour qu'une même erreur ne compte pas 3 fois dans l'évaluation. |
| **Ad-libs / backs entre parenthèses** | 6 647 lignes | `on tente tout (ouais gros)` | Calque « back » à part : la **fin du vers** est le dernier mot *hors parenthèses*. Les backs restent affichés, mais grisés. |
| **Vers coupés en deux** (retour à la ligne au milieu) | ~1 450 lignes commençant par une minuscule, chez 23 artistes | `…à force de subir stupide` / `vie dure entre haine et désir` | On ne touche pas au texte : un « vers » peut couvrir deux lignes physiques (positions de caractères). Fusion seulement si la ligne suivante commence en minuscule **et** si la précédente n'a pas de ponctuation finale ; ces cas sont marqués « à vérifier ». Sinon on créerait de fausses fins de vers et donc de fausses rimes finales. |
| Marqueurs de section | quelques centaines, surtout chez Akhenaton/IAM | `[Refrain]`, `{au Refrain}`, `(Refrain X2)`, `REFRAIN:`, `x7` | Marqués comme lignes `meta`, exclus de l'analyse, mais utilisés pour découper en sections. |
| Couplets sans lignes vides | taille médiane d'une strophe : 7 lignes, mais jusqu'à **395 lignes** sans ligne vide | — | On essaie d'abord les lignes vides, puis les blocs répétés (refrains), puis des tranches de 16 lignes en dernier recours. |
| Accents manquants | ~250 lignes suspectes | `meme`, `ca`, `a l'étrier`, `voila` | Si le mot n'est pas dans le dictionnaire mais que sa version accentuée y est, on prend celle-ci. |
| Chiffres | ~2 900 lignes (toutes langues) | `En 2009`, `5 sur 5`, `7 plombes` | Convertis en lettres pour la phonétique (`num2words` en français). |
| Anglais dans le texte FR | ~1 200 lignes | `flow`, `money`, `bitch`, `game` | Petit lexique de prononciations « à la française » (le rappeur dit /flo/, pas /floʊ/), puis espeak en anglais si besoin, avec une confiance plus basse. |
| Argot / verlan | ~800 lignes rien qu'avec une liste courte | `oseille`, `tess'`, `te-trai`, `ze-on`, `wesh` | espeak + table de corrections personnelles (voir les risques). |
| Onomatopées | ~600 lignes | `han han`, `skrt`, `brr` | Liste noire : jamais considérées comme des rimes. |
| Résidus HTML | 2 lignes (Akhenaton) | `musique-DE-LA-JUNGLE, 101199284.html" title=…` | Marquées `junk`. |
| Hashtags, tirets de dialogue, crédits en MAJUSCULES | ~50 / ~200 / ~100 | `#Highlander`, `- Alpha, Lima…` | Le `#` est retiré pour la phonétique ; les crédits sont marqués `meta`. |
| Apostrophes typographiques, ligatures | 87 `’`, 1 110 `œ` | — | Normalisées dans une **copie de travail**. Le texte original n'est jamais modifié. |

**Bonus repéré :** `lyrics_synced` donne l'horodatage de chaque ligne pour 1 221 titres. Ça ne sert pas en v1, mais ça permettra plus tard de mesurer le flow (rimes par seconde) et d'aider à découper les vers. Attention : dans 131 morceaux, le nombre de lignes diffère entre la version horodatée et la version simple.

---

## 2. Architecture

Le traitement suit une chaîne simple. Chaque étape écrit son résultat dans SQLite, et l'étape suivante le relit.

```
textsDataBase (lecture seule)
   │
   ▼
1. INGESTION      lit les JSON + index.db, garde une empreinte (hash) de lyrics_plain
   ▼
2. DÉCOUPAGE      texte → sections (couplet/refrain/meta) → vers → mots, avec positions de caractères
   ▼
3. PHONÉTIQUE     mot → phonèmes (Lexique, sinon règles, sinon espeak) + confiance + variantes
   ▼              puis vers → suite de syllabes (attaque / voyelle / coda)
4. DÉTECTION      compare les syllabes : exacte, assonance, consonance, multi, finale/interne → score 0–1
   ▼
5. MESURES        densité, longueur, richesse, part d'interne (par couplet et par texte)
   ▼
6. SORTIES        surligneur HTML  +  page de validation  +  commande `eval`
```

Tout passe par une seule commande, `rimes`, avec des sous-commandes : `ingest`, `analyse`, `html`, `eval`, `review`.

### Bibliothèques choisies, et pourquoi
| Besoin | Choix | Pourquoi |
|---|---|---|
| Langage, environnement | Python + **uv** (déjà installé) | Simple, reproductible. |
| Stockage | **SQLite** (module standard) | Gratuit, un seul fichier, et tu l'utilises déjà pour `index.db`. |
| Dictionnaire phonétique | **Lexique 3.83** (fichier TSV, ~140 000 formes, licence libre) | Il donne la prononciation **et la syllabation** de chaque mot, marque les e muets (`°`) et indique la nature du mot, ce qui aide pour les homographes. |
| Mots inconnus | **espeak-ng en ligne de commande** (`espeak-ng -q --ipa -v fr`) | Gère bien l'argot, les noms propres et les mots inventés. J'évite le paquet Python `phonemizer` : sous Windows il faut lui indiquer le chemin de la DLL, ce qui pose souvent problème. On appelle directement le programme, par lots, et on **met chaque réponse en cache** dans SQLite (un mot n'est transcrit qu'une fois). |
| Distance phonétique | **PanPhon**, utilisé une seule fois pour générer une **table figée de traits** pour les ~36 phonèmes du français | On garde la finesse des traits articulatoires (/m/ est plus proche de /n/ que de /k/) sans dépendre de PanPhon à chaque analyse. Un résultat ne bouge que si l'on change la table nous-mêmes, ce qui rend les évaluations comparables d'une fois sur l'autre. |
| Chiffres en lettres | `num2words` | — |
| HTML | Un fichier HTML autonome (CSS et JS intégrés, aucun framework) | S'ouvre en double-cliquant, marche hors ligne et peut s'archiver. |
| Ajustement des poids (plus tard) | `scikit-learn` (régression logistique) | Seulement quand on aura ~200 verdicts de ta part. D'ici là, les poids sont des nombres lisibles dans `config.toml`. |
| Page de validation | Petit serveur local (bibliothèque standard Python) | Un clic sur ✓ ou ✗ s'enregistre directement dans SQLite. |

Écartés : spaCy (trop lourd pour ce qu'il apporterait ici) et les API en ligne (contraire à « tout en local »).

### Comment on détecte les rimes (en résumé)
L'unité de base est la **syllabe phonétique** : une attaque (consonnes avant la voyelle), une voyelle et une coda (consonnes après). Chaque syllabe connaît ses positions dans le texte original.

- **Rime exacte** : on part de la fin et on compare. La dernière voyelle et tout ce qui suit doivent être identiques (`tambour / toujours` → /uʁ/).
- **Assonance** : mêmes voyelles, consonnes différentes (`déprime / abîme` → /i/ + coda proche).
- **Consonance** : même squelette de consonnes, voyelles différentes (`amar / amour` → m‿ʁ). C'est un signal faible, qui crée beaucoup de faux positifs. On exige donc **au moins 2 consonnes alignées**, et la consonance n'est qu'un bonus quand une autre rime existe déjà à proximité.
- **Multisyllabique** : on cherche les plus longues séquences de voyelles qui se ressemblent entre deux passages proches, à cheval sur plusieurs mots (même idée que l'alignement de séquences ADN). Un couplet fait ~200 syllabes, donc comparer tout avec tout reste instantané.
- **Position** : *finale* si les deux côtés touchent la fin d'un vers, *interne* sinon, *mixte* si un seul côté est en fin de vers.
- **Score de force (0–1)** : une combinaison pondérée de la similarité des voyelles (le plus gros poids), de la similarité des consonnes (coda, puis attaque), du nombre de syllabes et de la **rareté du son**. **La distance ne compte pas** : la ligne 1 peut rimer avec la ligne 52 et la rime aura la même force. On enregistre seulement l'écart (en vers), pour pouvoir filtrer l'affichage. Un /a/ commun à deux mots n'apprend presque rien, alors qu'un /ɥi/ partagé est un vrai signal. Sans ce critère, le français, qui a peu de voyelles, verrait des assonances partout.
- **Famille de sons** : la voyelle finale et sa coda simplifiées (par ex. `ɛʁ`, `ɑ̃`, `i-e` pour une multi). Elle donne la couleur dans le HTML.
- **Rime du même mot** (`toujours / toujours`, typique des refrains) : marquée `identité`, avec un score faible. Les **homophones** différents (`verre / vert`) restent de vraies rimes.

---

## 2 bis. Configuration : tous les réglages dans des fichiers

**Règle : aucun réglage n'est écrit en dur dans le code.** Tout nombre, seuil, poids ou liste qu'on pourrait vouloir changer en jouant avec l'outil vit dans le dossier `config/`, lisible et modifiable à la main.

```
config/
  config.toml          ← tous les paramètres, commentés en français
  prononciations.tsv   ← tes corrections : mot → phonétique  (tess → tɛs)
  anglicismes.tsv      ← flow → flo, game → gɛm …
  onomatopees.txt      ← han, skrt, brr… (jamais des rimes)
  marqueurs.txt        ← motifs des lignes meta : [Refrain], {au Refrain}, x2…
  traits.csv           ← la table figée des traits articulatoires (générée une fois avec PanPhon, modifiable)
```

Ce que contient `config.toml` (exemples, valeurs de départ) :

```toml
[phonetique]
e_muet_final = "muet"          # muet | prononce | les_deux
e_muet_interne = "facultatif"
liaisons = "obligatoires"      # aucune | obligatoires | toutes
voyelles_equivalentes = [["e","ɛ"], ["o","ɔ"], ["ø","œ"], ["a","ɑ"], ["ɛ̃","œ̃"]]
cout_voyelles_equivalentes = 0.05
confiance_espeak = 0.6

[decoupage]
fusion_vers_coupes = true
taille_couplet_secours = 16

[detection]
fenetre_vers = 0               # 0 = aucune limite : la ligne 1 peut rimer avec la ligne 52
consonance_min_consonnes = 2
multi_min_syllabes = 2
comparer_copies_refrain = false

[score]                        # poids du score de force
voyelle = 0.50
coda = 0.20
attaque = 0.10
longueur = 0.15
rarete = 0.05
proximite = 0.0                # la distance ne change pas la force d'une rime
penalite_variante_improbable = 0.15
identite = 0.2                 # même mot répété : rime faible

[seuils]
defaut_html = 0.5
richesse = { pauvre = 1, suffisante = 2, riche = 3 }
```

Comment on s'en sert :
- **Tu modifies un nombre, tu relances `rimes analyse`**, et le HTML se met à jour.
- **Pour un essai rapide sans toucher au fichier** : `rimes analyse --set detection.fenetre_vers=6`.
- **Chaque exécution garde une copie de la config utilisée** (table `run`). `rimes eval` peut donc te dire « avec `voyelle = 0.55` au lieu de `0.45`, la précision passe de 78 % à 83 % », et on peut revenir à n'importe quel réglage précédent.
- Le HTML affiche en bas de page la config qui a produit le résultat.

---

## 3. Schéma de stockage

Une base à part : `entrepot-rimes/rimes.db`. `index.db` est attaché **en lecture seule**. Toutes les positions sont des positions de caractères **dans `lyrics_plain` tel qu'il est dans le JSON**. On garde aussi l'empreinte de `lyrics_plain` : si ton outil de téléchargement réécrit un texte, on le voit et on réanalyse ce texte.

```sql
-- Les textes et leur découpage (pointent vers les originaux)
text      (id PK = songs.id, json_path, lyrics_sha256, language, artist, title, year, source_kind  -- 'rap' | 'litterature')
section   (id PK, text_id, idx, kind  -- couplet|refrain|intro|outro|meta|inconnu
           , start_char, end_char, repeat_of_section_id NULL)
vers      (id PK, text_id, section_id, idx, start_char, end_char,
           kind  -- lyric|meta|junk
           , merged_from_lines INT, needs_review BOOL)
token     (id PK, vers_id, idx, start_char, end_char, surface, norm,
           is_back BOOL  -- entre parenthèses
           , lang)

-- La phonétique
pron_cache (norm, lang, ipa, source  -- lexique|regle|espeak-fr|espeak-en|override
            , confidence, PRIMARY KEY(norm, lang, ipa))
pron_override (word, ipa, note, added_at)          -- TES corrections : « tess » = tɛs
token_pron    (token_id, variant, ipa, confidence)  -- variantes : avec/sans e muet, liaison
syllable  (id PK, vers_id, idx, token_id, start_char, end_char,
           onset, nucleus, coda, schwa_optional BOOL, confidence)

-- Les résultats, versionnés par exécution
run       (id PK, created_at, code_version, config_hash, notes)
rhyme     (id PK, run_id, text_id,
           a_syl_start, a_syl_end, b_syl_start, b_syl_end,
           a_start_char, a_end_char, b_start_char, b_end_char,
           type      -- exacte|assonance|consonance|multi|identite
           , position -- finale|interne|mixte
           , n_syll, strength, richness  -- pauvre|suffisante|riche
           , family_key, features_json)
metric    (run_id, scope -- texte|section
           , scope_id, name, value)

-- Tes verdicts : le jeu de référence
judgment  (id PK, text_id,
           a_start_char, a_end_char, b_start_char, b_end_char,   -- ancrés sur le TEXTE, pas sur un id de rime
           verdict   -- rime|rime_pas|partiel|manquee
           , note, author -- 'tyler' | 'claude'
           , round, created_at)
```

**Choix important :** un verdict pointe vers des **passages du texte**, pas vers une rime calculée. Quand on change l'algorithme, les rimes sont recalculées et reçoivent de nouveaux identifiants, mais tes verdicts restent valables et servent tout de suite à évaluer la nouvelle version.

---

## 4. Risques et parades

| Risque | Ce qui peut mal tourner | Parade |
|---|---|---|
| **Prononciation du rap** | Le rappeur tord un son pour forcer la rime (`mic` sur `-ique`, voyelle allongée, accent tonique déplacé), ce que le texte seul ne montre pas. | Les voyelles proches comptent comme quasi identiques : é/è, o/ɔ, eu/œ, a/ɑ, in/un. Tes corrections vont dans `pron_override`. Il reste un plafond : ce qui n'est **que** dans la voix ne sera jamais vu par l'outil. |
| **E muets** | Lexique écrit `dé-pri-me` ; à l'oral c'est souvent /de.pʁim/. Parfois le rappeur le prononce au contraire (« -euh » final). | Par défaut, e muet final supprimé et e muet interne facultatif. On garde les deux variantes ; le score prend la meilleure, avec une petite pénalité pour la variante improbable. Les élisions écrites (`j'suis`, `d'puis`, `l'sommeil`) sont déjà dans le texte, et c'est une chance. |
| **Accent régional** | IAM, Akhenaton, Shurik'N (~310 textes) : l'accent marseillais prononce beaucoup plus de e muets. | Le réglage `e_muet_final` est dans la config : tu le changes et tu compares à l'oreille. Un profil par artiste viendra plus tard s'il le faut. |
| **Liaisons** | Le rap fait peu de liaisons, sauf les obligatoires (`les‿amis`, `on‿a`). | Seulement les liaisons obligatoires (après un déterminant ou un pronom) ; les facultatives deviennent des variantes. En fin de vers, la question ne se pose presque jamais. |
| **Homographes** | `fils` (/fis/ ou /fil/), `est`, `plus` (/ply/ ou /plys/), `couvent`, `président`. | Lexique donne plusieurs prononciations ; on choisit selon la nature du mot et la fréquence, sinon on garde les deux variantes avec une confiance plus basse. |
| **Argot / verlan / noms propres** | Lexique ne les connaît pas, et espeak se trompe parfois (`te-trai`, `ze-on`, `Bygmalion`). | espeak, une confiance plus basse, et une **liste « mots incertains »** générée à chaque analyse et triée par fréquence. Tu corriges les 50 premiers et la majorité des cas est réglée. |
| **Anglicismes** | `flow`, `game`, `money` dits « à la française ». | Petit lexique d'anglicismes francisés, puis espeak-en en dernier recours. |
| **Trop de détections** | Le français a ~16 voyelles, donc des assonances « par hasard » partout. | Pondération par la rareté du son, plus une **comparaison avec le hasard** : on mélange les vers et on regarde combien de « rimes » restent. Le seuil par défaut est réglé pour en laisser très peu. |
| **Segmentation** | Fausses fins de vers à cause des lignes coupées ; couplets de 395 lignes. | Voir le tableau de saleté. Les cas douteux sont marqués `needs_review` et visibles dans le HTML. |
| **Biais de la boucle de validation** | Tu ne juges que ce que je te montre, donc mes **oublis** échappent à l'évaluation. | La page de validation permet d'**ajouter une rime manquée** (sélection de deux passages). En plus, tu annotes entièrement 2 ou 3 couplets, sans regarder mes propositions, pour mesurer ce que je rate. |
| **Installation sous Windows** | espeak-ng à installer (MSI) ; Python 3.14 très récent ; Smart App Control peut bloquer des modules compilés. | Une skill `win-smart-app-control` existe déjà pour ce cas. Si un paquet coince sur 3.14, on fige Python 3.12 dans `uv`. |

---

## 5. La boucle de validation (elle remplace l'étape 5 d'origine)

Tu as choisi de ne pas étiqueter 150 paires à l'aveugle et de ne pas faire étiqueter des milliers de paires par `claude -p`. Le principe : **je cherche les rimes, je te les montre, tu valides ; si tu ne valides pas, tu m'expliques comment les trouver.**

À chaque tour :
1. **Je lance la détection** sur un lot de textes et je te montre le surligneur.
2. **Tu écoutes et tu juges** : un clic ✓ (« ça rime ») ou ✗ (« ça rime pas »), ou bien tu sélectionnes deux passages que j'ai ratés. Chaque verdict va dans `judgment`.
3. **Quand tu dis non, tu m'expliques à l'oral ce que tu entends.** Je traduis ça en règle, en poids ou en correction de prononciation, et je l'écris dans **`REGLES.md`**, un journal lisible : *« Règle 7 : é et è comptent comme le même son. Pourquoi : … Validée le … »*. Tu gardes ainsi la trace de chaque décision sans lire le code.
4. **`rimes eval`** relance tout sur l'ensemble de tes verdicts passés et affiche avant/après : précision (part de mes rimes qui sont justes), rappel (part des rimes que tu entends et que j'ai trouvées), et la liste des verdicts qui ont changé de camp. **Une modification qui fait baisser le score sur tes anciens verdicts n'est pas gardée**, sauf si tu tranches.
5. Pas d'entraînement automatique pour l'instant : on ajuste les poids **à la main** dans `config.toml`, et `rimes eval` dit si c'est mieux ou pire. Un ajustement automatique sur tes verdicts restera possible plus tard, si on en a besoin.

**Le jeu d'évaluation existe dès le jour 1 :** `eval/` contient la liste des textes de référence, et tes verdicts sont stockés dans `rimes.db` et exportés aussi en `eval/verdicts.jsonl` (lisible et sauvegardable). On met de côté 1 ou 2 textes qui ne servent **jamais** au réglage, uniquement au contrôle final, pour vérifier qu'on n'apprend pas tes 6 textes par cœur.

---

## 6. Mesures (par couplet et par texte)

| Mesure | Définition |
|---|---|
| Densité de rimes | syllabes qui riment (au-dessus du seuil) ÷ syllabes totales |
| Longueur moyenne | nombre moyen de syllabes par rime (les multis font monter la moyenne) |
| Richesse (rimes finales) | phonèmes identiques à partir de la dernière voyelle : 1 = pauvre (`ami / joli`), 2 = suffisante (`tambour / toujours`), 3 et plus = riche (`rivage / ravage`) |
| Part de rimes internes | rimes internes ÷ toutes les rimes |
| Bonus gratuit | schéma des rimes finales (AABB, ABAB…), plus longue chaîne sur un même son |

Toutes les mesures dépendent du seuil choisi : on les calcule au seuil par défaut, et le HTML les recalcule quand tu bouges le curseur.

---

## 7. Premier jalon : le surligneur sur 5 ou 6 textes

**Objectif :** tu ouvres un fichier HTML, tu lances le morceau, tu lis en écoutant et tu me dis ce qui est faux.

**Livrables :**
1. Le projet est installé (`uv`), espeak-ng aussi, et Lexique est téléchargé.
2. `rimes ingest` sur tes 6 textes : découpage en sections, vers et mots, stocké dans `rimes.db` (originaux non modifiés).
3. Phonétique de chaque vers, **affichable sous la ligne** (touche `P`) pour vérifier la transcription avant même de parler de rimes. Les mots à faible confiance sont soulignés en rouge.
4. Détection des 5 types de rimes avec un premier jeu de poids écrits à la main.
5. **Le surligneur**, un fichier `out/<titre>.html` par texte et une page d'index :
   - couleur = famille de sons (la même famille garde la même couleur dans tout le texte) ;
   - intensité = force de la rime ;
   - trait **plein** = rime finale, **pointillé** = rime interne ;
   - **curseur de seuil**, avec les mesures recalculées en direct ;
   - **curseur de distance maximale**, qui démarre à 4 vers (voir la règle 9 de `REGLES.md` : au-delà, les multis arrivent surtout par hasard) et va jusqu'à « tout le texte » ;
   - cases à cocher par type (exacte, assonance, consonance, multi) ;
   - au survol : les deux passages liés, leur phonétique, le type, le score et le détail du calcul.
6. La liste des « mots incertains » des 6 textes, à corriger si tu veux.

**Ce qui est terminé quand :** tu as écouté les 6 morceaux avec le surligneur ouvert et tu m'as fait tes premiers retours. Ces retours deviennent les premiers verdicts et les premières lignes de `REGLES.md`.

**Pas dans ce jalon :** la page de validation par clics (jalon 2), puis le passage sur tout le corpus (jalon 3).

**Ma proposition de 6 textes**, choisis pour couvrir des difficultés différentes (tu peux en changer) :
| Texte | Pourquoi |
|---|---|
| IAM — *Demain, c'est loin* | Long, très dense en multisyllabiques, accent marseillais |
| MC Solaar — *Nouveau western* | Jeux de mots, rimes riches et internes |
| Oxmo Puccino — *L'enfant seul* | Rimes plus lentes et narratives : bon test des faux positifs |
| Seth Gueko — *Fils de Jack Mess* | Argot et noms propres |
| Hugo TSR — *Fenêtre sur rue* | Style « kickeur », très régulier |
| Akhenaton — *Musique de la jungle* | Le texte le plus sale (vers coupés, HTML) : crash-test du nettoyage |

---

## 8. Questions pour toi avant de commencer

1. ~~Les 6 textes~~ → **Décidé : ma liste de 6.**
2. ~~Installer espeak-ng~~ → **Décidé : je l'installe avec `winget`.**
3. ~~Même mot répété~~ → **Décidé : c'est une rime, mais faible et affichée en gris.**
4. ~~Distance maximale~~ → **Décidé : aucune limite.** Si ça rime, on le détecte, même entre la ligne 1 et la ligne 52. La distance ne change pas le score ; un curseur dans le HTML sert seulement à filtrer l'affichage. *Mise à jour après les premiers essais :* ce curseur démarre à 4 vers au lieu de « tout le texte », parce qu'à toute distance on voyait surtout des coïncidences (règle 9 de `REGLES.md`). Rien n'est perdu : tout est détecté et stocké.
5. ~~Littérature~~ → **Décidé : de la poésie en vers, plus tard.** Le schéma texte → strophe → vers convient tel quel ; il suffira d'un lecteur pour ce nouveau format de fichiers. On pourra alors ajouter un profil de prononciation « poésie classique » (e muets prononcés, diérèses), qui sera un simple réglage de la config.

Choix déjà faits par défaut (dis-le si tu n'es pas d'accord) : le projet est dans `Documents\entrepot-rimes` ; v1 en français uniquement ; e muet final non prononcé par défaut ; `claude -p` retiré de la boucle ; tous les réglages dans `config/`.

---

## Plus tard (hors du détecteur)

- **Déséquilibre entre artistes.** Dès qu'on fera des statistiques sur le corpus ou un ajustement automatique, IAM (204 textes) pèsera bien plus que les artistes avec 1 ou 2 titres. Il faudra pondérer par artiste ou échantillonner. Aujourd'hui, ça n'a aucun effet : le détecteur analyse chaque texte seul.
- Statistiques par artiste et sur l'ensemble du corpus.
- Littérature française.
- Ajustement automatique des poids à partir de tes verdicts.
- Flow et rythme grâce à `lyrics_synced`.
- Textes en anglais.
