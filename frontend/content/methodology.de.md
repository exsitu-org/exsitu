# Methodik

Wie Ex Situ Herkunftsangaben auswertet und die Orte auf der Karte darstellt. Die Skripte liegen im [offenen Repository](https://github.com/exsitu-org/exsitu).

## 1. Lesen der Datensätze

- Wir lesen offene Daten, Katalogexporte und öffentliche Sammlungsseiten. Manche Datensätze kommen über Europeana oder museum-digital. Die Seite [Sammlungen](/collections) nennt jeden Zugangsweg.
- „Ex situ“ bedeutet, dass die aufbewahrende Institution an einem anderen Ort liegt als der dokumentierte Herkunftsort. Der Begriff sagt nichts darüber aus, wie das Objekt dorthin gelangt ist.
- „Herkunft“ ist der Ort, den die Institution erfasst hat: wo das Objekt gefunden, hergestellt oder genutzt wurde. Wir lesen je Quelle ein Feld und deuten es nicht um.
- Die Inventarnummer, der Quellenlink und der Ortsname in der Schreibweise der Quelle bleiben in jedem Datensatz erhalten.

{{origins}}

## 2. Orte auf der Karte finden

- Ortsnamen werden mit bekannten Schreibweisen und dem Ortsverzeichnis GeoNames abgeglichen. Wir raten nicht: Mehrdeutige Ortsangaben werden markiert.
- Orte tragen ihren heutigen Namen, dahinter einen früheren Namen des Ortes: Al-Shirqat (Assur). Von Kolonialverwaltungen vergebene Namen werden nicht angezeigt.
- Eine historische Einheit, die sich über mehrere Länder erstreckt, erscheint unter jedem davon. Eine Region wie Polynesien ist ein eigener Punkt. Regionen werden nach ihrer Geografie benannt: „Naher Osten“ erscheint als Südwestasien und Nordafrika.
- „?“ bedeutet, dass die Zuschreibung der Institution unsicher ist. Ein Datensatz mit mehreren möglichen Herkunftsorten erscheint unter jedem dieser Orte und wird in den Gesamtzahlen nur einmal gezählt.
- Wo ein gespeicherter Punkt seiner Quelle widerspricht, entfernen wir den Punkt, und das Objekt bleibt ohne Verortung. Einige dieser Entscheidungen beruhen auf einer Schreibtischprüfung, nicht auf einer Rückfrage bei der Institution.

Für jeden Punkt wird eine dieser Genauigkeitsstufen angegeben.

{{precision}}

## 3. Ländernamen

Für alle Ländernamen gilt der Sprachgebrauch der Vereinten Nationen und des Internationalen Gerichtshofs. Die Fälle sind in [METHODOLOGY.md](https://github.com/exsitu-org/exsitu/blob/main/METHODOLOGY.md) aufgeführt. Die Länder werden nicht nach der Anzahl der Objekte eingefärbt. Heutige Grenzen unterscheiden sich häufig von denen zur Entstehungszeit eines Objekts.

## 4. Datierungen und Erwerbungsjahr

- Datierungen stammen von der Institution und werden mit der angegebenen Genauigkeit wiedergegeben. Undatierte Objekte bleiben sichtbar.
- Das Erwerbungsjahr ist das Jahr, in dem ein Objekt in die aufbewahrende Institution gelangt ist. Nicht jede Quelle gibt es an.

## 5. Lücken und Grenzen {#limits}

- Datensätze enthalten oft mehrdeutige Ortsangaben, nennen nur eine größere Region oder enthalten keine Datierung. Wir erfinden keine Genauigkeit.
- Der Index ist eine Momentaufnahme. Der aktuelle Datensatz der Institution kann abweichen.
- Bögen und Zahlen dienen dem Erkunden. Sie sind weder ein Eigentumsnachweis noch Provenienzforschung.
- Wir lassen Herstellende, Sammler, Stifter, Titel, Beschreibungen und eigene Kategorien weg. Der Quellenlink führt zum Datensatz der Institution.
- Bilder werden mit ihrem Bildnachweis vom Server der Institution geladen. Noch urheberrechtlich geschützte Werke zeigen nur die Inventarnummer.

## 6. Korrekturen

Nutzen Sie „Rückmeldung senden“ auf einer Objektseite, oder schreiben Sie an [contact@exsitu.org](mailto:contact@exsitu.org) und geben Sie die Inventarnummer, die Institution und den Fehler an. Wir prüfen anhand des Datensatzes der Institution selbst.

## 7. Linked Art und CIDOC-CRM {#linked-art}

Die Linked-Data-API verwendet Linked Art, das auf CIDOC-CRM aufbaut. Kennungen von Wikidata und GeoNames werden ergänzt, wenn sich bei einer Schreibtischprüfung eine Zuordnung ergibt.

{{linked-art}}

> Die Verbindung vom Herkunftsort zur Institution ist ein „Move“ zwischen zwei Orten, ohne Datum, Weg, Akteur oder Grund, weil die Quellenfelder Orte der Herstellung, des Fundes und der Nutzung vermischen. Siehe die [API-Seite](/developers).
