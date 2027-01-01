// German, French and Turkish wording for the datings museums write in English ("1st quarter of the
// 6th century BCE; late 5th century BCE"). A dating is translated whole or not at all: when
// any piece isn't understood the result is null, and the source's own wording is shown.

type Lang = "de" | "tr" | "fr"
type Names = [de: string, tr: string, fr: string]
const AT: Record<Lang, 0 | 1 | 2> = { de: 0, tr: 1, fr: 2 }
type Era = "BCE" | "CE" | undefined
type Atom = { approx: boolean; part?: string; ord?: number; n: string; unit: "year" | "decade" | "century" | "millennium" | "open"; era: Era }

const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: 0 }
const PIECES: Record<string, number> = { quarter: 4, half: 2, third: 3 }

// Periods with one settled name in all three languages; the rest stay in the source's wording.
const PERIODS: Record<string, Names> = {
  "byzantine period": ["Byzantinische Zeit", "Bizans dönemi", "période byzantine"],
  "roman period": ["Römische Zeit", "Roma dönemi", "période romaine"],
  "roman imperial": ["Römische Kaiserzeit", "Roma İmparatorluk dönemi", "époque impériale romaine"],
  "ptolemaic period": ["Ptolemäische Zeit", "Ptolemaios dönemi", "période ptolémaïque"],
  "hellenistic": ["Hellenistisch", "Helenistik", "hellénistique"],
  "hellenistic period": ["Hellenistische Zeit", "Helenistik dönem", "période hellénistique"],
  "islamic period": ["Islamische Zeit", "İslam dönemi", "période islamique"],
  "early islamic period": ["Frühislamische Zeit", "Erken İslam dönemi", "début de la période islamique"],
  "late period": ["Spätzeit", "Geç Dönem", "Basse Époque"],
  "old kingdom": ["Altes Reich", "Eski Krallık", "Ancien Empire"],
  "middle kingdom": ["Mittleres Reich", "Orta Krallık", "Moyen Empire"],
  "new kingdom": ["Neues Reich", "Yeni Krallık", "Nouvel Empire"],
  "first intermediate period": ["Erste Zwischenzeit", "Birinci Ara Dönem", "Première Période intermédiaire"],
  "second intermediate period": ["Zweite Zwischenzeit", "İkinci Ara Dönem", "Deuxième Période intermédiaire"],
  "third intermediate period": ["Dritte Zwischenzeit", "Üçüncü Ara Dönem", "Troisième Période intermédiaire"],
  "predynastic period": ["Prädynastische Zeit", "Hanedan öncesi dönem", "période prédynastique"],
  "ramesside period": ["Ramessidenzeit", "Ramses dönemi", "époque ramesside"],
  "neolithic": ["Neolithikum", "Neolitik", "Néolithique"],
  "bronze age": ["Bronzezeit", "Tunç Çağı", "âge du bronze"],
  "early bronze age": ["Frühbronzezeit", "Erken Tunç Çağı", "âge du bronze ancien"],
  "middle bronze age": ["Mittelbronzezeit", "Orta Tunç Çağı", "âge du bronze moyen"],
  "late bronze age": ["Spätbronzezeit", "Geç Tunç Çağı", "âge du bronze récent"],
  "iron age": ["Eisenzeit", "Demir Çağı", "âge du fer"],
  "achaemenid": ["Achämenidisch", "Ahameniş dönemi", "achéménide"],
  "parthian": ["Parthisch", "Part dönemi", "parthe"],
  "sasanian": ["Sasanidisch", "Sasani dönemi", "sassanide"],
  "seleucid": ["Seleukidisch", "Seleukos dönemi", "séleucide"],
  "first dynasty of babylon": ["Erste Dynastie von Babylon", "Birinci Babil Hanedanı", "première dynastie de Babylone"],
  "undated": ["undatiert", "tarihsiz", "sans date"],
  "date not determined": ["Datierung unbestimmt", "tarihi belirlenmemiş", "date indéterminée"],
  ...Object.fromEntries(["Nara", "Heian", "Kamakura", "Muromachi", "Momoyama", "Edo", "Meiji", "Taishō", "Taisho", "Shōwa", "Showa", "Heisei", "Goryeo", "Joseon", "Kushan", "Ubaid", "Uruk", "Ottoman", "Safavid", "Mughal", "Qajar", "Timurid", "Mamluk", "Abbasid", "Fatimid"]
    .map((d) => [`${d.toLowerCase()} period`, [`${{ Ottoman: "Osmanische ", Safavid: "Safawidische ", Mughal: "Mogul-", Qajar: "Kadscharen", Timurid: "Timuridische ", Mamluk: "Mamlukische ", Abbasid: "Abbasidische ", Fatimid: "Fatimidische ", Kushan: "Kuschana-" }[d] ?? `${d}-`}${d === "Qajar" ? "zeit" : "Zeit"}`,
      `${{ Ottoman: "Osmanlı", Safavid: "Safevi", Mughal: "Babür", Qajar: "Kaçar", Timurid: "Timurlu", Mamluk: "Memlük", Abbasid: "Abbasi", Fatimid: "Fatımi" }[d] ?? d} dönemi`,
      { Nara: "époque de Nara", Heian: "époque de Heian", Kamakura: "époque de Kamakura", Muromachi: "époque de Muromachi", Momoyama: "époque Momoyama", Edo: "époque d’Edo", Meiji: "ère Meiji", Taishō: "ère Taishō", Taisho: "ère Taisho", Shōwa: "ère Shōwa", Showa: "ère Showa", Heisei: "ère Heisei", Kushan: "période kouchane", Ubaid: "période d’Obeïd", Uruk: "période d’Uruk", Ottoman: "période ottomane", Safavid: "période safavide", Mughal: "période moghole", Qajar: "période kadjare", Timurid: "période timouride", Mamluk: "période mamelouke", Abbasid: "période abbasside", Fatimid: "période fatimide" }[d] ?? `période ${d}`] as Names])),
  ...Object.fromEntries(["Han", "Tang", "Song", "Yuan", "Ming", "Qing"].map((d) => [`${d.toLowerCase()} dynasty`, [`${d}-Dynastie`, `${d} Hanedanı`, `dynastie ${d}`] as Names])),
}

