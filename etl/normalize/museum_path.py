"""The country a museum itself prints beside a place: "Nassau (Allemagne->Rhénanie-Palatinat)".

Used by split_origin_places.py (a part may not land in another country) and by
audit/audit_countries.py. Only names of one present-day country are listed; anything else
in a path ("Proche-Orient", "Nubie") says nothing.
"""
import re

FRENCH = {
    "Afghanistan": "Afghanistan", "Afrique du Sud": "South Africa", "Albanie": "Albania", "Algérie": "Algeria",
    "Allemagne": "Germany", "Angleterre": "United Kingdom", "Arabie saoudite": "Saudi Arabia", "Arménie": "Armenia",
    "Autriche": "Austria", "Azerbaïdjan": "Azerbaijan", "Bahreïn": "Bahrain", "Belgique": "Belgium",
    "Bulgarie": "Bulgaria", "Chine": "China", "Chypre": "Cyprus", "Croatie": "Croatia", "Danemark": "Denmark",
    "Écosse": "United Kingdom", "Égypte": "Egypt", "Egypte": "Egypt", "Espagne": "Spain", "France": "France",
    "Géorgie": "Georgia", "Grande-Bretagne": "United Kingdom", "Royaume-Uni": "United Kingdom", "Grèce": "Greece",
    "Hongrie": "Hungary", "Inde": "India", "Irak": "Iraq", "Iraq": "Iraq", "Iran": "Iran", "Irlande": "Ireland",
    "Israël": "Israel", "Italie": "Italy", "Japon": "Japan", "Jordanie": "Jordan", "Koweït": "Kuwait",
    "Liban": "Lebanon", "Libye": "Libya", "Malte": "Malta", "Maroc": "Morocco", "Oman": "Oman",
    "Ouzbékistan": "Uzbekistan", "Pakistan": "Pakistan", "Palestine": "Palestine", "Pays-Bas": "Netherlands",
    "Pologne": "Poland", "Portugal": "Portugal", "République tchèque": "Czechia", "Roumanie": "Romania",
    "Russie": "Russia", "Serbie": "Serbia", "Slovénie": "Slovenia", "Soudan": "Sudan", "Suède": "Sweden",
    "Suisse": "Switzerland", "Syrie": "Syria", "Tadjikistan": "Tajikistan", "Tunisie": "Tunisia",
    "Turkménistan": "Turkmenistan", "Turquie": "Turkey", "Ukraine": "Ukraine", "Yémen": "Yemen",
    "Angola": "Angola", "Argentine": "Argentina", "Australie": "Australia", "Bénin": "Benin", "Birmanie": "Myanmar",
    "Bolivie": "Bolivia", "Bosnie-Herzégovine": "Bosnia and Herzegovina", "Brésil": "Brazil", "Burkina Faso": "Burkina Faso",
    "Cambodge": "Cambodia", "Cameroun": "Cameroon", "Canada": "Canada", "Chili": "Chile", "Colombie": "Colombia",
    "Corée": "Korea", "Côte d'Ivoire": "Côte d'Ivoire", "Djibouti": "Djibouti", "Équateur": "Ecuador", "Equateur": "Ecuador",
    "Érythrée": "Eritrea", "Etats-Unis": "United States", "États-Unis": "United States", "Éthiopie": "Ethiopia",
    "Ethiopie": "Ethiopia", "Fidji": "Fiji", "Finlande": "Finland", "Gabon": "Gabon", "Gambie": "The Gambia", "Ghana": "Ghana",
    "Guatemala": "Guatemala", "Guinée équatoriale": "Equatorial Guinea", "Guinée": "Guinea", "Haïti": "Haiti",
    "Hollande": "Netherlands", "Indonésie": "Indonesia", "Islande": "Iceland", "Kazakhstan": "Kazakhstan", "Kenya": "Kenya",
    "Laos": "Laos", "Liberia": "Liberia", "Macédoine": "North Macedonia", "Madagascar": "Madagascar", "Malaisie": "Malaysia",
    "Mali": "Mali", "Mauritanie": "Mauritania", "Mexique": "Mexico", "Mongolie": "Mongolia", "Mozambique": "Mozambique",
    "Namibie": "Namibia", "Népal": "Nepal", "Niger": "Niger", "Nigéria": "Nigeria", "Nigeria": "Nigeria", "Norvège": "Norway",
    "Nouvelle-Zélande": "New Zealand", "Nouvelle-Calédonie": "New Caledonia", "Ouganda": "Uganda", "Pays Bas": "Netherlands",
    "Pérou": "Peru", "Philippines": "Philippines", "Polynésie française": "French Polynesia",
    "République centrafricaine": "Central African Republic", "République démocratique du Congo": "Democratic Republic of the Congo",
    "République du Congo": "Republic of the Congo", "Rwanda": "Rwanda", "Sénégal": "Senegal", "Sierra Leone": "Sierra Leone",
    "Somalie": "Somalia", "Sri Lanka": "Sri Lanka", "Tanzanie": "Tanzania", "Tchad": "Chad", "Thaïlande": "Thailand",
    "Tibet": "China", "Togo": "Togo", "Vietnam": "Vietnam", "Zambie": "Zambia", "Zimbabwe": "Zimbabwe",
}
# UN usage decides between these, not the museum's hierarchy (METHODOLOGY).
NOT_COMPARED = {"Israel", "Palestine"}
# An Azerbaijani region of Iran and the like: the name is not the country's.
REGION_NAMES = re.compile(r"Azerbaïdjan \(région\)")


def path_countries(raw):
    """One set of countries per place the museum names; an empty set where it names none.
    None when a place has no path, so nothing can be concluded about the record."""
    out = []
    for part in REGION_NAMES.sub("", raw or "").split(";"):
        paths = [p for p in re.findall(r"\(([^()]*->[^()]*)\)", part)]
        if not paths:
            return None
        names = [n.strip() for p in paths for s in p.split("->") for n in s.split("=")]
        out.append({FRENCH[n] for n in names if n in FRENCH})
    return out or None


def contradicts(raw, country):
    """The museum gives a country for every place it names, and `country` is none of them."""
    paths = path_countries(raw)
    if not paths or not country or country in NOT_COMPARED or not all(paths):
        return False
    named = set().union(*paths)
    return country not in named and not named & NOT_COMPARED
