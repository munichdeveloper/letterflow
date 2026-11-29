import { describe, expect, it } from "vitest"
import { assessConfig, configEnv, configValue, parseTagged } from "@/lib/config-env"

// Erfundene Werte, keine echten Zugänge.
const TEST = {
  ACQ_DATABASE_URL: "test:postgresql://bos_automation:pw@db.example.test:5432/postgres",
  DIRECTUS_SETUP_TOKEN: "test:directus-token",
  PINGEN_CLIENT_ID: "test:id",
  PINGEN_CLIENT_SECRET: "test:secret",
  TYPESAFE_API_KEY: "neutraler-schluessel",
  LETTERFLOW_SESSION_SECRET: "s".repeat(40),
}

describe("Kennzeichen an Zugängen", () => {
  it("trennt Kennzeichen und Wert", () => {
    expect(parseTagged(" test:abc ")).toEqual({ tag: "test", value: "abc" })
    expect(parseTagged("PROD:postgresql://x")).toEqual({ tag: "prod", value: "postgresql://x" })
    expect(parseTagged("postgresql://x")).toEqual({ tag: null, value: "postgresql://x" })
  })

  it("liefert Werte ohne Kennzeichen an die Module", () => {
    expect(configValue("ACQ_DATABASE_URL", TEST)).toBe("postgresql://bos_automation:pw@db.example.test:5432/postgres")
    expect(configValue("TYPESAFE_API_KEY", { TYPESAFE_API_KEY: "test:bleibt" })).toBe("test:bleibt")
    expect(configValue("DIRECTUS_SETUP_TOKEN", {})).toBeUndefined()
    const env = configEnv(TEST)
    expect(env.PINGEN_CLIENT_SECRET).toBe("secret")
    expect(env.LETTERFLOW_SESSION_SECRET).toBe(TEST.LETTERFLOW_SESSION_SECRET)
  })
})

describe("Umgebung der Instanz", () => {
  it("ist Test, wenn alles test oder neutral ist", () => {
    expect(assessConfig(TEST)).toMatchObject({ status: "test", problems: [] })
    expect(assessConfig({ LETTERFLOW_SESSION_SECRET: "x" }).status).toBe("test")
  })

  it("ist Produktion, sobald nur prod-Werte eingebunden sind", () => {
    const prod = Object.fromEntries(Object.entries(TEST).map(([k, v]) => [k, v.replace(/^test:/, "prod:")]))
    expect(assessConfig(prod)).toMatchObject({ status: "production", problems: [] })
  })

  it("sperrt bei gemischten Zugängen und nennt die Namen, nie die Werte", () => {
    const mixed = { ...TEST, PINGEN_CLIENT_SECRET: "prod:geheim" }
    const result = assessConfig(mixed)
    expect(result.status).toBe("error")
    expect(result.problems.join(" ")).toMatch(/gemischt.*Produktion: PINGEN_CLIENT_SECRET/)
    expect(result.problems.join(" ")).not.toMatch(/geheim/)
  })

  it("sperrt bei einem kennzeichnungspflichtigen Wert ohne Kennzeichen", () => {
    const result = assessConfig({ ...TEST, DIRECTUS_SETUP_TOKEN: "ohne-kennzeichen" })
    expect(result.status).toBe("error")
    expect(result.problems).toEqual(["DIRECTUS_SETUP_TOKEN ist nicht als test: oder prod: gekennzeichnet."])
  })

  it("zählt weitere Quellen mit, z. B. Pingen Produktion in den Einstellungen", () => {
    const result = assessConfig(TEST, [{ name: "Pingen-Einstellung (Systeme)", tag: "prod" }])
    expect(result.status).toBe("error")
  })
})