// What a dating is about, before a comma or colon: "text, ca. 1500; borders, 17th century".
const PARTS: Record<string, Names> = {
  "text": ["Text", "metin", "texte"], "border": ["Rahmen", "bordür", "bordure"], "borders": ["Rahmen", "bordürler", "bordures"], "painting": ["Malerei", "resim", "peinture"],
  "paintings": ["Malereien", "resimler", "peintures"], "folio": ["Blatt", "yaprak", "folio"], "binding": ["Einband", "cilt", "reliure"], "calligraphy": ["Kalligrafie", "hat", "calligraphie"],
  "manuscript": ["Handschrift", "yazma", "manuscrit"], "illustrations": ["Illustrationen", "resimler", "illustrations"], "illuminations": ["Illuminationen", "tezhip", "enluminures"],
  "frame": ["Rahmen", "çerçeve", "cadre"], "mount": ["Fassung", "montür", "monture"], "mounts": ["Fassungen", "montürler", "montures"], "lid": ["Deckel", "kapak", "couvercle"],
  "cover": ["Deckel", "kapak", "couverture"], "design": ["Entwurf", "tasarım", "conception"], "designed": ["entworfen", "tasarım", "conçu"], "made": ["hergestellt", "yapım", "fabriqué"],
  "printed": ["gedruckt", "baskı", "imprimé"], "published": ["veröffentlicht", "yayım", "publié"], "cast": ["gegossen", "döküm", "fondu"], "carved": ["geschnitzt", "oyma", "sculpté"],
}
const COUNTRIES: Record<string, Names> = { china: ["China", "Çin", "Chine"], japan: ["Japan", "Japonya", "Japon"], korea: ["Korea", "Kore", "Corée"] }

