# Règles du détecteur : le journal

Chaque règle dit **ce que fait le détecteur**, **pourquoi**, et **quel réglage la contrôle** (dans `config/`).
Quand tu rejettes une rime ou que tu en signales une manquée, la correction arrive ici avec la date.

## Décisions de départ (1er décembre 2026)

1. **Si ça rime, on le détecte, à n'importe quelle distance.** La ligne 1 peut rimer avec la ligne 52, et la distance ne change pas la force de la rime.
   *Réglage :* `detection.fenetre_vers = 0`, `score.proximite = 0`.
2. **Même mot répété (toujours / toujours) = rime faible, en gris.** Elle est cachée au seuil par défaut et réapparaît quand tu baisses le curseur de force.
   *Réglage :* `score.identite_facteur = 0.6`.
3. **Une ligne de refrain n'est jamais comparée à sa propre copie.** Sinon chaque refrain produirait une fausse « rime parfaite » avec lui-même. Les rimes *à l'intérieur* du refrain sont trouvées normalement.
   *Réglage :* `detection.comparer_copies = false`.
4. **Les backs entre parenthèses ne riment pas, et ne sont pas la fin du vers.** Dans `on tente tout (ouais gros)`, le vers finit sur « tout ».
   *Réglage :* `decoupage.ignorer_backs = true`.
5. **Un vers coupé en deux est recollé** (la ligne suivante commence en minuscule et la précédente n'a pas de point final), sauf si plus de 30 % du texte commence en minuscule : c'est alors le style du texte. Les vers recollés sont signalés ⚠ dans la phonétique.
   *Réglages :* `decoupage.fusion_vers_coupes`, `decoupage.fusion_max_part_minuscules`.

## Ajoutées en regardant les 6 premiers textes (1er décembre 2026)

6. **Une rime ne se termine jamais sur un petit mot** (les, est, de, que…). L'accent tombe sur les vrais mots. Exemples rejetés : « cheval **est** / la ruée », « connaît / dort, **les** ».
   *Réglages :* `detection.fin_sur_mot_outil = false`, la liste `detection.mots_outils`.
7. **Une rime ne se termine jamais sur un e muet** (le, que, ce).
   *Réglage :* `detection.fin_sur_e_muet = false`.
8. **La fin de la dernière syllabe compte beaucoup.** En français, la rime, c'est la dernière voyelle et ce qui la suit. Exemple : « les plaines / western » ont la même voyelle mais pas la même fin, donc la rime est faible (0,54 au lieu de 0,61).
   *Réglages :* `score.coda = 0.25`, `score.durete_coda = 2.0`.
9. **À l'affichage, le curseur de distance démarre à 4 vers.** Le détecteur trouve tout et garde tout, mais à toute distance les multis de 3 syllabes arrivent surtout par hasard. Dans « Demain, c'est loin » (2 500 syllabes), il y aurait ~1 500 coïncidences, comme « gamberger / enterrés » à 153 vers d'écart. Les rimes proches, elles, sont réelles : « pactole / pas drôle », « malin / matin », « saisons / béton ». Pousse le curseur à fond pour tout voir.
   *Réglage :* `affichage.distance_max_defaut = 4` (0 = tout afficher).

## Tes premiers verdicts : « 2 Minutes Pour Conclure », Hugo TSR (1er décembre 2026)

10. **Consonance aussi à l'intérieur du vers, et la voyelle différente n'est pas une faute.** « tout **rouge** / d'la **rage** » : mêmes consonnes ʁ_ʒ autour d'une voyelle différente. Avant, il fallait 3 consonnes à l'intérieur du vers, et le score comptait la voyelle différente comme un défaut alors que c'est le principe même de la consonance.
   *Réglages :* `detection.consonance_interne_min_consonnes = 2`, `score.consonance_facteur`.
11. **Une multi de 3 syllabes ou plus peut finir sur un petit mot.** « d'un **nudiste** / des **instrus qui** » (œ̃ y i / ɛ̃ y i). La règle 6 reste vraie pour les rimes courtes.
   *Réglage :* `detection.fin_sur_mot_outil_multi_min = 3` (0 = jamais).
12. **Deux bouts qui riment côte à côte font UNE rime, plus riche.** « 18**ème bombe** / **tiennent bon** » était affiché en deux rimes (18ème/tiennent, bombe/bon). C'est maintenant une seule rime de 3 syllabes, plus forte que chaque bout (0,68 au lieu de 0,56).
   *Réglage :* `score.bonus_fusion = 0.5` (force = meilleur bout + 0,5 × ce qui lui manque × deuxième bout).

Effet sur les 6 textes de référence : +1 à +4 % de rimes affichées, pas d'inondation.
