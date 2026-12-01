import { describe, expect, it } from "vitest"
import { formatEvidenceSourceUrl, reviewSideCards, reviewTab, shortcutAction, type ReviewTab } from "@/lib/inbox-review"

const lead = { company: "Beispiel GmbH", state: "checked", approved_revision: null }

describe("Belegquelle", () => {
  it.each([
    ["https://www.beispiel.de/", "beispiel.de/"],
    ["https://beispiel.de/leistungen/beratung/", "beispiel.de/leistungen/beratung/"],
    ["https://www.beispiel.de/suche?thema=beratung&seite=2", "beispiel.de/suche?thema=beratung&seite=2"],
    ["https://beispiel.de/leistungen/#beratung", "beispiel.de/leistungen/#beratung"],
  ])("formatiert %s als %s", (sourceUrl, expected) => {
    expect(formatEvidenceSourceUrl(sourceUrl)).toBe(expected)
  })
  it("gibt ungültige URLs unverändert zurück", () => {
    expect(formatEvidenceSourceUrl("keine gültige URL")).toBe("keine gültige URL")
  })
})

describe("Prüfansicht", () => {
  it("wählt den Standard-Reiter nach Zustand", () => {
    expect(reviewTab("letter_ready")).toBe("brief")
    expect(reviewTab("page_ready")).toBe("seite")
    expect(reviewTab("checked")).toBe("belege")
  })
  it("nimmt einen gültigen Query-Parameter, ignoriert ungültige", () => {
    expect(reviewTab("letter_ready", "verlauf")).toBe("verlauf")
    expect(reviewTab("page_ready", "unsinn")).toBe("seite")
    expect(reviewTab("checked", "")).toBe("belege")
  })
  it("zeigt im Belege-Reiter keine doppelte Belege-Karte und keine leere Prüfkarte", () => {
    expect(reviewSideCards("belege", lead)).toEqual(["reason"])
  })
  it.each<ReviewTab>(["brief", "seite", "verlauf"])("behält die Belege-Karte im Reiter %s", (tab) => {
    expect(reviewSideCards(tab, lead)).toEqual(["evidence", "reason"])
  })
  it.each(["checked", "page_ready", "failed"])("blendet die Prüfkarte ohne Einträge im Zustand %s aus", (state) => {
    expect(reviewSideCards("brief", { ...lead, state })).not.toContain("checks")
  })
  it("zeigt die Interessenabwägung in der Brief-Stufe auch ohne freigegebene Seitenrevision", () => {
    expect(reviewSideCards("belege", { ...lead, state: "letter_ready" })).toEqual(["checks", "reason"])
  })
  it("zeigt eine freigegebene Seitenrevision auch außerhalb der Brief-Stufe", () => {
    expect(reviewSideCards("brief", { ...lead, state: "page_ready", approved_revision: 2 })).toEqual(["evidence", "checks", "reason"])
  })
  it("ordnet Tasten Aktionen zu", () => {
    expect(shortcutAction({ key: "f" })).toBe("approve")
    expect(shortcutAction({ key: "A" })).toBe("reject")
    expect(shortcutAction({ key: "j" })).toBe("skip")
    expect(shortcutAction({ key: "x" })).toBeNull()
  })
  it.each(["f", "a", "j"])("ignoriert Tastenwiederholungen für %s", (key) => {
    expect(shortcutAction({ key, repeat: true })).toBeNull()
  })
  it("ist inaktiv bei Eingabefeld oder Modifikator", () => {
    expect(shortcutAction({ key: "f", targetTag: "INPUT" })).toBeNull()
    expect(shortcutAction({ key: "a", targetTag: "textarea" })).toBeNull()
    expect(shortcutAction({ key: "j", isContentEditable: true })).toBeNull()
    expect(shortcutAction({ key: "f", ctrlKey: true })).toBeNull()
    expect(shortcutAction({ key: "f", targetTag: "BUTTON" })).toBe("approve")
  })
})