const ATOM = /^(c\. )?(?:(early|mid|late)[ -](?:the )?|(?:([1-4])(?:st|nd|rd|th)|(first|second|third|fourth|last)) (quarter|half|third) (?:of )?(?:the )?)?(\d{1,4}(?:\/\d{1,4})?)(st|nd|rd|th|s|\.)?(?: (century|millennium))?(?: (BCE|CE))?$/i

function atom(s: string): Atom | null {
  const m = ATOM.exec(s)
  if (!m) return null
  const [, approx, when, digit, word, piece, n, suffix, unitWord, era] = m
  const ordinal = !!suffix && suffix !== "s"
  if (unitWord && !ordinal) return null
  const unit = unitWord ? (unitWord.toLowerCase() as "century" | "millennium") : ordinal ? "open" : suffix === "s" ? "decade" : "year"
  if (unit === "year" && (when || piece)) return null
  if (unit === "decade" && (piece || era || !/0$/.test(n))) return null
  if (unit !== "year" && n.includes("/")) return null
  let ord: number | undefined
  if (piece) {
    const of = PIECES[piece.toLowerCase()]
    ord = digit ? Number(digit) : ORDINALS[word.toLowerCase()] || of
    if (ord > of) return null
  }
  return { approx: !!approx, part: (when ?? piece)?.toLowerCase(), ord, n, unit, era: era?.toUpperCase() as Era }
}

const TR_ORDINALS = ["", "ilk", "ikinci", "üçüncü", "dördüncü"]
const TR_PIECE: Record<string, string> = { quarter: "çeyreği", half: "yarısı", third: "üçte biri" }
const TR_WHEN: Record<string, string> = { early: "başı", mid: "ortası", late: "sonu" }
const FR_PIECE: Record<string, string> = { quarter: "quart", half: "moitié", third: "tiers" }
const FR_WHEN: Record<string, string> = { early: "début", mid: "milieu", late: "fin" }
const frOrdinal = (n: string) => n.replace(/\d+/g, (d) => `${d}${d === "1" ? "er" : "e"}`).replace(/\./g, "")
const DE_PIECE: Record<string, string> = { quarter: "Viertel", half: "Hälfte", third: "Drittel" }
const DE_WHEN: Record<string, string> = { early: "Anfang", mid: "Mitte", late: "Ende" }

// 1800'ler, 1810'lar: the ending follows the last word of the number read aloud.
const trPlural = (n: string) => (/[13469]0$/.test(n) ? "lar" : "ler")

