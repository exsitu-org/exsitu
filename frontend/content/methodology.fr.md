# Méthodologie

Comment exsitu lit les lieux d’origine et les place sur la carte. Les scripts se trouvent dans le [dépôt ouvert](https://github.com/exsitu-org/exsitu).

## 1. Lecture des notices

- Nous lisons des données ouvertes, des exports de catalogues et des pages publiques de collections. La page [Collections](/collections) indique la voie utilisée pour chacune.
- « Ex situ » signifie que l’institution de conservation ne se trouve pas au lieu d’origine documenté. Cela ne dit rien de la façon dont l’artefact y est arrivé.
- L’« origine » est le lieu consigné par l’institution : là où l’artefact a été trouvé, fabriqué ou utilisé. Nous lisons un champ par source et ne le réinterprétons pas.
- Le numéro d’inventaire, le lien vers la source et le nom de lieu tel qu’il est écrit restent attachés à chaque notice.

{{origins}}

## 2. Localisation des lieux sur la carte

- Les noms de lieux sont rapprochés de graphies connues et du répertoire toponymique GeoNames. Nous ne devinons pas : les lieux ambigus sont signalés.
- Les lieux portent leur nom actuel, suivi d’un nom plus ancien du lieu : Al-Shirqat (Assur). Les noms donnés par les administrations coloniales ne sont pas affichés.
- Une unité historique qui s’étend sur plusieurs pays apparaît sous chacun d’eux. Une région comme la Polynésie forme un point à elle seule. Les régions sont nommées d’après la géographie : « Near East » (Proche-Orient) devient Asie du Sud-Ouest et Afrique du Nord.
- « ? » signifie que l’attribution de l’institution est incertaine. Une notice avec plusieurs origines possibles apparaît sous chacune et compte une seule fois dans les totaux.
- Quand un point enregistré contredit sa source, nous retirons le point et l’artefact reste non localisé.

Chaque point porte l’une de ces précisions.

{{precision}}

## 3. Noms de pays

Les noms de pays suivent l’usage des Nations unies et de la Cour internationale de Justice, appliqué de la même façon à tous les pays. Les cas sont énumérés dans [METHODOLOGY.md](https://github.com/exsitu-org/exsitu/blob/main/METHODOLOGY.md). Les pays ne sont pas colorés selon le nombre d’artefacts : les frontières actuelles diffèrent souvent de celles de l’époque où un artefact a été fait.

## 4. Dates et année d’acquisition

- Les dates sont celles de l’institution, avec la précision qu’elle donne. Les artefacts sans date restent visibles.
- L’année d’acquisition est celle où un artefact est entré dans l’institution qui le conserve. Toutes les sources ne l’indiquent pas.

## 5. Lacunes et limites {#limits}

- Les notices comportent souvent des lieux ambigus, des régions très vastes ou aucune date. Nous n’inventons pas de précision.
- L’index est un instantané. La notice actuelle de l’institution peut différer.
- Nous n’affichons ni collectionneurs, ni donateurs, ni titres, ni descriptions, et n’ajoutons pas de catégories. Le lien source mène à la notice de l’institution.
- Les images se chargent depuis le serveur de l’institution, avec son crédit. Les œuvres encore protégées par le droit d’auteur ne montrent que leur numéro d’inventaire.

## 6. Corrections

Utilisez « Envoyer un commentaire » sur la page d’un artefact, ou écrivez à [contact@exsitu.org](mailto:contact@exsitu.org) en indiquant le numéro d’inventaire, l’institution et l’erreur. Nous vérifions dans la notice de l’institution.

## 7. Linked Art et CIDOC-CRM {#linked-art}

L’API de données liées utilise Linked Art, qui s’appuie sur CIDOC-CRM. Des identifiants Wikidata et GeoNames sont ajoutés quand une correspondance existe.

{{linked-art}}
