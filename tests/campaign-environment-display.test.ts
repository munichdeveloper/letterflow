import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const queries = vi.hoisted(() => ({
  listCampaigns: vi.fn(), getCampaign: vi.fn(), campaignLeads: vi.fn(), getPingenEnvironment: vi.fn(), countWaitingLeads: vi.fn(), draftTestLetters: vi.fn(async () => []),
}))
vi.mock("@/lib/server/queries", () => queries)
vi.mock("@/lib/server/session", () => ({ requireUser: async () => ({ name: "erika" }) }))
vi.mock("@/app/actions", () => ({
  approveInterestBalancingVersion: vi.fn(), login: vi.fn(), logout: vi.fn(),
  runCampaignChain: vi.fn(), runIntegrationTest: vi.fn(), saveCampaign: vi.fn(), saveIntegrationSettings: vi.fn(), uploadInterestBalancing: vi.fn(), submitCampaignTestLetters: vi.fn(),
}))

import CampaignsPage from "@/app/campaigns/page"
import CampaignPage from "@/app/campaigns/[key]/page"
import { CampaignEnvironmentBadge } from "@/components/campaign-environment"
import { CampaignForm } from "@/components/forms"
import { Shell } from "@/components/shell"
import type { CampaignInput } from "@/lib/campaigns"
import type { CampaignSummary } from "@/lib/server/queries"

const campaign = {
  key: "beispiel-gmbh", title: "Beispiel GmbH", offer: "dsb", segment: "Erfundene Firmen am Musterweg 1",
  status: "active", environment: "test", counts: {}, interest_balancing: null,
  letter: {
    sender: "Beispiel GmbH, Musterweg 1", place: "Musterstadt", salutation: "Sehr geehrte Damen und Herren,",
    qrText: "Mehr erfahren", closing: "Mit freundlichen Grüßen", signature: ["Erika Beispiel"],
    footer: "Widerspruch und Datenschutz: example.test",
  },
} satisfies CampaignSummary & CampaignInput

beforeEach(() => {
  vi.resetAllMocks()
  queries.listCampaigns.mockResolvedValue([campaign])
  queries.getCampaign.mockResolvedValue(campaign)
  queries.draftTestLetters.mockResolvedValue([])
  queries.campaignLeads.mockResolvedValue([])
  queries.getPingenEnvironment.mockResolvedValue("staging")
  queries.countWaitingLeads.mockResolvedValue(0)
})

describe("Kampagnenumgebung anzeigen (Beispiel GmbH)", () => {
  it("unterscheidet Test und Echt durch Text und eigene Darstellung", () => {
    const test = renderToStaticMarkup(createElement(CampaignEnvironmentBadge, { environment: "test" }))
    const production = renderToStaticMarkup(createElement(CampaignEnvironmentBadge, { environment: "production" }))
    expect(test).toContain('class="campaign-environment campaign-environment-test"')
    expect(test).toContain(">Test</span>")
    expect(production).toContain('class="campaign-environment campaign-environment-production"')
    expect(production).toContain(">Echt</span>")
  })

  it("zeigt beide Umgebungen in der Kampagnenliste", async () => {
    queries.listCampaigns.mockResolvedValue([campaign, { ...campaign, key: "beispiel-echt", environment: "production" }])
    const page = await CampaignsPage()
    const html = renderToStaticMarkup(await Shell(page.props))
    expect(html).toContain("Beispiel GmbH")
    expect(html).toContain(">Test</span>")
    expect(html).toContain(">Echt</span>")
  })

  it.each(["test", "production"] as const)("zeigt %s auch in der Kampagnenansicht", async (environment) => {
    queries.getCampaign.mockResolvedValue({ ...campaign, environment })
    const page = await CampaignPage({ params: Promise.resolve({ key: campaign.key }) })
    const html = renderToStaticMarkup(await Shell(page.props))
    expect(html).toContain("Beispiel GmbH")
    expect(html).toContain(environment === "test" ? ">Test</span>" : ">Echt</span>")
    // Die Umgebung ist fest: keine Umstellung, weder zu Echt noch zurück zu Test.
    expect(html).not.toContain("umstellen")
    expect(html).not.toContain('name="confirmEnvironment"')
  })

  it("wählt Test beim Anlegen vor und bietet Echt ausdrücklich an", () => {
    const html = renderToStaticMarkup(createElement(CampaignForm))
    expect(html).toContain('<select name="environment">')
    expect(html).toContain('<option value="test" selected="">Test</option>')
    expect(html).toContain('<option value="production">Echt</option>')
  })

  it("bietet im normalen Bearbeiten-Formular keine Umstellung an", () => {
    const input: CampaignInput = { ...campaign, environment: "production" }
    const html = renderToStaticMarkup(createElement(CampaignForm, { campaign: input }))
    expect(html).not.toContain('name="environment"')
    expect(html).not.toContain('name="confirmEnvironment"')
  })

  it.each(["staging", "production"] as const)("zeigt die globale Pingen-Einstellung %s unabhängig von der Kampagne", async (environment) => {
    queries.getPingenEnvironment.mockResolvedValue(environment)
    const html = renderToStaticMarkup(await Shell({ user: "erika", active: "campaigns", children: null }))
    expect(queries.getPingenEnvironment).toHaveBeenCalledOnce()
    expect(html).toContain(environment === "staging" ? "Pingen Staging" : "Pingen Produktion")
  })
})
