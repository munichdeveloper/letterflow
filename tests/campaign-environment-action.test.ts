import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ sql: vi.fn(), requireUser: vi.fn(), revalidatePath: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/db", () => ({ db: () => Object.assign(mocks.sql, { json: (value: unknown) => value, unsafe: (value: string) => value }) }))
vi.mock("@/lib/server/session", () => ({ requireUser: mocks.requireUser }))
vi.mock("@/lib/server/chain", () => ({ runChain: vi.fn(), loadIntegrations: vi.fn() }))
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`) } }))
vi.mock("next/headers", () => ({ cookies: vi.fn() }))

import { saveCampaign } from "@/app/actions"

function form() {
  const data = new FormData()
  data.set("campaign", "beispiel-gmbh")
  data.set("environment", "production")
  data.set("confirmEnvironment", "production")
  return data
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireUser.mockResolvedValue({ name: "erika" })
})

describe("Kampagnenumgebung ist fest (Beispiel GmbH)", () => {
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