function say(a: Atom, lang: Lang, mixed: boolean): string {
  // Centuries carry CE only next to a BCE one; a year keeps whatever the museum wrote.
  const era = a.era === "CE" && a.unit !== "year" && !mixed ? undefined : a.era
  const chr = era ? (era === "BCE" ? " v. Chr." : " n. Chr.") : ""
  if (lang === "de") {
    const approx = a.approx ? "ca. " : ""
    if (a.unit === "year") return `${approx}${a.n}${chr}`
    const lead = a.part ? (a.ord ? `${a.ord}. ${DE_PIECE[a.part]}` : DE_WHEN[a.part]) : ""
    if (a.unit === "decade") return `${approx}${lead ? `${lead} der ` : ""}${a.n}er Jahre`
    const unit = a.unit === "century" ? "Jahrhundert" : "Jahrtausend"
    return `${approx}${lead ? `${lead} des ${a.n}. ${unit}s` : `${a.n}. ${unit}`}${chr}`
  }
  if (lang === "fr") {
    const approx = a.approx ? "vers " : ""
    const chr = era ? (era === "BCE" ? " av. J.-C." : " apr. J.-C.") : ""
    if (a.unit === "year") return `${approx}${a.n}${chr}`
    const half = a.part === "half"
    const lead = a.part ? (a.ord ? `${a.ord}${a.ord === 1 ? (half ? "re" : "er") : "e"} ${FR_PIECE[a.part]}` : FR_WHEN[a.part]) : ""
    const the = half || a.part === "late" ? "la " : "le "
    if (a.unit === "decade") return `${approx}${lead ? `${approx && the}${lead} des` : approx && "les"}${lead || approx ? " " : ""}années ${a.n}`
    const many = /[–]/.test(a.n) ? "s" : ""
    const unit = `${frOrdinal(a.n)} ${a.unit === "century" ? "siècle" : "millénaire"}${many}${chr}`
    return `${approx}${lead ? `${approx && the}${lead} du ` : approx && "le "}${unit}`
  }
  const lead = `${a.approx ? "yaklaşık " : ""}${era ? (era === "BCE" ? "MÖ " : "MS ") : ""}`
  if (a.unit === "year") return `${lead}${a.n}`
  if (a.unit === "decade") {
    const plural = `${a.n}'${trPlural(a.n)}`
    return `${lead}${plural}${a.part ? `${plural.endsWith("lar") ? "ın" : "in"} ${TR_WHEN[a.part]}` : ""}`
  }
  const unit = a.unit === "century" ? "yüzyıl" : "binyıl"
  if (!a.part) return `${lead}${a.n}. ${unit}`
  if (!a.ord) return `${lead}${a.n}. ${unit} ${TR_WHEN[a.part]}`
  const last = a.ord === PIECES[a.part] && a.ord > 2
  return `${lead}${a.n}. ${unit}ın ${last ? "son" : TR_ORDINALS[a.ord]} ${TR_PIECE[a.part]}`
}

function range(s: string, lang: Lang, mixed: boolean): string | null {
  for (const sep of s.matchAll(/ ?[–—-] ?| to |(?<=\d(?:st|nd|rd|th|\.))\/(?=\d)/g)) {
    const from = atom(s.slice(0, sep.index))
    const to = atom(s.slice(sep.index + sep[0].length))
    if (!from || !to || to.unit === "open") continue
    // "late 19th–early 20th century BCE": the first end takes its unit and era from the second.
    if (from.unit === "open") from.unit = to.unit === "century" || to.unit === "millennium" ? to.unit : "open"
    if (from.unit === "open" || from.unit !== to.unit) return null
    if (!from.era) from.era = to.era
    if (from.era === "BCE" && !to.era) return null // "600 BCE – 400": which side is meant isn't said
    if (!to.era) to.era = from.era
    if (!from.part && !to.part && !to.approx && from.era === to.era && from.unit !== "decade") {
      const slash = sep[0] === "/" ? "/" : "–"
      const n = from.unit === "year" ? `${from.n}${slash}${to.n}` : `${from.n}.${slash}${to.n}`
      return say({ ...from, n }, lang, mixed)
    }
    return `${say(from, lang, mixed)} – ${say(to, lang, mixed)}`
  }
  return null
}

