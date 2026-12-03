import { describe, expect, it } from "vitest"
import type { LeadCandidate, LeadState, Proposal } from "@/lib/acq/contracts"
import { advance, approve, importLeads, importProposals, sha256, type ChainDeps, type Seed } from "@/lib/acq/pipeline"
import { jevPrivacyScore } from "@/lib/acq/privacy"
import { checkLead, checkProposal, companyHasPersonName } from "@/lib/acq/rules"
import type { AcqStore, CampaignRow, LeadRow, ProposalRow } from "@/lib/acq/store"
import { directusSlug, setupPages, type DirectusDeps } from "@/lib/chain/directus-pages"

const NOW = "2026-11-20T10:00:00+01:00"

function candidate(overrides: Partial<LeadCandidate> = {}): LeadCandidate {
  return {
    company: "Beispiel Vertrieb GmbH",
    legalForm: "GmbH",
    domain: "beispiel-vertrieb.de",
    street: "Musterweg 1",
    postalCode: "80331",
    city: "München",
    fitReason: "Bietet Telefon- und E-Mail-Akquise für B2B-Kunden an.",
    imprintUrl: "https://www.beispiel-vertrieb.de/impressum",
    advertisingObjection: false,
    robotsAllowed: true,
    personNameInCompany: false,
    singlePersonCompany: false,
    evidence: [
      { ref: "leistungen", kind: "fact", claim: "Bietet Kaltakquise per Telefon und E-Mail an.", sourceUrl: "https://www.beispiel-vertrieb.de/leistungen", retrievedAt: NOW },
      { ref: "brief", kind: "hypothesis", claim: "Briefe nutzt die Agentur bisher nicht.", sourceUrl: "https://www.beispiel-vertrieb.de/leistungen", retrievedAt: NOW },
    ],
    ...overrides,
  }
}

function proposal(overrides: Partial<Proposal["page"]> = {}): Proposal {
  return {
    slug: "beispiel-vertrieb",
    page: {
      headline: "Briefe als dritter Kanal neben Telefon und E-Mail",
      intro: "Schön, dass Sie den QR-Code gescannt haben. Hier steht ausführlicher, was ich Ihnen vorschlage.",
      observations: [
        { text: "Sie bieten Ihren Kunden Kaltakquise per Telefon und E-Mail an.", evidenceRef: "leistungen" },
        { text: "Wäre ein persönlicher Brief als Türöffner eine Ergänzung für Ihre Kunden?", evidenceRef: "brief" },
      ],
      proposal: ["Ich baue Ihnen eine Kette aus Recherche, persönlicher Seite und Brief."],
      ...overrides,
    },
    letter: {
      subject: "Ein dritter Kanal für Ihre Akquisekunden",
      body: ["auf Ihrer Website beschreiben Sie Telefon- und E-Mail-Akquise.", "Darf ich Ihnen zeigen, wie das aussieht?"],
      evidenceRefs: ["leistungen"],
    },
  }
}

// ---------------------------------------------------------------------------------------------

describe("checkLead", () => {
  it("accepts a clean GmbH", () => expect(checkLead(candidate())).toEqual({ action: "accept" }))

  it("suppresses on an advertising objection", () => {
    expect(checkLead(candidate({ advertisingObjection: true })).action).toBe("suppress")
  })

  it("rejects person names, wrong legal form, robots and foreign sources", () => {
    expect(checkLead(candidate({ company: "Thomas Muster Vertrieb GmbH" })).action).toBe("reject")
    expect(checkLead(candidate({ company: "Beispiel Vertrieb UG (haftungsbeschränkt)" })).action).toBe("reject")
    expect(checkLead(candidate({ legalForm: "UG", company: "Beispiel Vertrieb UG (haftungsbeschränkt)" })).action).toBe("accept")
    expect(checkLead(candidate({ robotsAllowed: false })).action).toBe("reject")
    expect(checkLead(candidate({ singlePersonCompany: true })).action).toBe("reject")
    expect(checkLead(candidate({ imprintUrl: "https://northdata.de/beispiel" })).action).toBe("reject")
    const onlyForeign = candidate({ evidence: [{ ref: "x", kind: "fact", claim: "Firma existiert seit 2010.", sourceUrl: "https://www.northdata.de/x", retrievedAt: NOW }] })
    expect(checkLead(onlyForeign).action).toBe("reject")
  })

  it("rejects evidence that names a person", () => {
    const named = candidate({ evidence: [{ ref: "gf", kind: "fact", claim: "Geschäftsführer Hansen leitet das Team.", sourceUrl: "https://www.beispiel-vertrieb.de/team", retrievedAt: NOW }] })
    expect(checkLead(named)).toMatchObject({ action: "reject" })
  })

  it("spots first names in company names", () => {
    expect(companyHasPersonName("Peter & Partner GmbH")).toBe(true)
    expect(companyHasPersonName("Nordwind UG")).toBe(false)
  })
})

