import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const queries = vi.hoisted(() => ({
  getCampaign: vi.fn(), leadDetail: vi.fn(), listInboxLeads: vi.fn(), getIntegration: vi.fn(),
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/queries", () => queries)
vi.mock("@/lib/server/session", () => ({ requireUser: async () => ({ name: "erika" }) }))
vi.mock("@/components/shell", () => ({ Shell: ({ children }: { children: ReactNode }) => createElement("main", null, children) }))
vi.mock("@/components/decision", () => ({ LeadDecision: () => null }))

import InboxPage from "@/app/page"
import LeadPage from "@/app/campaigns/[key]/leads/[domain]/page"
import { getLandingPagePreview } from "@/lib/server/landing-page-preview"
import type { CampaignSummary, LeadDetail, ProposalDetail } from "@/lib/server/queries"

const testKey = "test-key-" + "t".repeat(16)
const briefKey = "brief-key-" + "b".repeat(16)
const config = { url: "https://cms.example.test", collection: "beispielseiten", siteUrl: "https://www.example.test" }
const campaign: CampaignSummary = {
  key: "beispiel-kampagne", title: "Beispiel GmbH", offer: "dsb", segment: "Erfundene Firmen",
  status: "active", environment: "production", letter: {}, counts: {}, interest_balancing: null,
}
const lead: LeadDetail = {
  id: "beispiel-lead", campaign: campaign.key, company: "Beispiel GmbH", legal_form: "GmbH", domain: "beispiel.test",
  street: "Musterweg 1", postal_code: "12345", city: "Musterstadt", niche: null, fit_reason: "Erfundene Begründung",
  slug: "beispiel", state: "page_ready", state_reason: null, resume_state: null, approved_revision: null,
  letter_pdf_sha256: null, approved_pdf_sha256: null, updated_at: new Date("2026-12-03T10:00:00Z"),
}
const proposal: ProposalDetail = {
  revision: 3, created_by: "agent:beispiel", created_at: lead.updated_at,
  content: {
    page: {
      headline: "Hallo Beispiel GmbH", intro: "Intro der Revision 3", observations: [{ text: "Erfundene Beobachtung", evidenceRef: "B1" }],
      proposal: ["Erfundener Vorschlag"], offer: "dsb",
    },
    letter: { subject: "Erfundener Brief", body: ["Beispieltext"] },
  },
}
const testRow = { purpose: "test", active: true, access_key: testKey, landingpage: { slug: "beispiel", campaign: campaign.key, company: lead.company } }
const briefRow = { ...testRow, purpose: "brief", access_key: briefKey }

/** Directus-Fälschung mit denselben Filtern wie die API; brief steht absichtlich zuerst. */
function fakeDirectus(rows = [briefRow, testRow]) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.method).toBe("GET")
    expect(init?.cache).toBe("no-store")
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token")
    const request = new URL(url)
    expect(request.origin).toBe(config.url)
    expect(request.pathname).toBe(`/items/${config.collection}_keys`)
    const q = request.searchParams
    expect(q.get("filter[purpose][_eq]")).toBe("test")
    expect(q.get("filter[active][_eq]")).toBe("true")
    expect(q.get("filter[landingpage][campaign][_eq]")).toBe(campaign.key)
    expect(q.get("filter[landingpage][company][_eq]")).toBe(lead.company)
    const data = rows.filter((row) => row.purpose === q.get("filter[purpose][_eq]")
      && String(row.active) === q.get("filter[active][_eq]")
      && row.landingpage.campaign === q.get("filter[landingpage][campaign][_eq]")
      && row.landingpage.company === q.get("filter[landingpage][company][_eq]"))
    return new Response(JSON.stringify({ data }))
  })
  vi.stubGlobal("fetch", fetcher)
  return fetcher
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv("DIRECTUS_SETUP_TOKEN", "test-token")
  queries.getCampaign.mockResolvedValue(campaign)
  queries.leadDetail.mockResolvedValue({ lead, evidence: [], events: [], proposal })
  queries.listInboxLeads.mockResolvedValue([{
    campaign_key: campaign.key, campaign_title: campaign.title, company: lead.company, domain: lead.domain,
    city: lead.city, state: lead.state, updated_at: lead.updated_at, evidence_count: 0, latest_revision: proposal.revision, letter_subject: null,
  }])
  queries.getIntegration.mockResolvedValue({ key: "directus", config })
  fakeDirectus()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const views = [
  ["Posteingang, Reiter Seite", async () => renderToStaticMarkup(await InboxPage({ searchParams: Promise.resolve({ tab: "seite" }) }))],
  ["Lead-Detailseite", async () => renderToStaticMarkup(await LeadPage({ params: Promise.resolve({ key: campaign.key, domain: lead.domain }) }))],
] as const