function phrase(s: string, lang: Lang, mixed: boolean): string | null {
  const again = (x: string) => phrase(x.trim(), lang, mixed)
  const de = lang === "de"
  const fr = lang === "fr"
  let m: RegExpExecArray | null
  if ((m = /^(.+?)\s*\(\?\)$/.exec(s))) { const x = again(m[1]); return x && `${x} (?)` }
  if ((m = /^dated (.+)$/i.exec(s))) {
    const x = again(m[1])
    if (x && fr) return /^\d+er? (siècle|millénaire)/.test(x) ? `daté du ${x}` : /^\d/.test(x) ? `daté de ${x}` : `daté ${x}`
    return x && (de ? `datiert ${x}` : `${x} tarihli`)
  }
  if ((m = /^([a-z]+)[,:] (.+)$/i.exec(s)) && PARTS[m[1].toLowerCase()]) {
    const x = again(m[2])
    return x && `${PARTS[m[1].toLowerCase()][AT[lang]]}${fr ? "\u00a0" : ""}: ${x}`
  }
  // "1121 AH/AD 1717 (Ottoman)", "late 9th century AH/AD 15th century–10th century AH/AD 16th century"
  if (/\bAH\b/.test(s)) {
    if ((m = /^(.+?) \(([A-Za-z]+)\)$/.exec(s))) {
      const x = again(m[1])
      const named = PERIODS[m[2].toLowerCase()] ?? PERIODS[`${m[2].toLowerCase()} period`]
      return x && named ? `${x} (${named[AT[lang]]})` : null
    }
    if ((m = /^(.+? AH ?\/ ?(?:AD |A\.D\. )?.+?) ?[-–] ?(.+ AH ?\/ ?.+)$/.exec(s))) {
      const [a, b] = [again(m[1]), again(m[2])]
      return a && b && `${a} – ${b}`
    }
    if (!(m = /^(?:AH )?(.+?)(?: AH)? ?\/ ?(?:AD |A\.D\. )?(.+?)(?: CE| AD)?$/.exec(s)) || /\bAH\b/.test(m[1] + m[2])) return null
    const [a, b] = [again(m[1]), again(m[2])]
    if (a && b && fr) return `${a} de l’hégire / ${b} apr. J.-C.`
    return a && b && (de ? `${a} d. H. / ${b} n. Chr.` : `Hicri ${a} / Miladi ${b}`)
  }
  // "1971, printed 2017"
  if ((m = /^(.+?),? (printed|cast|published|made) (?:in )?((?:c\. )?\d.*)$/i.exec(s))) {
    const [a, b] = [again(m[1]), again(m[3])]
    return a && b && `${a}, ${PARTS[m[2].toLowerCase()][AT[lang]]} ${fr && /^\d/.test(b) ? "en " : ""}${b}`
  }
  if ((m = /^\((China|Japan|Korea)\) (.+)$/i.exec(s))) {
    const x = again(m[2])
    return x && `(${COUNTRIES[m[1].toLowerCase()][AT[lang]]}) ${x}`
  }
  if ((m = /^(\S+) or (earlier|later)$/.exec(s))) {
    const x = again(m[1])
    if (x && fr) return `${x} ou ${m[2] === "earlier" ? "avant" : "après"}`
    return x && `${x} ${de ? `oder ${m[2] === "earlier" ? "früher" : "später"}` : `veya ${m[2] === "earlier" ? "öncesi" : "sonrası"}`}`
  }
  // "early to mid-20th century"
  if ((m = /^(early|mid|late)[ -](?:to|or)[ -](early|mid|late)[ -](.+)$/i.exec(s))) {
    const [a, b] = [again(`${m[1]} ${m[3]}`), again(`${m[2]} ${m[3]}`)]
    return a && b && `${a} – ${b}`
  }
  if ((m = /^(probably|possibly) (.+)$/i.exec(s))) {
    const x = again(m[2])
    const maybe = m[1].toLowerCase() === "possibly"
    if (x && fr) return `${maybe ? "peut-être" : "probablement"} ${x}`
    return x && `${de ? (maybe ? "möglicherweise" : "wahrscheinlich") : (maybe ? "olasılıkla" : "muhtemelen")} ${x}`
  }
  if ((m = /^between (.+) and (.+)$/i.exec(s))) {
    const b = atom(m[2])
    const a = atom(m[1])
    if (!a || !b || a.unit !== "year" || b.unit !== "year") return null
    if (!a.era) a.era = b.era
    if (fr) return a.approx || b.approx ? null : `entre ${say(a, lang, mixed)} et ${say(b, lang, mixed)}`
    return de ? `zwischen ${say(a, lang, mixed)} und ${say(b, lang, mixed)}` : `${say(a, lang, mixed)} – ${say(b, lang, mixed)} arası`
  }
  if ((m = /^(c\. )?(in or before|not before|not after|before|after) (?:the )?(.+)$/i.exec(s))) {
    const a = atom(m[3])
    if (!a || a.part || a.unit === "decade" || a.unit === "open") return null
    const x = `${say({ ...a, approx: a.approx || !!m[1] }, lang, mixed)}`
    const word = m[2].toLowerCase()
    if (fr) {
      const year = a.unit === "year"
      const open = word === "before" ? "avant" : word === "after" ? "après" : word === "not before" ? "au plus tôt" : "au plus tard"
      if (open.startsWith("au")) return `${open} ${x.startsWith("vers") ? "" : year ? "en " : "au "}${x}`
      if (x.startsWith("vers")) return year ? `${open} ${x.slice(5)} environ` : null
      return `${open} ${year ? "" : "le "}${x}`
    }
    if (word === "not before") return `${de ? "frühestens" : "en erken"} ${x}`
    if (word === "in or before" || word === "not after") return `${de ? "spätestens" : "en geç"} ${x}`
    if (!de) return `${x} ${word === "before" ? "öncesi" : "sonrası"}`
    if (a.unit !== "year" && a.approx) return null
    return `${word === "before" ? "vor" : "nach"} ${a.unit === "year" ? "" : "dem "}${x}`
  }
  // "–" inside "in or before" ranges: "c. 1887 - in or before 1897"
  if ((m = /^(.+?) ?[–-] ?((?:in or before|before|after) .+)$/i.exec(s))) {
    const a = again(m[1])
    const b = again(m[2])
    return a && b && `${a} – ${b}`
  }
  if ((m = /^(.+?),? (or|and) (.+)$/.exec(s))) {
    const a = again(m[1])
    const b = again(m[3])
    return a && b && `${a} ${fr ? (m[2] === "or" ? "ou" : "et") : de ? (m[2] === "or" ? "oder" : "und") : (m[2] === "or" ? "veya" : "ve")} ${b}`
  }
  if ((m = /^(early |late )?(\d{1,2})(?:st|nd|rd|th) Dynasty$/i.exec(s))) {
    const when = m[1]?.trim().toLowerCase()
    if (fr) return `${when ? (when === "early" ? "début de la " : "fin de la ") : ""}${frOrdinal(m[2]).replace("1er", "1re")} dynastie`
    return de
      ? `${when ? (when === "early" ? "frühe " : "späte ") : ""}${m[2]}. Dynastie`
      : `${when ? (when === "early" ? "erken " : "geç ") : ""}${m[2]}. Hanedan`
  }
  const named = PERIODS[s.toLowerCase()]
  if (named) return named[AT[lang]]
  if ((m = /^([^(]+?),? \(([^()]+)\)$/.exec(s))) {
    const a = PERIODS[m[1].toLowerCase()] && again(m[1])
    const b = a && again(m[2])
    return a && b ? `${a} (${b})` : null
  }
  const one = atom(s)
  if (one) return one.unit === "open" ? null : say(one, lang, mixed)
  return range(s, lang, mixed)
}

/** The dating in German, French or Turkish, or null when a piece of it isn't understood. */
export function translateDating(english: string, lang: Lang): string | null {
  const s = english
    .replace(/\b(?:ca?\.|circa|around) ?(?=\S)/gi, "c. ")
    .replace(/\bBC\b/g, "BCE")
    .replace(/\s{2,}/g, " ")
    .trim()
  if (!s) return null
  const mixed = /\bBCE\b/.test(s) && /\bCE\b/.test(s)
  const parts = s.split(/\s*;\s*/).filter(Boolean).map((p) => phrase(p, lang, mixed))
  return parts.length && parts.every((p) => p !== null) ? [...new Set(parts)].join(lang === "fr" ? "\u00a0; " : "; ") : null
}

const FRENCH_PIECE: Record<string, string> = { quart: "quarter", moitié: "half", tiers: "third" }
const FRENCH_ORDINAL: [RegExp, string][] = [[/^premi/i, "1st"], [/^(deuxi|second)/i, "2nd"], [/^trois/i, "3rd"], [/^quatr/i, "4th"], [/^derni/i, "last"]]
const FRENCH_WHEN: Record<string, string> = { début: "early", milieu: "mid", fin: "late" }
const ordinal = (n: string) => `${n}${{ 1: "st", 2: "nd", 3: "rd" }[Number(n) % 10] && !/1\d$/.test(n) ? { 1: "st", 2: "nd", 3: "rd" }[Number(n) % 10] : "th"}`
const bce = (y: string) => (y.startsWith("-") ? `${y.slice(1)} BCE` : y)

/** French datings ("2e moitié 20e siècle", "Début du 20e siècle", "Années 1970", "1990 vers") in
 *  English; null when anything but a plain dating remains. */
export function englishFromFrench(raw: string): string | null {
  if (/^(date (indéterminée|non déterminée|inconnue)|à déterminer|non daté)\.?$/i.test(raw)) return "date not determined"
  if (!/siècle|\b(?:entre|vers|avant|après|en|années|autour|env)\b|\bav\.? ?J/i.test(raw)) return null
  const parts = raw.replace(/\s+/g, " ").replace(/\s*\.\s*$/, "").split(/\s*;\s*/).filter(Boolean).map((p) => p
    .replace(/\bav(?:ant|\.)? ?J\.?-?C\b\.?/gi, "BCE")
    .replace(/\bap(?:rès|r\.|\.)? ?J\.?-?C\b\.?/gi, "CE")
    .replace(/^entre (-?\d{1,4}) et (-?\d{1,4})$/i, (_, a, b) => `between ${bce(a)} and ${bce(b)}`)
    .replace(/^en (\d{1,4})$/i, "$1")
    .replace(/^(?:(?:vers|autour de|env\.?) (\d{1,4})|(\d{1,4}) (?:vers|env\.?))$/i, (_, a, b) => `c. ${a ?? b}`)
    .replace(/^(?:avant (\d{1,4})|(\d{1,4}) avant)$/i, (_, a, b) => `before ${a ?? b}`)
    .replace(/^(?:après (\d{1,4})|(\d{1,4}) après)$/i, (_, a, b) => `after ${a ?? b}`)
    .replace(/^(\d{1,4}(?: BCE| CE)?) à (\d{1,4}(?: BCE| CE)?)$/, "$1 – $2")
    .replace(/(^|[ (–-])(premi(?:er|ère)|deuxième|seconde?|troisième|quatrième|derni(?:er|ère)) (quart|moitié|tiers) (?:du |des )?/gi, (_, lead, n, p) =>
      `${lead}${FRENCH_ORDINAL.find(([re]) => re.test(n))![1]} ${FRENCH_PIECE[p.toLowerCase()]} of the `)
    .replace(/\b([1-4])(?:ère|er|ème|nde|e) (quart|moitié|tiers) (?:du |des )?/g, (_, n, p) => `${ordinal(n)} ${FRENCH_PIECE[p]} of the `)
    .replace(/(^|[ (–-])(?:au )?(début|milieu|fin) (?:(?:du|des|de l') ?)?(?=\d|années)/gi, (_, lead, w) => `${lead}${FRENCH_WHEN[w.toLowerCase()]} `)
    .replace(/\b(\d{1,2})(?:er|i?[èe]me|e)(?= ?(?:[-–/]|(?:ou|et|au|à) |$)| siècle)/g, (_, n) => ordinal(n))
    .replace(/ siècles?(?![a-zà-ÿ])/g, " century")
    .replace(/(^| )années (\d{3}0)/gi, "$1$2s")
    .replace(/(century|\ds|BCE|CE) (?:au|à) (?=\d|early|mid|late)/g, "$1 – ")
    .replace(/ ou /g, " or ")
    .replace(/ et /g, " and "))
  const s = parts.join("; ")
  return translateDating(s, "de") ? s : null
}