describe("checkProposal", () => {
  const evidence = [{ ref: "leistungen", kind: "fact" as const }, { ref: "brief", kind: "hypothesis" as const }]

  it("accepts a proposal with existing evidence", () => expect(checkProposal(proposal(), evidence)).toEqual([]))

  it("needs proposal points only for the DSB offer", () => {
    const controla = proposal({ proposal: [], offer: "managed" })
    expect(checkProposal(controla, evidence, "saas")).toEqual([])
    expect(checkProposal(proposal({ proposal: [] }), evidence, "dsb").join()).toMatch(/Vorschlagspunkt/)
  })

  it("refuses prices, persons, markup, unknown evidence and hypotheses stated as facts", () => {
    const bad = proposal({
      observations: [
        { text: "Briefe nutzen Sie bisher gar nicht, das ist eine Lücke.", evidenceRef: "brief" },
        { text: "Sie haben einen großen Kundenstamm im Mittelstand.", evidenceRef: "erfunden" },
      ],
      proposal: ["Umsetzung ab 2.900 € pauschal", "Herr Hansen bekommt eine Demo", "<script>alert(1)</script> klingt gut"],
    })
    const problems = checkProposal(bad, evidence).join("\n")
    expect(problems).toMatch(/Hypothese nur als Frage/)
    expect(problems).toMatch(/erfunden gibt es nicht/)
    expect(problems).toMatch(/Preisangabe/)
    expect(problems).toMatch(/Personenname/)
    expect(problems).toMatch(/Markup/)
  })
})

// ---------------------------------------------------------------------------------------------
// In-memory copy of acq.transition / acq.add_proposal (business-os migration 20261120110000)

const ALLOWED = new Set([
  "discovered>checked", "discovered>rejected", "checked>approved", "checked>rejected", "approved>researched", "approved>rejected",
  "researched>researched", "researched>page_ready", "researched>rejected", "page_ready>page_ready", "page_ready>page_approved",
  "page_ready>researched", "page_ready>rejected", "page_approved>letter_ready", "page_approved>researched", "letter_ready>letter_ready",
  "letter_ready>letter_approved", "letter_ready>researched", "letter_ready>rejected", "letter_approved>queued", "letter_approved>researched", "letter_approved>rejected", "queued>sent",
])

