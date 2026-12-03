import { beforeEach, describe, expect, it, vi } from "vitest"
import type { LetterRow, LetterStatus, OutboxStore } from "@/lib/chain/letter-outbox"
import type { IntegrationConfig } from "@/lib/integrations"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/db", () => ({ db: () => ({}) }))

const sql = {} as never
const integrations = (environment: "staging" | "production"): IntegrationConfig => ({
  directus: { url: "https://cms.example.de", collection: "landingpages", siteUrl: "https://www.example.de" },
  pingen: { environment, organisationId: "00000000-0000-4000-8000-000000000001" },
  jev: { model: "jev-test", privacyMax: 0.3 },
})
const env = { PINGEN_CLIENT_ID: "test-id", PINGEN_CLIENT_SECRET: "test-secret" }

function row(patch: Partial<LetterRow>): LetterRow {
  return {
    id: "row-1", campaign: "beispiel-kampagne", landing_slug: "beispiel-gmbh", company: "Beispiel GmbH", environment: "sandbox", idempotency_key: "k",
    pdf_sha256: "x", status: "created", provider_letter_id: "letter-1", provider_status: "valid", attempts: 1, last_error: null, ...patch,
  }
}

function outbox(letters: LetterRow[]) {
  const records: { id: string; status: LetterStatus }[] = []
  const store: OutboxStore = {
    async claim() { throw new Error("nicht erwartet") },
    async record(id, status, fields) { records.push({ id, status }); return row({ id, status, provider_status: fields?.providerStatus ?? null }) },
    async list() { return letters },
  }
  return { store, records }
}

/** Sperre je Kampagne wie acq.chain_runs: ein zweiter claim ohne release bekommt keine Lauf-ID. */
function locks() {
  const held = new Set<string>()
  const events: string[] = []
  return {
    events,
    modules: {
      async claim(_: unknown, campaign: string) { events.push(`claim ${campaign}`); if (held.has(campaign)) return undefined; held.add(campaign); return `run-${campaign}` },
      async release(_: unknown, campaign: string) { events.push(`release ${campaign}`); held.delete(campaign) },
    },
  }
}

describe("submitTestLetters", () => {
  it("schickt Sandbox-Entwürfe über Pingen Staging ab und protokolliert den Menschen", async () => {
    const { submitTestLetters } = await import("@/lib/server/submit-letters")
    const { store, records } = outbox([row({}), row({ id: "row-2", landing_slug: "muster-ag", company: "Muster AG", status: "sent" })])
    const sendLetter = vi.fn(async (id: string) => ({ id, status: "submitted" }))
    const getLetter = vi.fn(async (id: string) => ({ id, status: "valid" }))
    const lines: string[] = []
    const lock = locks()
    const results = await submitTestLetters(sql, "beispiel-kampagne", "human:erika", env, {
      loadIntegrations: async () => integrations("staging"),
      outbox: () => store,
      pingen: () => ({ sendLetter, getLetter }) as never,
      ...lock.modules,
      log: (line) => lines.push(line),
    })
    expect(lock.events).toEqual(["claim beispiel-kampagne", "release beispiel-kampagne"])
    expect(results).toEqual([{ slug: "beispiel-gmbh", company: "Beispiel GmbH", action: "submitted", providerStatus: "submitted" }])
    expect(sendLetter).toHaveBeenCalledTimes(1)
    expect(records).toEqual([{ id: "row-1", status: "submitted" }])
    expect(lines.join("\n")).toContain("human:erika")
  })

  it("sperrt die Kampagne: ein gleichzeitiger zweiter Klick schickt nichts ab", async () => {
    const { submitTestLetters } = await import("@/lib/server/submit-letters")
    const { store } = outbox([row({})])
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const sendLetter = vi.fn(async (id: string) => { await gate; return { id, status: "submitted" } })
    const lock = locks()
    const modules = {
      loadIntegrations: async () => integrations("staging"),
      outbox: () => store,
      pingen: () => ({ sendLetter, getLetter: async (id: string) => ({ id, status: "valid" }) }) as never,
      ...lock.modules,
      log: () => {},
    }
    const first = submitTestLetters(sql, "beispiel-kampagne", "human:erika", env, modules)
    await vi.waitFor(() => expect(sendLetter).toHaveBeenCalledTimes(1))
    await expect(submitTestLetters(sql, "beispiel-kampagne", "human:max", env, modules)).rejects.toThrow(/läuft gerade/)
    release()
    await first
    expect(sendLetter).toHaveBeenCalledTimes(1)
    // Nach dem ersten Abschicken ist die Sperre wieder frei.
    expect(lock.events.at(-1)).toBe("release beispiel-kampagne")
  })

  it("gibt die Sperre auch nach einem Fehler frei", async () => {
    const { submitTestLetters } = await import("@/lib/server/submit-letters")
    const lock = locks()
    await expect(submitTestLetters(sql, "beispiel-kampagne", "human:erika", env, {
      loadIntegrations: async () => integrations("staging"),
      outbox: () => ({ async claim() { throw new Error() }, async record() { throw new Error() }, async list() { throw new Error("DB weg") } }),
      ...lock.modules,
      log: () => {},
    })).rejects.toThrow("DB weg")
    expect(lock.events).toEqual(["claim beispiel-kampagne", "release beispiel-kampagne"])
  })

  it("lehnt Pingen Produktion ab, bevor ein Brief angefasst wird", async () => {
    const { submitTestLetters } = await import("@/lib/server/submit-letters")
    const { store } = outbox([row({})])
    const pingen = vi.fn()
    await expect(submitTestLetters(sql, "beispiel-kampagne", "human:erika", env, {
      loadIntegrations: async () => integrations("production"), outbox: () => store, pingen, log: () => {},
    })).rejects.toThrow(/staging/)
    expect(pingen).not.toHaveBeenCalled()
  })

  it("lehnt Akteure ab, die kein Mensch sind", async () => {
    const { submitTestLetters } = await import("@/lib/server/submit-letters")
    const loadIntegrations = vi.fn()
    await expect(submitTestLetters(sql, "beispiel-kampagne", "system:acq", env, { loadIntegrations })).rejects.toThrow(/Mensch/)
    await expect(submitTestLetters(sql, "beispiel-kampagne", "agent:claude", env, { loadIntegrations })).rejects.toThrow(/Mensch/)
    expect(loadIntegrations).not.toHaveBeenCalled()
  })
})

