import { describe, expect, it } from "vitest"
import { letterBodyBlocks } from "@/lib/letter-body"

describe("Brieftext für PDF und Vorschau", () => {
  it.each(["\n", "\r\n", "\r"])("vereinheitlicht Punkte in Zeilen (%j) und eigenen Absätzen", (newline) => {
    const items = ["Erster Punkt", "Zweiter Punkt", "Dritter Punkt"]
    const paragraphs = items.map((item) => `- ${item}`)
    const expected = [{ type: "list", items }]
    expect(letterBodyBlocks([paragraphs.join(newline)])).toEqual(expected)
    expect(letterBodyBlocks(paragraphs)).toEqual(expected)
    expect(letterBodyBlocks([paragraphs.slice(0, 2).join(newline), paragraphs[2]])).toEqual(expected)
  })

  it("erhält Einleitung, Fortsetzungszeilen und den Absatz nach einer Liste", () => {
    expect(letterBodyBlocks([
      "Für die Beispiel GmbH:\nDrei Vorschläge:\n- Erster Punkt\nFortsetzung des ersten Punkts\n- Zweiter Punkt",
      "- Dritter Punkt\nWeitere Erklärung",
      "Ein eigener Absatz.\nMit Zeilenumbruch.",
    ])).toEqual([
      { type: "paragraph", text: "Für die Beispiel GmbH:\nDrei Vorschläge:" },
      { type: "list", items: ["Erster Punkt\nFortsetzung des ersten Punkts", "Zweiter Punkt", "Dritter Punkt\nWeitere Erklärung"] },
      { type: "paragraph", text: "Ein eigener Absatz.\nMit Zeilenumbruch." },
    ])
  })

  it("lässt Absätze ohne Listenmarker unverändert und führt getrennte Listen nicht zusammen", () => {
    const text = "Beispiel GmbH - ein Beispiel.\r\nMit Zeilenumbruch.\n-kein Punkt\n – auch kein Punkt"
    expect(letterBodyBlocks(["- Erster Punkt", text, "- Neuer Punkt"])).toEqual([
      { type: "list", items: ["Erster Punkt"] },
      { type: "paragraph", text },
      { type: "list", items: ["Neuer Punkt"] },
    ])
    expect(letterBodyBlocks([])).toEqual([])
  })
})