function memoryStore(environment: CampaignRow["environment"] = "test") {
  const campaign: CampaignRow = { id: "c1", key: "dsb-agenturen", title: "T", offer: "dsb", segment: "Akquiseagenturen", letter: {}, interest_balancing_ref: "doc", status: "active", environment }
  const leads = new Map<string, LeadRow>()
  const evidence = new Map<string, { ref: string; kind: "fact" | "hypothesis" }[]>()
  const proposals: ProposalRow[] = []
  const suppression = new Set<string>()
  const events: string[] = []
  const store: AcqStore = {
    async campaign(key) { if (key !== campaign.key) throw new Error("unknown"); return campaign },
    async insertLead(campaignId, l) {
      const existing = [...leads.values()].find((x) => x.domain === l.domain)
      if (existing) return { lead: existing, inserted: false }
      const lead: LeadRow = { id: l.domain, campaign_id: campaignId, domain: l.domain, company: l.company, legal_form: l.legalForm, street: l.street, postal_code: l.postalCode, city: l.city, slug: null, state: "discovered", state_reason: null, resume_state: null, approved_revision: null, letter_pdf_sha256: null, approved_pdf_sha256: null }
      leads.set(lead.id, lead)
      evidence.set(lead.id, l.evidence.map((e) => ({ ref: e.ref, kind: e.kind })))
      return { lead, inserted: true }
    },
    async leads(_c, states) { return [...leads.values()].filter((l) => !states || states.includes(l.state)) },
    async leadByDomain(_c, domain) { return leads.get(domain) },
    async evidence(id) { return evidence.get(id) ?? [] },
    async latestProposal(id) { return proposals.filter((p) => p.lead_id === id).at(-1) },
    async addProposal(id, content, sha, actor) {
      const last = await store.latestProposal(id)
      if (last && last.content_sha256 === sha) return last
      const row = { id: `${id}-${proposals.length}`, lead_id: id, revision: (last?.revision ?? 0) + 1, content, content_sha256: sha, created_by: actor }
      proposals.push(row)
      await store.transition(id, "researched", actor)
      return row
    },
    async setSlug(id, slug) { leads.get(id)!.slug = slug },
    async suppress(domain) { suppression.add(domain) },
    async isSuppressed(domain) { return suppression.has(domain) },
    async transition(id, to, actor, reason = null, detail: any = {}) {
      const lead = leads.get(id)!
      let target: LeadState = to
      if (!["suppressed", "rejected", "failed"].includes(to) && suppression.has(lead.domain)) target = "suppressed"
      const ok = lead.state === "failed" ? target === lead.resume_state || ["rejected", "suppressed"].includes(target)
        : ALLOWED.has(`${lead.state}>${target}`) || (target === "suppressed" && !["suppressed", "sent"].includes(lead.state))
          || (target === "failed" && !["rejected", "suppressed", "sent", "failed"].includes(lead.state))
      if (!ok) throw new Error(`transition ${lead.state} -> ${target} not allowed`)
      if (["approved", "page_approved", "letter_approved"].includes(target) && !actor.startsWith("human:")) throw new Error("needs a human approval")
      if (target === "page_approved" && detail.revision !== (await store.latestProposal(id))?.revision) throw new Error("revision")
      if (target === "letter_approved" && detail.pdf_sha256 !== lead.letter_pdf_sha256) throw new Error("pdf")
      const prev = lead.state
      Object.assign(lead, {
        state: target, state_reason: reason, resume_state: target === "failed" ? prev : null,
        approved_revision: target === "page_approved" ? detail.revision : target === "researched" ? null : lead.approved_revision,
        letter_pdf_sha256: target === "letter_ready" ? detail.pdf_sha256 : target === "researched" ? null : lead.letter_pdf_sha256,
        approved_pdf_sha256: target === "letter_approved" ? detail.pdf_sha256 : ["researched", "letter_ready"].includes(target) ? null : lead.approved_pdf_sha256,
      })
      events.push(`${lead.domain}:${prev}>${target}`)
      return { ...lead }
    },
  }
  return { store, leads, suppression, events }
}

function fakeDeps(overrides: Partial<ChainDeps> = {}) {
  const pdfs = new Map<string, Uint8Array>()
  const uploads: string[] = []
  const uploadEnvs: string[] = []
  const syncEnvs: string[] = []
  const seeds: Seed[] = []
  const deps: ChainDeps = {
    async setupPages(seed) { seeds.push(seed) },
    async buildLetters(seed) {
      for (const page of seed.pages) pdfs.set(page.slug, new TextEncoder().encode(`PDF ${page.slug} ${page.letter.address.join("|")}`))
      return new Map(pdfs)
    },
    async readLetter(_c, slug) { return pdfs.get(slug) },
    async upload(_c, slug, _co, _pdf, environment) { uploads.push(slug); uploadEnvs.push(environment); return { action: "created", status: "created" } },
    async privacyScore() { return { personal: 0.05, choice: "company", model: "jev-latest" } },
    async sync(_c, _slug, environment) { syncEnvs.push(environment); return "sent" },
    log() {},
    ...overrides,
  }
  return { deps, pdfs, uploads, seeds, uploadEnvs, syncEnvs }
}

const log = () => {}

