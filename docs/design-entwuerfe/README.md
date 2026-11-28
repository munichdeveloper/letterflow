# Designentwürfe für die letterflow-Oberfläche

Drei alternative Richtungen für Layout und Gestaltung der App, als statische HTML-Mockups mit Screenshots. Alle Daten sind erfunden (Beispiel GmbH, Musterweg 1, `*.example`).

Jeder Entwurf zeigt zwei Ansichten: die Arbeitsübersicht und die Freigabe eines Briefs bzw. einer Seite.

| Entwurf | Idee | Datei |
| --- | --- | --- |
| A – Kontrollraum | Feste Seitenleiste, Kennzahlen, Pipeline-Board je Kampagne (Spalten = Zustände der Kette), Detailseite mit Freigabe-Panel rechts | `a-kontrollraum.html` |
| B – Freigabe-Posteingang | Alles, was auf einen Menschen wartet, als Posteingang über alle Kampagnen; Brief als A4-Bogen bzw. Landingpage im Browserrahmen, Belege markiert, Tastenkürzel F/A/J | `b-posteingang.html` |
| C – Briefpapier | Warmes, redaktionelles Design mit Serifenschrift; „Schreibtisch“ als Start, Kampagnen als Umschläge, Lead als Akte mit Brief auf Papier und Belegen als Randnotizen | `c-briefpapier.html` |

Screenshots neu erzeugen: HTML-Datei im Browser öffnen, je Ansicht (`#s1`, `#s2`) 1440 × 900 px.

Die Entwürfe sind eine Diskussionsgrundlage, keine Umsetzung. Die Funktionen bleiben, wie sie sind: Zustände nur über `acq.transition`, Freigaben nur durch Menschen.
