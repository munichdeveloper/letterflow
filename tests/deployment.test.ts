import { describe, expect, it } from "vitest"
import { readDeployment } from "@/lib/deployment"

describe("Umgebung der Instanz", () => {
  it("kennzeichnet Test deutlich", () => {
    const d = readDeployment("test")
    expect(d.kind).toBe("test")
    expect(d.banner).toMatch(/Testumgebung/)
    expect(d.titlePrefix).toBe("[Test] ")
    expect(readDeployment(" TEST ").kind).toBe("test")
  })

  it("zeigt in Produktion kein Band", () => {
    expect(readDeployment("production")).toEqual({ kind: "production", banner: null, titlePrefix: "" })
  })

  it("nimmt ohne Wert nie still Produktion an", () => {
    for (const value of [undefined, "", "prod", "staging"]) {
      const d = readDeployment(value)
      expect(d.kind).toBe("unset")
      expect(d.banner).toMatch(/nicht gesetzt/)
    }
  })
})