describe("chain", () => {
  it.each([
    ["test", 55, true], ["test", 56, false], ["test", 60, false],
    ["production", 60, true], ["production", 61, false],
  ] as const)("validates the Directus slug length on import: %s, %s characters", async (environment, length, accepted) => {
    const { store, leads } = memoryStore(environment)
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate({ company: "Beispiel GmbH" })] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    const messages: string[] = []
    const slug = "b".repeat(length)
    expect(await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal(), slug }],
    }, (line) => messages.push(line))).toEqual({ stored: accepted ? 1 : 0, refused: accepted ? 0 : 1, unchanged: 0 })
    const lead = leads.get("beispiel-vertrieb.de")!
    const saved = await store.latestProposal(lead.id)
    if (accepted) {
      expect(lead).toMatchObject({ state: "researched", slug })
      expect(saved?.content.slug).toBe(slug)
    } else {
      expect(lead).toMatchObject({ state: "approved", slug: null })
      expect(saved).toBeUndefined()
      expect(messages.join("\n")).toContain("Directus-Slug")
      expect(messages.join("\n")).toContain("höchstens 60 Zeichen")
      if (environment === "test") expect(messages.join("\n")).toContain("Endung „-test“")
    }
  })

  it.each(["test", "production"] as const)("runs a %s campaign lead from import to sent, stopping at every human gate", async (environment) => {
    const { store, leads } = memoryStore(environment)
    const { deps, pdfs, uploads, seeds, uploadEnvs, syncEnvs } = fakeDeps()
    expect(await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)).toMatchObject({ checked: 1 })
    const lead = () => leads.get("beispiel-vertrieb.de")!

    // without lead approval no proposal is accepted
    expect(await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)).toMatchObject({ refused: 1 })
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    expect(await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)).toMatchObject({ stored: 1 })
    expect(lead().state).toBe("researched")

    await advance(store, deps, "dsb-agenturen")
    expect(lead().state).toBe("page_ready")
    await advance(store, deps, "dsb-agenturen") // waits for the page approval
    expect(lead().state).toBe("page_ready")

    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "page", "johannes")
    await advance(store, deps, "dsb-agenturen")
    expect(lead().state).toBe("letter_ready")
    expect(new TextDecoder().decode(pdfs.get("beispiel-vertrieb"))).toContain("Geschäftsführung")
    expect(seeds[0].pages[0].offer).toBe("dsb")
    expect(uploads).toEqual([])

    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "letter", "johannes")
    await advance(store, deps, "dsb-agenturen")
    expect(uploads).toEqual(["beispiel-vertrieb"])
    expect(seeds[0].environment).toBe(environment)
    expect(uploadEnvs).toEqual([environment])
    expect(syncEnvs).toEqual([environment])
    expect(lead().state).toBe("sent")
  })

  it("never uploads a PDF other than the approved one", async () => {
    const { store, leads } = memoryStore()
    const { deps, pdfs, uploads } = fakeDeps()
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "page", "johannes")
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "letter", "johannes")
    pdfs.set("beispiel-vertrieb", new TextEncoder().encode("anderes PDF"))
    await advance(store, deps, "dsb-agenturen")
    expect(uploads).toEqual([])
    expect(leads.get("beispiel-vertrieb.de")).toMatchObject({ state: "failed", resume_state: "letter_approved" })
  })

  it("does not upload a lead that was suppressed after the letter approval", async () => {
    const { store, leads, suppression } = memoryStore()
    const { deps, uploads } = fakeDeps()
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "page", "johannes")
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "letter", "johannes")
    suppression.add("beispiel-vertrieb.de")
    await advance(store, deps, "dsb-agenturen")
    expect(uploads).toEqual([])
    expect(leads.get("beispiel-vertrieb.de")).toMatchObject({ state: "suppressed", state_reason: "Sperrliste" })
  })

  it("uploads a lead that is not suppressed and queues it", async () => {
    const { store, leads } = memoryStore()
    const syncEnvs: string[] = []
    const { deps, uploads } = fakeDeps({
      async sync(_c, _slug, environment) {
        syncEnvs.push(environment)
        return syncEnvs.length > 1 ? "sent" : undefined
      },
    })
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "page", "johannes")
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "letter", "johannes")
    expect(leads.get("beispiel-vertrieb.de")!.state).toBe("letter_approved")
    await advance(store, deps, "dsb-agenturen")
    expect(uploads).toEqual(["beispiel-vertrieb"])
    expect(leads.get("beispiel-vertrieb.de")).toMatchObject({ state: "queued" })
    await advance(store, deps, "dsb-agenturen")
    expect(syncEnvs).toEqual(["test", "test"])
    expect(uploads).toEqual(["beispiel-vertrieb"])
    expect(leads.get("beispiel-vertrieb.de")).toMatchObject({ state: "sent" })
  })

  it("a new proposal revision drops the page approval", async () => {
    const { store, leads } = memoryStore()
    const { deps } = fakeDeps()
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "page", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal({ headline: "Eine neue Überschrift für die Seite" }) }] }, log)
    expect(leads.get("beispiel-vertrieb.de")).toMatchObject({ state: "researched", approved_revision: null })
  })

  it("suppression wins and the agent cannot approve", async () => {
    const { store, leads, suppression } = memoryStore()
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate(), candidate({ domain: "andere-agentur.de", company: "Andere Agentur GmbH", imprintUrl: "https://andere-agentur.de/impressum", advertisingObjection: true })] }, log)
    expect(leads.get("andere-agentur.de")!.state).toBe("suppressed")
    expect(suppression.has("andere-agentur.de")).toBe(true)
    await expect(store.transition("beispiel-vertrieb.de", "approved", "agent:claude")).rejects.toThrow(/human/)
    suppression.add("beispiel-vertrieb.de")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    expect(leads.get("beispiel-vertrieb.de")!.state).toBe("suppressed")
  })

  it("a failing page setup marks the leads failed and keeps the resume point", async () => {
    const { store, leads } = memoryStore()
    const { deps } = fakeDeps({ async setupPages() { throw new Error("Directus 503") } })
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)
    await advance(store, deps, "dsb-agenturen")
    expect(leads.get("beispiel-vertrieb.de")).toMatchObject({ state: "failed", resume_state: "researched", state_reason: "Directus 503", slug: "beispiel-vertrieb" })
    expect(await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal(), slug: "beispiel-test" }],
    }, log)).toMatchObject({ refused: 1 })
  })

  it.each(["test", "production"] as const)("isolates a slug collision in %s and resumes with an imported replacement slug", async (environment) => {
    const { store, leads, events } = memoryStore(environment)
    const conflictSlug = directusSlug("beispiel", environment)
    const replacementSlug = directusSlug("beispiel-neu", environment)
    const calls: { method: string; path: string; body: any }[] = []
    const directus: DirectusDeps = {
      url: "https://cms.example.de", collection: "landingpages", siteUrl: "https://www.example.de", token: "test-token",
      async fetch(url, init) {
        const parsed = new URL(url)
        const method = init?.method ?? "GET"
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        calls.push({ method, path: parsed.pathname, body })
        let data: unknown
        if (method === "GET" && parsed.pathname === "/items/landingpages") {
          data = parsed.searchParams.get("filter[slug][_eq]") === conflictSlug ? [{ id: 3, campaign: "andere-kampagne", environment }] : []
        } else if (method === "GET" && parsed.pathname === "/items/landingpages_keys") {
          data = []
        } else if (method === "POST" && parsed.pathname === "/items/landingpages") {
          data = { id: body.slug === replacementSlug ? 5 : 4 }
        } else if (method === "POST" && parsed.pathname === "/items/landingpages_keys") {
          data = {}
        } else {
          throw new Error(`Unexpected Directus request: ${method} ${parsed.pathname}`)
        }
        return new Response(JSON.stringify({ data }))
      },
    }
    const messages: string[] = []
    const { deps, uploads } = fakeDeps({ setupPages: (seed) => setupPages(seed, directus), log: (line) => messages.push(line) })
    const other = candidate({
      company: "Muster GmbH", domain: "muster.example", imprintUrl: "https://muster.example/impressum",
      evidence: candidate().evidence.map((e) => ({ ...e, sourceUrl: "https://muster.example/leistungen" })),
    })
    const candidates = [candidate({ company: "Beispiel GmbH" }), other]
    // Exercise a conflict both before and after a successful lead.
    if (environment === "production") candidates.reverse()
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: candidates }, log)
    for (const lead of candidates) await approve(store, "dsb-agenturen", lead.domain, "lead", "johannes")
    await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [
        { domain: "beispiel-vertrieb.de", ...proposal(), slug: "beispiel" },
        { domain: "muster.example", ...proposal(), slug: "muster" },
      ],
    }, log)

    await advance(store, deps, "dsb-agenturen")
    const conflict = leads.get("beispiel-vertrieb.de")!
    expect(conflict).toMatchObject({ state: "failed", resume_state: "researched", slug: null })
    expect(conflict.state_reason).toContain(`Slug „${conflictSlug}“ gehört schon zur Kampagne „andere-kampagne“`)
    expect(conflict.state_reason).toContain("import-proposals")
    expect(messages.some((line) => line.includes(conflict.state_reason!))).toBe(true)
    expect(leads.get("muster.example")).toMatchObject({ state: "page_ready", slug: "muster" })
    expect(calls.some((c) => c.method === "PATCH")).toBe(false)
    expect(calls.filter((c) => c.path === "/items/landingpages_keys" && c.method === "POST").every((c) => c.body.landingpage === 4)).toBe(true)

    const invalid = proposal()
    invalid.page.observations[0].evidenceRef = "unbekannt"
    expect(await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: conflict.domain, ...invalid, slug: "beispiel-neu" }],
    }, log)).toMatchObject({ refused: 1 })
    expect(conflict).toMatchObject({ state: "failed", slug: null })

    expect(await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: conflict.domain, ...proposal(), slug: "beispiel-neu" }],
    }, log)).toMatchObject({ stored: 1, refused: 0 })
    expect(conflict).toMatchObject({ state: "researched", slug: "beispiel-neu", resume_state: null })
    expect(events).toContain(`${conflict.domain}:failed>researched`)
    await advance(store, deps, "dsb-agenturen")
    expect(conflict.state).toBe("page_ready")
    expect(calls.find((c) => c.method === "POST" && c.body.slug === replacementSlug)?.body).toMatchObject({
      company: "Beispiel GmbH", slug: replacementSlug, campaign: "dsb-agenturen", environment,
    })
    expect(calls.filter((c) => c.method === "POST" && c.path === "/items/landingpages").map((c) => c.body.slug)).toEqual([directusSlug("muster", environment), replacementSlug])
    expect(await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: conflict.domain, ...proposal(), slug: "noch-ein-slug" }],
    }, log)).toMatchObject({ refused: 1 })
    expect(conflict.slug).toBe("beispiel-neu")
    expect(uploads).toEqual([])
  })

  it.each([
    ["test", "environment"], ["production", "environment"],
    ["test", "field"], ["production", "field"],
  ] as const)("isolates a Directus %s campaign's %s error to its lead", async (environment, failure) => {
    const { store, leads } = memoryStore(environment)
    const calls: { method: string; path: string; body: any }[] = []
    const otherEnvironment = environment === "test" ? "production" : "test"
    const directus: DirectusDeps = {
      url: "https://cms.example.de", collection: "landingpages", siteUrl: "https://www.example.de", token: "test-token",
      async fetch(url, init) {
        const parsed = new URL(url)
        const method = init?.method ?? "GET"
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        calls.push({ method, path: parsed.pathname, body })
        let data: unknown = []
        if (method === "GET" && parsed.pathname === "/items/landingpages" && parsed.searchParams.get("filter[slug][_eq]") === directusSlug("beispiel", environment)) {
          if (failure === "field") return new Response(JSON.stringify({ errors: [{ message: "Field environment is not available" }] }), { status: 403 })
          data = [{ id: 3, campaign: "dsb-agenturen", environment: otherEnvironment }]
        } else if (method === "POST") {
          data = { id: 4 }
        }
        return new Response(JSON.stringify({ data }))
      },
    }
    const other = candidate({
      company: "Muster GmbH", domain: "muster.example", imprintUrl: "https://muster.example/impressum",
      evidence: candidate().evidence.map((e) => ({ ...e, sourceUrl: "https://muster.example/leistungen" })),
    })
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate({ company: "Beispiel GmbH" }), other] }, log)
    for (const domain of ["beispiel-vertrieb.de", "muster.example"]) await approve(store, "dsb-agenturen", domain, "lead", "johannes")
    await importProposals(store, {
      campaign: "dsb-agenturen", agent: "claude", proposals: [
        { domain: "beispiel-vertrieb.de", ...proposal(), slug: "beispiel" },
        { domain: "muster.example", ...proposal(), slug: "muster" },
      ],
    }, log)
    const messages: string[] = []
    const { deps } = fakeDeps({ setupPages: (seed) => setupPages(seed, directus), log: (line) => messages.push(line) })
    await advance(store, deps, "dsb-agenturen")
    const failed = leads.get("beispiel-vertrieb.de")!
    expect(failed).toMatchObject({ state: "failed", resume_state: "researched", slug: "beispiel" })
    if (failure === "environment") {
      expect(failed.state_reason).toContain(`Umgebung „${otherEnvironment}“`)
      expect(failed.state_reason).toContain(`Umgebung „${environment}“`)
    } else {
      expect(failed.state_reason).toContain("environment")
      expect(failed.state_reason).toContain("Lese- und Schreibrecht")
    }
    expect(messages.some((line) => line.includes(failed.state_reason!))).toBe(true)
    expect(leads.get("muster.example")).toMatchObject({ state: "page_ready", slug: "muster" })
    expect(calls.some((c) => c.method === "PATCH")).toBe(false)
    expect(calls.filter((c) => c.method === "POST" && c.path === "/items/landingpages").map((c) => c.body.slug)).toEqual([directusSlug("muster", environment)])
    const keys = calls.filter((c) => c.method === "POST" && c.path === "/items/landingpages_keys")
    expect(keys).toHaveLength(environment === "test" ? 1 : 2)
    expect(keys.every((c) => c.body.landingpage === 4)).toBe(true)
  })

  it("hashes are stable", () => expect(sha256("a")).toHaveLength(64))
})