describe("submitCampaignTestLetters (Server-Action)", () => {
  const requireUser = vi.fn()
  const submitTestLetters = vi.fn()

  beforeEach(() => {
    vi.resetModules()
    requireUser.mockReset()
    submitTestLetters.mockReset()
    vi.doMock("next/cache", () => ({ revalidatePath: vi.fn() }))
    vi.doMock("next/headers", () => ({ cookies: vi.fn() }))
    vi.doMock("next/navigation", () => ({ redirect: vi.fn() }))
    vi.doMock("@/lib/server/session", () => ({ requireUser }))
    vi.doMock("@/lib/server/submit-letters", () => ({ submitTestLetters }))
    vi.doMock("@/lib/server/instance", () => ({ instanceAssessment: vi.fn() }))
  })

  const form = (campaign: string) => {
    const f = new FormData()
    f.set("campaign", campaign)
    return f
  }

  it("verlangt eine Anmeldung", async () => {
    requireUser.mockRejectedValue(new Error("NEXT_REDIRECT"))
    const { submitCampaignTestLetters } = await import("@/app/actions")
    await expect(submitCampaignTestLetters({}, form("beispiel-kampagne"))).rejects.toThrow("NEXT_REDIRECT")
    expect(submitTestLetters).not.toHaveBeenCalled()
  })

  it("übergibt den angemeldeten Menschen und meldet Ergebnis je Brief", async () => {
    requireUser.mockResolvedValue({ name: "erika" })
    submitTestLetters.mockResolvedValue([
      { slug: "beispiel-gmbh", company: "Beispiel GmbH", action: "submitted", providerStatus: "submitted" },
      { slug: "muster-ag", company: "Muster AG", action: "failed", error: "Pingen: nicht valide" },
    ])
    const { submitCampaignTestLetters } = await import("@/app/actions")
    const state = await submitCampaignTestLetters({}, form("beispiel-kampagne"))
    expect(submitTestLetters.mock.calls[0].slice(1, 3)).toEqual(["beispiel-kampagne", "human:erika"])
    expect(state.error).toMatch(/1 von 2/)
    expect(state.lines?.join("\n")).toMatch(/Beispiel GmbH.*abgeschickt[\s\S]*Muster AG.*nicht valide[\s\S]*Ausgelöst von human:erika/)
  })
})

describe("Kette", () => {
  it("schickt nie selbst ab: ChainDeps kennt kein Abschicken", async () => {
    const { chainDeps } = await import("@/lib/server/chain")
    const deps = chainDeps(sql, integrations("staging"), env, { log: () => {} })
    expect(Object.keys(deps).sort()).toEqual(["buildLetters", "log", "privacyScore", "readLetter", "setupPages", "sync", "upload"])
  })
})
