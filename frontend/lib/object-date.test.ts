import { describe, expect, it } from "vitest"
import { displayObjectDate } from "./object-date"

describe("displayObjectDate", () => {
  it("renders German era markers in English", () => {
    expect(displayObjectDate("1-600 n. Chr.")).toBe("1–600 CE")
    expect(displayObjectDate("315-286 v. Chr.")).toBe("315–286 BCE")
    expect(displayObjectDate("246-255 n.Chr.")).toBe("246–255 CE")
  })

  it("renders centuries and their parts", () => {
    expect(displayObjectDate("Anfang 5. Jh. v. Chr.")).toBe("early 5th century BCE")
    expect(displayObjectDate("Mitte 6. Jh. v. Chr.")).toBe("mid-6th century BCE")
    expect(displayObjectDate("Ende 19. Jahrhundert")).toBe("late 19th century")
    expect(displayObjectDate("2. Hälfte 1. Jh. n. Chr.")).toBe("second half of the 1st century CE")
    expect(displayObjectDate("1. Viertel 3. Jh.")).toBe("first quarter of the 3rd century")
    expect(displayObjectDate("11. Jh.")).toBe("11th century")
    expect(displayObjectDate("22. Jh.")).toBe("22nd century")
  })

  it("renders approximations and connectives", () => {
    expect(displayObjectDate("um 1900")).toBe("c. 1900")
    expect(displayObjectDate("ca. 1450 bis 1550")).toBe("c. 1450 to 1550")
    expect(displayObjectDate("vor 1880")).toBe("before 1880")
  })

  it("keeps the era apart from the century when the source has no space", () => {
    expect(displayObjectDate("2. Jh.v.Chr.")).toBe("2nd century BCE")
  })

  it("shows the museum's English dating instead of German plus English", () => {
    expect(displayObjectDate("19. Jh.; Datierung engl.: 19th century")).toBe("19th century")
    expect(displayObjectDate("Inka 1450 - 1550; Datierung engl.: Inca 1450 - 1550")).toBe("Inca 1450–1550")
  })

  it("drops museum-digital's bracketed range notes after the dating", () => {
    expect(displayObjectDate("2. Viertel 2. Jh.v.Chr. (1. Hälfte 2. Jh.v.Chr. -] 2. Jh.v.Chr. -] Datierung nach Jahrhunderten)"))
      .toBe("second quarter of the 2nd century BCE")
  })

  it("leaves English and unknown values alone", () => {
    expect(displayObjectDate("1450-1550")).toBe("1450–1550")
    expect(displayObjectDate("ca. 1st century BCE")).toBe("c. 1st century BCE")
    expect(displayObjectDate("Edo period")).toBe("Edo period")
    expect(displayObjectDate(null)).toBe("")
  })

  it("translates the parts of centuries, lists and ranges", () => {
    const both = (d: string) => [displayObjectDate(d, "tr"), displayObjectDate(d, "de")]
    expect(both("c. 1st quarter of the 6th century BCE; 2nd quarter of the 6th century BCE")).toEqual([
      "yaklaşık MÖ 6. yüzyılın ilk çeyreği; MÖ 6. yüzyılın ikinci çeyreği",
      "ca. 1. Viertel des 6. Jahrhunderts v. Chr.; 2. Viertel des 6. Jahrhunderts v. Chr.",
    ])
    expect(both("late 19th–early 20th century")).toEqual(["19. yüzyıl sonu – 20. yüzyıl başı", "Ende des 19. Jahrhunderts – Anfang des 20. Jahrhunderts"])
    expect(both("5th–2nd century BCE")).toEqual(["MÖ 5.–2. yüzyıl", "5.–2. Jahrhundert v. Chr."])
    expect(both("1st century BCE (?); 1st century CE (?)")).toEqual(["MÖ 1. yüzyıl (?); MS 1. yüzyıl (?)", "1. Jahrhundert v. Chr. (?); 1. Jahrhundert n. Chr. (?)"])
    expect(both("c. 1887 - in or before 1897")).toEqual(["yaklaşık 1887 – en geç 1897", "ca. 1887 – spätestens 1897"])
    expect(both("early 1900s")).toEqual(["1900'lerin başı", "Anfang der 1900er Jahre"])
    expect(both("before 16th century")).toEqual(["16. yüzyıl öncesi", "vor dem 16. Jahrhundert"])
    expect(both("New Kingdom (c.1569-1081 BC)")).toEqual(["Yeni Krallık (yaklaşık MÖ 1569–1081)", "Neues Reich (ca. 1569–1081 v. Chr.)"])
  })

  it("reads French datings", () => {
    expect(displayObjectDate("2e moitié 20e siècle")).toBe("2nd half of the 20th century")
    expect(displayObjectDate("4e quart 19e siècle;1er quart 20e siècle", "tr")).toBe("19. yüzyılın son çeyreği; 20. yüzyılın ilk çeyreği")
    expect(displayObjectDate("Entre -1000 et -750", "tr")).toBe("MÖ 1000 – MÖ 750 arası")
  })

  it("keeps the source's wording when a piece isn't understood", () => {
    for (const d of ["Susa III (Proto-Elamite)", "19th century; Susa III", "1960-01-01", "600 BCE–400", "5th quarter of the 6th century"])
      expect(displayObjectDate(d, "tr")).toBe(d)
  })

  it("translates French datings and datings of parts", () => {
    const cases: [string, string, string][] = [
      ["text, ca. 1500; borders, first quarter 17th century", "Text: ca. 1500; Rahmen: 1. Viertel des 17. Jahrhunderts", "metin: yaklaşık 1500; bordürler: 17. yüzyılın ilk çeyreği"],
      ["Première moitié du 20ème siècle.", "1. Hälfte des 20. Jahrhunderts", "20. yüzyılın ilk yarısı"],
      ["fin du 19e - début du 20e siècle", "Ende des 19. Jahrhunderts – Anfang des 20. Jahrhunderts", "19. yüzyıl sonu – 20. yüzyıl başı"],
      ["2e siècle avant JC - 14e siècle après JC", "2. Jahrhundert v. Chr. – 14. Jahrhundert n. Chr.", "MÖ 2. yüzyıl – MS 14. yüzyıl"],
      ["Années 1970", "1970er Jahre", "1970'ler"],
      ["Date indéterminée", "Datierung unbestimmt", "tarihi belirlenmemiş"],
      ["dated 905 AH/1500 CE", "datiert 905 d. H. / 1500 n. Chr.", "Hicri 905 / Miladi 1500 tarihli"],
      ["1121 AH/AD 1717 (Ottoman)", "1121 d. H. / 1717 n. Chr. (Osmanische Zeit)", "Hicri 1121 / Miladi 1717 (Osmanlı dönemi)"],
      ["Folio: 10th century AH/AD 16th century (Safavid)", "Blatt: 10. Jahrhundert d. H. / 16. Jahrhundert n. Chr. (Safawidische Zeit)", "yaprak: Hicri 10. yüzyıl / Miladi 16. yüzyıl (Safevi dönemi)"],
      ["1971, printed 2017", "1971, gedruckt 2017", "1971, baskı 2017"],
    ]
    for (const [raw, de, tr] of cases) expect([displayObjectDate(raw, "de"), displayObjectDate(raw, "tr")]).toEqual([de, tr])
    expect(displayObjectDate("Début du 20e siècle")).toBe("early 20th century")
    expect(displayObjectDate("Dynastie des Shutrukides : Shutruk-Nahhunte I", "tr")).toBe("Dynastie des Shutrukides : Shutruk-Nahhunte I")
  })

  it("says datings in French, and keeps what it does not understand", () => {
    const cases = [
      ["5th century BCE", "5e siècle av. J.-C."],
      ["1st century", "1er siècle"],
      ["15th–16th century", "15e–16e siècles"],
      ["Anfang 5. Jh. v. Chr.", "début du 5e siècle av. J.-C."],
      ["1st quarter of the 6th century BCE; late 5th century BCE", "1er quart du 6e siècle av. J.-C.\u00a0; fin du 5e siècle av. J.-C."],
      ["2e moitié 20e siècle", "2e moitié du 20e siècle"],
      ["first half of the 6th century", "1re moitié du 6e siècle"],
      ["Années 1970", "années 1970"],
      ["early 1900s", "début des années 1900"],
      ["ca. 1500", "vers 1500"],
      ["Entre -1000 et -750", "entre 1000 av. J.-C. et 750 av. J.-C."],
      ["before 1950", "avant 1950"],
      ["before ca. 1950", "avant 1950 environ"],
      ["before the 6th century", "avant le 6e siècle"],
      ["not after 1897", "au plus tard en 1897"],
      ["19th Dynasty", "19e dynastie"],
      ["New Kingdom", "Nouvel Empire"],
      ["Edo period", "époque d’Edo"],
      ["dated 905 AH/1500 CE", "daté de 905 de l’hégire / 1500 apr. J.-C."],
      ["1121 AH/AD 1717 (Ottoman)", "1121 de l’hégire / 1717 apr. J.-C. (période ottomane)"],
      ["probably 18th century", "probablement 18e siècle"],
      ["1971, printed 2017", "1971, imprimé en 2017"],
      ["late New Kingdom", "late New Kingdom"],
    ]
    for (const [raw, fr] of cases) expect([raw, displayObjectDate(raw, "fr")]).toEqual([raw, fr])
  })
})