describe("Jev-Prüfung vor dem Versand", () => {
  async function toLetterApproved(deps: ChainDeps) {
    const { store, leads } = memoryStore()
    await importLeads(store, { campaign: "dsb-agenturen", agent: "claude", leads: [candidate()] }, log)
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "lead", "johannes")
    await importProposals(store, { campaign: "dsb-agenturen", agent: "claude", proposals: [{ domain: "beispiel-vertrieb.de", ...proposal() }] }, log)
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "page", "johannes")
    await advance(store, deps, "dsb-agenturen")
    await approve(store, "dsb-agenturen", "beispiel-vertrieb.de", "letter", "johannes")
    return { store, lead: () => leads.get("beispiel-vertrieb.de")! }
  }

  it("lehnt ab, wenn Jev personenbezogene Daten für wahrscheinlich hält", async () => {
    const contacts: unknown[] = []
    const { deps, uploads } = fakeDeps({ async privacyScore(c) { contacts.push(c); return { personal: 0.62, choice: "personal", model: "jev-latest" } } })
    const { store, lead } = await toLetterApproved(deps)
    await advance(store, deps, "dsb-agenturen")
    expect(uploads).toEqual([])
    expect(lead()).toMatchObject({ state: "rejected" })
    expect(lead().state_reason).toMatch(/62 %/)
    expect(contacts[0]).toMatchObject({ address: expect.arrayContaining(["Geschäftsführung"]), domain: "beispiel-vertrieb.de" })
  })

  it("versendet nichts, wenn Jev nicht antwortet, und versucht es im nächsten Lauf erneut", async () => {
    const { deps, uploads } = fakeDeps({ async privacyScore() { throw new Error("TYPESAFE_API_KEY fehlt") } })
    const { store, lead } = await toLetterApproved(deps)
    await advance(store, deps, "dsb-agenturen")
    expect(uploads).toEqual([])
    expect(lead()).toMatchObject({ state: "failed", resume_state: "letter_approved" })
  })

  it("liest die Antwort von Jev wie der Model Router", async () => {
    const reply = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 })
    const contact = { company: "Beispiel GmbH", address: ["Beispiel GmbH", "Geschäftsführung"], domain: "beispiel.de" }
    expect((await jevPrivacyScore(contact, { key: "k", fetcher: reply({ answers: { privacy: { choice: "company", probabilities: { company: 0.9, personal: 0.1 } } } }) })).personal).toBeCloseTo(0.1)
    expect((await jevPrivacyScore(contact, { key: "k", fetcher: reply({ answers: { privacy: { choice: "company", confidence: 0.8 } } }) })).personal).toBeCloseTo(0.1)
    expect((await jevPrivacyScore(contact, { key: "k", fetcher: reply({ answers: { privacy: { choice: "personal", confidence: 0.2 } } }) })).personal).toBeCloseTo(0.6)
    await expect(jevPrivacyScore(contact, { key: "k", fetcher: async () => new Response("", { status: 503 }) })).rejects.toThrow(/503/)
  })
})