describe.each(views)("Landingpage prüfen: %s", (_name, render) => {
  it.each(["test", "production"] as const)("verlinkt bei Kampagnenumgebung %s ausschließlich den Testschlüssel oberhalb der Revision", async (environment) => {
    queries.getCampaign.mockResolvedValue({ ...campaign, environment })
    // Testkampagne: Seite liegt unter beispiel-test; der Lead behält den Slug beispiel. Die Seite der anderen Umgebung wird nicht gefunden.
    const dSlug = environment === "test" ? "beispiel-test" : "beispiel"
    const other = environment === "test" ? "beispiel" : "beispiel-test"
    const row = (slug: string) => ({ ...testRow, landingpage: { ...testRow.landingpage, slug } })
    fakeDirectus([row(other), row(dSlug)].map((r) => r.landingpage.slug === dSlug ? r : { ...r, access_key: "x".repeat(22) }))
    const html = await render()
    expect(queries.getIntegration).toHaveBeenCalledWith("directus")
    expect(html).toContain(`<a href="${config.siteUrl}/fuer/${dSlug}?k=${testKey}" target="_blank" rel="noreferrer">Seite ansehen</a>`)
    expect(html).toContain(`<span class="muted">${config.siteUrl}/fuer/${dSlug}</span>`)
    expect(html.split(testKey)).toHaveLength(2) // Schlüssel nur einmal, im href.
    expect(html).not.toContain(briefKey)
    expect(html.indexOf("Seite ansehen")).toBeLessThan(html.indexOf("Hallo Beispiel GmbH"))
    expect(html).toContain("Intro der Revision 3")
    expect(html).toContain("Erfundene Beobachtung")
    expect(html).toContain("Erfundener Vorschlag")
  })

  it("zeigt vor page_ready einen Hinweis, auch wenn schon Seitentexte und ein Slug vorliegen", async () => {
    queries.leadDetail.mockResolvedValue({ lead: { ...lead, state: "checked" }, evidence: [], events: [], proposal })
    const fetcher = fakeDirectus()
    const html = await render()
    expect(html).toContain("Die Seite ist noch nicht in Directus angelegt.")
    expect(html).not.toContain("Seite ansehen")
    expect(html).toContain("Intro der Revision 3")
    expect(queries.getIntegration).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it.each<[string, (typeof testRow)[]]>([
    ["ohne Seite", []],
    ["ohne Testschlüssel", [briefRow]],
    ["mit inaktivem Testschlüssel", [{ ...testRow, active: false }]],
    ["mit ungültigem Testschlüssel", [{ ...testRow, access_key: "kurz" }]],
    ["mit gleichem Slug in anderer Kampagne", [{ ...testRow, landingpage: { ...testRow.landingpage, campaign: "andere-kampagne" } }]],
    ["mit gleichem Slug für andere Firma", [{ ...testRow, landingpage: { ...testRow.landingpage, company: "Andere Beispiel GmbH" } }]],
  ])("zeigt %s einen Hinweis", async (_scenario, rows) => {
    fakeDirectus(rows)
    const html = await render()
    expect(html).toContain("Keine Seite mit aktivem Testschlüssel verfügbar.")
    expect(html).not.toContain("Seite ansehen")
    expect(html).toContain("Intro der Revision 3")
  })

  it.each(["HTTP-Fehler", "Verbindungsfehler"])("lädt trotz Directus-%s mit kurzem Hinweis und Textvergleich", async (failure) => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (failure === "Verbindungsfehler") throw new Error("Directus nicht erreichbar: test-token")
      return new Response(JSON.stringify({ errors: [{ message: "interne Details: test-token" }] }), { status: 503 })
    }))
    const html = await render()
    expect(html).toContain("Seite derzeit nicht erreichbar.")
    expect(html).not.toContain("Seite ansehen")
    expect(html).not.toContain("test-token")
    expect(html).not.toContain("interne Details")
    expect(html).toContain("Intro der Revision 3")
  })
})

