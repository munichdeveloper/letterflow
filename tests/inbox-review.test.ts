import { describe, expect, it } from "vitest"
import { reviewTab, shortcutAction } from "@/lib/inbox-review"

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
