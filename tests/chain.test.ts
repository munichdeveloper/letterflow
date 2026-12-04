import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import type { Seed, SeedPage } from "@/lib/acq/pipeline"
import { uploadLetter, type LetterRow } from "@/lib/chain/letter-outbox"
import type { LetterPdfInput } from "@/lib/chain/letter-pdf"
import type { IntegrationConfig } from "@/lib/integrations"
import { chainDeps, type ChainModules } from "@/lib/server/chain"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/db", () => ({ db: () => { throw new Error("keine Datenbank im Test") } }))

const hash = (pdf: Uint8Array) => createHash("sha256").update(pdf).digest("hex")
const sql = (() => { throw new Error("keine Datenbank im Test") }) as never

const integrations: IntegrationConfig = {
  directus: { url: "https://cms.example.de", collection: "landingpages", siteUrl: "https://www.example.de" },
  pingen: { environment: "staging", organisationId: "00000000-0000-4000-8000-000000000001" },
  jev: { model: "jev-test", privacyMax: 0.3 },
}
const env = { DIRECTUS_SETUP_TOKEN: "test-token", TYPESAFE_API_KEY: "test-key" }

function page(slug: string, company: string): SeedPage {
  return {
    slug, company, salutation: "Sehr geehrte Damen und Herren,", headline: `Hallo ${company}`, intro: "Intro",
    observation: "Beobachtung", points: "Punkte", offer: "dsb",
    letter: { address: [company, "Geschäftsführung", "Musterweg 1", "12345 Musterstadt"], subject: "Datenschutz", body: ["Text"] },
  }
}

const seed: Seed = {
  campaign: "beispiel-kampagne",
  environment: "production",
  letter: {
    sender: "Beispiel Beratung · Musterweg 1 · 12345 Musterstadt",
    place: "Musterstadt",
    qrText: "Scannen Sie den QR-Code.",
    signature: ["Max Muster"],
    footer: "Werbung der Beispiel Beratung, Musterweg 1, 12345 Musterstadt.",
  },
  pages: [page("beispiel-gmbh", "Beispiel GmbH"), page("muster-ag", "Muster AG")],
}

/** Gefälschte Module: Leads, gespeicherte PDFs und Directus-Schlüssel im Speicher. */
function fakes(options: { urls?: string[] } = {}) {
  const leads = new Map([
    ["beispiel-gmbh", { id: "lead-1", letter_pdf_sha256: null as string | null }],
    ["muster-ag", { id: "lead-2", letter_pdf_sha256: null as string | null }],
  ])
  const stored = new Map<string, Uint8Array>() // `${leadId}/${sha256}`
  let built = 0
  const modules: Partial<ChainModules> = {
    now: () => new Date("2026-11-20T10:00:00Z"),
    leadBySlug: vi.fn(async (campaign: string, slug: string) => (campaign === seed.campaign ? leads.get(slug) : undefined)),
    setupPages: vi.fn(async () => {}),
    briefUrls: vi.fn(async (slugs: string[]) =>
      new Map(slugs.filter((s) => (options.urls ?? slugs).includes(s)).map((s) => [s, `https://www.example.de/fuer/${s}?k=abcdefghijklmnop`]))),
    buildLetterPdf: vi.fn(async ({ page, url, date }: LetterPdfInput) => new TextEncoder().encode(`%PDF ${page.slug} ${url} ${date?.toISOString()} #${++built}`)),
    saveLetterPdf: vi.fn(async (leadId: string, pdf: Uint8Array) => {
      const h = hash(pdf)
      stored.set(`${leadId}/${h}`, new Uint8Array(pdf))
      return h
    }),
    readLetterPdf: vi.fn(async (leadId: string, h: string) => stored.get(`${leadId}/${h}`)),
    uploadLetter: vi.fn(),
    syncLetter: vi.fn(),
    jevPrivacyScore: vi.fn(async () => ({ personal: 0.1, choice: "company" as const, model: "jev-test" })),
    pingen: vi.fn(() => ({}) as never),
  }
  return { leads, stored, modules }
}