describe("Zeitlimit und Sonderfälle", () => {
  it.each(["Einstellungen", "Verbindung", "Antworttext"])("begrenzt die gesamte Wartezeit auf zwei Sekunden bei hängenden %s", async (step) => {
    vi.useFakeTimers()
    const signals: AbortSignal[] = []
    if (step === "Einstellungen") queries.getIntegration.mockImplementation(() => new Promise(() => {}))
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal)
      return step === "Antworttext"
        ? Promise.resolve({ ok: true, status: 200, text: () => new Promise(() => {}) })
        : new Promise(() => {})
    }))
    const pending = getLandingPagePreview(lead, "production")
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await pending).toEqual({ message: "Seite derzeit nicht erreichbar. Bitte später erneut versuchen." })
    if (step !== "Einstellungen") expect(signals[0]?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it("fängt Fehler beim Lesen der Einstellungen ab", async () => {
    queries.getIntegration.mockRejectedValue(new Error("Datenbank nicht erreichbar"))
    expect(await getLandingPagePreview(lead, "production")).toHaveProperty("message")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("zeigt ohne Setup-Token einen Hinweis ohne Directus-Aufruf", async () => {
    vi.stubEnv("DIRECTUS_SETUP_TOKEN", "")
    expect(await getLandingPagePreview(lead, "production")).toHaveProperty("message")
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([undefined, { config: {} }])("zeigt ohne Directus-Konfiguration einen Hinweis", async (integration) => {
    queries.getIntegration.mockResolvedValue(integration)
    expect(await getLandingPagePreview(lead, "production")).toHaveProperty("message")
    expect(fetch).not.toHaveBeenCalled()
  })

  it("zeigt ohne Slug einen Hinweis ohne Directus-Aufruf", async () => {
    expect(await getLandingPagePreview({ ...lead, slug: null }, "production")).toHaveProperty("message")
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(["page_ready", "page_approved", "letter_ready", "letter_approved", "queued", "sent"])("verlinkt die Seite auch im Zustand %s", async (state) => {
    expect(await getLandingPagePreview({ ...lead, state }, "production")).toHaveProperty("url", `${config.siteUrl}/fuer/beispiel?k=${testKey}`)
  })

  it("behält den Link bei einem Fehler nach dem Seitenaufbau", async () => {
    expect(await getLandingPagePreview({ ...lead, state: "failed", resume_state: "page_approved" }, "production")).toHaveProperty("url")
  })

  it("fragt Directus in anderen Posteingangsreitern nicht ab", async () => {
    const html = renderToStaticMarkup(await InboxPage({ searchParams: Promise.resolve({ tab: "belege" }) }))
    expect(html).not.toContain("Seite ansehen")
    expect(queries.getIntegration).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("zeigt den Link im Standardreiter bei page_ready auch ohne Seitentext", async () => {
    queries.leadDetail.mockResolvedValue({ lead, evidence: [], events: [], proposal: undefined })
    const html = renderToStaticMarkup(await InboxPage({ searchParams: Promise.resolve({}) }))
    expect(html).toContain("Seite ansehen")
    expect(html).toContain("Noch kein Seitentext.")
  })
})
