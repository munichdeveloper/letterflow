import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ sql: vi.fn(), requireUser: vi.fn(), revalidatePath: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/db", () => ({ db: () => Object.assign(mocks.sql, { json: (value: unknown) => value, unsafe: (value: string) => value }) }))
vi.mock("@/lib/server/session", () => ({ requireUser: mocks.requireUser }))
vi.mock("@/lib/server/chain", () => ({ runChain: vi.fn(), loadIntegrations: vi.fn() }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`) } }))
vi.mock("next/headers", () => ({ cookies: vi.fn() }))

import { changeCampaignEnvironment, saveCampaign } from "@/app/actions"

function form(environment = "production", confirmed = true) {
  const data = new FormData()
  data.set("campaign", "beispiel-gmbh")
  data.set("environment", environment)
  if (confirmed) data.set("confirmEnvironment", environment)
  return data
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireUser.mockResolvedValue({ name: "erika" })
  mocks.sql.mockResolvedValue([{ environment: "production" }])
})

describe("Kampagnenumgebung ausdrücklich umstellen (Beispiel GmbH)", () => {
  it("ruft ausschließlich die Datenbankfunktion mit dem Menschen aus der Sitzung auf", async () => {
    const data = form()
    data.set("actor", "human:jemand-anders")
    expect(await changeCampaignEnvironment({}, data)).toEqual({ ok: "Kampagne auf „Echt“ umgestellt." })
    expect(mocks.requireUser).toHaveBeenCalledOnce()
    expect(mocks.sql).toHaveBeenCalledOnce()
    const [strings, ...values] = mocks.sql.mock.calls[0]
    expect(strings.join("$").trim()).toBe("select acq.set_campaign_environment($, $, $) as environment")
    expect(values).toEqual(["beispiel-gmbh", "production", "human:erika"])
    expect(mocks.revalidatePath.mock.calls.map(([path]) => path)).toEqual(["/", "/campaigns", "/campaigns/beispiel-gmbh", "/campaigns/beispiel-gmbh/edit"])
  })

  it("verlangt die Bestätigung auch serverseitig und bindet sie an die Zielumgebung", async () => {
    expect(await changeCampaignEnvironment({}, form("production", false))).toHaveProperty("error", expect.stringContaining("bestätigen"))
    const mismatch = form()
    mismatch.set("confirmEnvironment", "test")
    expect(await changeCampaignEnvironment({}, mismatch)).toHaveProperty("error")
    expect(mocks.sql).not.toHaveBeenCalled()
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it.each(["staging", "", "echt"])("lehnt das ungültige Ziel %j ab", async (environment) => {
    expect(await changeCampaignEnvironment({}, form(environment))).toHaveProperty("error")
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it("verlangt Kampagne und Zielumgebung", async () => {
    const missingCampaign = form()
    missingCampaign.delete("campaign")
    expect(await changeCampaignEnvironment({}, missingCampaign)).toHaveProperty("error")
    const missingEnvironment = form()
    missingEnvironment.delete("environment")
    expect(await changeCampaignEnvironment({}, missingEnvironment)).toHaveProperty("error")
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it("ändert ohne Sitzung nichts", async () => {
    mocks.requireUser.mockRejectedValue(new Error("redirect:/login"))
    await expect(changeCampaignEnvironment({}, form())).rejects.toThrow("redirect:/login")
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it("erlaubt den bestätigten Rückweg, wenn die Datenbank ihn zulässt", async () => {
    mocks.sql.mockResolvedValue([{ environment: "test" }])
    expect(await changeCampaignEnvironment({}, form("test"))).toEqual({ ok: "Kampagne auf „Test“ umgestellt." })
    expect(mocks.sql.mock.calls[0].slice(1)).toEqual(["beispiel-gmbh", "test", "human:erika"])
  })

  it("meldet die Outbox-Sperre 55000 verständlich, auch bei zwischenzeitlich angelegten Briefen", async () => {
    mocks.sql.mockRejectedValue(Object.assign(new Error("outbox guard"), { code: "55000" }))
    expect(await changeCampaignEnvironment({}, form("test"))).toEqual({ error: "Diese Kampagne hat bereits Briefe in der Outbox und kann nicht auf Test zurückgestellt werden." })
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it("meldet die Sperre 55006 bei Briefen mit Test-Schlüssel verständlich", async () => {
    mocks.sql.mockRejectedValue(Object.assign(new Error("built letters guard"), { code: "55006" }))
    expect(await changeCampaignEnvironment({}, form())).toHaveProperty("error", expect.stringContaining("Test-Schlüssel"))
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it("meldet eine inzwischen entfernte Kampagne", async () => {
    mocks.sql.mockRejectedValue(Object.assign(new Error("not found"), { code: "P0002" }))
    expect(await changeCampaignEnvironment({}, form())).toHaveProperty("error", expect.stringContaining("nicht mehr"))
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it("normales Bearbeiten übernimmt auch eine untergeschobene Umgebung nicht", async () => {
    mocks.sql.mockResolvedValue([{ key: "beispiel-gmbh" }])
    const data = form()
    for (const [key, value] of Object.entries({ existingKey: "beispiel-gmbh", title: "Beispiel GmbH", offer: "dsb", segment: "Erfundene Firmen", sender: "Beispiel GmbH, Musterweg 1", place: "Musterstadt", qrText: "Mehr erfahren", signature: "Erika Beispiel", footer: "Widerspruch und Datenschutz: example.test" })) data.set(key, value)
    await expect(saveCampaign({}, data)).rejects.toThrow("redirect:/campaigns/beispiel-gmbh")
    expect(mocks.sql).toHaveBeenCalledOnce()
    expect(mocks.sql.mock.calls[0][0].join("$")).toContain("update acq.campaigns set")
    expect(mocks.sql.mock.calls[0][0].join("$")).not.toContain("environment")
    expect(mocks.sql.mock.calls[0].slice(1)).not.toContain("production")
  })
})