describe("chainDeps", () => {
  it("buildLetters speichert jedes PDF für den Lead seiner Seite und gibt es zurück", async () => {
    const f = fakes()
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    const pdfs = await deps.buildLetters(seed)
    expect([...pdfs.keys()]).toEqual(["beispiel-gmbh", "muster-ag"])
    expect(f.modules.saveLetterPdf).toHaveBeenCalledTimes(2)
    expect(f.stored.get(`lead-1/${hash(pdfs.get("beispiel-gmbh")!)}`)).toEqual(pdfs.get("beispiel-gmbh"))
    expect(f.stored.get(`lead-2/${hash(pdfs.get("muster-ag")!)}`)).toEqual(pdfs.get("muster-ag"))
    expect(f.modules.buildLetterPdf).toHaveBeenCalledWith(expect.objectContaining({
      url: "https://www.example.de/fuer/beispiel-gmbh?k=abcdefghijklmnop",
      date: new Date("2026-11-20T10:00:00Z"),
      letter: expect.objectContaining({ place: "Musterstadt", closing: "Mit freundlichen Grüßen" }),
    }))
    expect(f.modules.briefUrls).toHaveBeenCalledWith(["beispiel-gmbh", "muster-ag"], expect.objectContaining({ token: "test-token", collection: "landingpages" }), "brief")
  })

  it("buildLetters nimmt bei einer Testkampagne den Schlüssel „test“ in den Brief", async () => {
    const f = fakes()
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    const pdfs = await deps.buildLetters({ ...seed, environment: "test" })
    expect(f.modules.briefUrls).toHaveBeenCalledWith(["beispiel-gmbh-test", "muster-ag-test"], expect.anything(), "test")
    expect(f.modules.buildLetterPdf).toHaveBeenCalledWith(expect.objectContaining({
      page: expect.objectContaining({ slug: "beispiel-gmbh" }),
      url: "https://www.example.de/fuer/beispiel-gmbh-test?k=abcdefghijklmnop",
    }))
    expect(f.modules.leadBySlug).toHaveBeenCalledWith(seed.campaign, "beispiel-gmbh")
    expect([...pdfs.keys()]).toEqual(["beispiel-gmbh", "muster-ag"])
    expect(f.stored.get(`lead-1/${hash(pdfs.get("beispiel-gmbh")!)}`)).toEqual(pdfs.get("beispiel-gmbh"))
    expect(f.stored.get(`lead-2/${hash(pdfs.get("muster-ag")!)}`)).toEqual(pdfs.get("muster-ag"))
  })

  it("buildLetters legt keine Seiten oder Schlüssel an", async () => {
    const f = fakes()
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    await deps.buildLetters(seed)
    await deps.buildLetters({ ...seed, environment: "test" })
    expect(f.modules.setupPages).not.toHaveBeenCalled()
  })

  it("readLetter liefert genau das gespeicherte PDF zum Hash des Leads", async () => {
    const f = fakes()
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    const first = await deps.buildLetters(seed)
    const second = await deps.buildLetters(seed) // neu gebaut: anderes PDF, anderer Hash
    expect(hash(second.get("beispiel-gmbh")!)).not.toBe(hash(first.get("beispiel-gmbh")!))

    expect(await deps.readLetter(seed.campaign, "beispiel-gmbh")).toBeUndefined() // noch kein Hash am Lead
    f.leads.get("beispiel-gmbh")!.letter_pdf_sha256 = hash(first.get("beispiel-gmbh")!)
    const read = await deps.readLetter(seed.campaign, "beispiel-gmbh")
    expect(read).toEqual(first.get("beispiel-gmbh"))
    expect(hash(read!)).toBe(f.leads.get("beispiel-gmbh")!.letter_pdf_sha256)
    expect(f.modules.readLetterPdf).toHaveBeenLastCalledWith("lead-1", hash(first.get("beispiel-gmbh")!))
    expect(await deps.readLetter(seed.campaign, "unbekannt")).toBeUndefined()
  })

  it("meldet eine fehlende Brief-URL verständlich und baut dann nichts", async () => {
    const f = fakes({ urls: ["beispiel-gmbh"] })
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    await expect(deps.buildLetters(seed)).rejects.toThrow(/Keine Brief-URL für muster-ag.*Schlüssel „brief“/)
    expect(f.modules.buildLetterPdf).not.toHaveBeenCalled()
    expect(f.modules.saveLetterPdf).not.toHaveBeenCalled()
  })

  it("verwendet bei Testbriefen niemals die URL des unveränderten Lead-Slugs", async () => {
    const f = fakes({ urls: ["beispiel-gmbh", "muster-ag"] })
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    await expect(deps.buildLetters({ ...seed, environment: "test" })).rejects.toThrow(/Keine Brief-URL für beispiel-gmbh-test, muster-ag-test.*Schlüssel „test“/)
    expect(f.modules.buildLetterPdf).not.toHaveBeenCalled()
    expect(f.modules.saveLetterPdf).not.toHaveBeenCalled()
  })

  it("lädt nur nach Staging hoch und meldet den Outbox-Status", async () => {
    const f = fakes()
    const letter = { id: "l1", status: "created" } as LetterRow
    f.modules.uploadLetter = vi.fn(async () => ({ slug: "beispiel-gmbh", action: "created" as const, letter }))
    const deps = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} })
    const pdf = new Uint8Array([1, 2, 3])
    expect(await deps.upload(seed.campaign, "beispiel-gmbh", "Beispiel GmbH", pdf, "production")).toEqual({ action: "created", status: "created", error: undefined })

    const production = { ...integrations, pingen: { ...integrations.pingen, environment: "production" as const } }
    const blocked = chainDeps(sql, production, env, { modules: f.modules, log: () => {} })
    await expect(blocked.upload(seed.campaign, "beispiel-gmbh", "Beispiel GmbH", pdf, "production")).rejects.toThrow(/staging/)
    await expect(blocked.sync(seed.campaign, "beispiel-gmbh", "production")).rejects.toThrow(/staging/)
    expect(f.modules.uploadLetter).toHaveBeenCalledTimes(1)
  })

  it("Testkampagne: Upload und spätere Statusabgleiche nutzen bei globalem production immer Staging und sandbox", async () => {
    const f = fakes()
    const letter = { id: "l1", landing_slug: "beispiel-gmbh", environment: "sandbox", status: "created", idempotency_key: "test-idempotency-key" } as LetterRow
    f.modules.uploadLetter = vi.fn(uploadLetter)
    f.modules.outbox = {
      claim: vi.fn(async () => ({ claimed: true, letter })),
      record: vi.fn(async () => letter),
      list: vi.fn(async () => [letter]),
    }
    const pingen = {
      environment: "staging" as const,
      authenticate: vi.fn(),
      createDraftLetter: vi.fn(async () => ({ id: "test-letter", status: "draft" })),
      getLetter: vi.fn(),
      sendLetter: vi.fn(),
    }
    f.modules.pingen = vi.fn(() => pingen)
    f.modules.syncLetter = vi.fn()
      .mockResolvedValueOnce(letter)
      .mockResolvedValueOnce({ ...letter, status: "sent" })
    const pdf = new Uint8Array([1, 2, 3])
    // globale Einstellung production ändert für Testkampagnen nichts
    const production = { ...integrations, pingen: { ...integrations.pingen, environment: "production" as const } }
    const deps = chainDeps(sql, production, env, { modules: f.modules, log: () => {} })
    expect(await deps.upload(seed.campaign, "beispiel-gmbh", "Beispiel GmbH", pdf, "test")).toMatchObject({ action: "created" })
    expect(f.modules.outbox.claim).toHaveBeenCalledWith(seed.campaign, "beispiel-gmbh", "Beispiel GmbH", "sandbox", hash(pdf))
    expect(pingen.createDraftLetter).toHaveBeenCalledWith(pdf, "beispiel-gmbh.pdf", "test-idempotency-key")
    expect(await deps.sync(seed.campaign, "beispiel-gmbh", "test")).toBe("created")
    // Ein späterer Lauf hat einen neuen Client und muss dieselbe Umgebung erzwingen.
    const nextRun = chainDeps(sql, production, env, { modules: f.modules, log: () => {} })
    expect(await nextRun.sync(seed.campaign, "beispiel-gmbh", "test")).toBe("sent")
    expect(f.modules.outbox.list).toHaveBeenCalledTimes(2)
    expect(f.modules.outbox.list).toHaveBeenNthCalledWith(1, seed.campaign, "sandbox")
    expect(f.modules.outbox.list).toHaveBeenNthCalledWith(2, seed.campaign, "sandbox")
    expect(f.modules.syncLetter).toHaveBeenCalledTimes(2)
    expect(f.modules.syncLetter).toHaveBeenCalledWith(expect.objectContaining({ letter }))
    expect(f.modules.pingen).toHaveBeenCalledTimes(3)
    for (let call = 1; call <= 3; call++) expect(f.modules.pingen).toHaveBeenNthCalledWith(call, "staging")
    expect(f.modules.uploadLetter).toHaveBeenCalledTimes(1)
  })

  it("Testkampagne: erzwungenes production wirft vor dem Upload und Statusabgleich", async () => {
    const f = fakes()
    f.modules.outbox = { claim: vi.fn(), record: vi.fn(), list: vi.fn() }
    const forced = chainDeps(sql, integrations, env, { modules: f.modules, log: () => {}, outboxEnvironment: "production" })
    await expect(forced.upload(seed.campaign, "beispiel-gmbh", "Beispiel GmbH", new Uint8Array([1, 2, 3]), "test")).rejects.toThrow(/sandbox/)
    await expect(forced.sync(seed.campaign, "beispiel-gmbh", "test")).rejects.toThrow(/sandbox/)
    expect(f.modules.uploadLetter).not.toHaveBeenCalled()
    expect(f.modules.syncLetter).not.toHaveBeenCalled()
    expect(f.modules.outbox.claim).not.toHaveBeenCalled()
    expect(f.modules.outbox.list).not.toHaveBeenCalled()
    expect(f.modules.pingen).not.toHaveBeenCalled()
  })

  it("fragt Jev mit dem Schlüssel aus der Umgebung und dem eingestellten Modell", async () => {
    const f = fakes()
    const contact = { company: "Beispiel GmbH", address: ["Beispiel GmbH", "Musterweg 1"], domain: "beispiel.de" }
    await chainDeps(sql, integrations, env, { modules: f.modules, log: () => {} }).privacyScore(contact)
    expect(f.modules.jevPrivacyScore).toHaveBeenCalledWith(contact, { key: "test-key", model: "jev-test" })
    await expect(chainDeps(sql, integrations, {}, { modules: f.modules }).privacyScore(contact)).rejects.toThrow(/TYPESAFE_API_KEY/)
  })
})
