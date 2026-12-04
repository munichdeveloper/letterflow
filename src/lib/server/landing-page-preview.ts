import "server-only"
import { briefUrls, directusSlug, isValidLandingSlug, LANDING_KEY_PARAM } from "@/lib/chain/directus-pages"
import { configValue } from "@/lib/config-env"
import { parseIntegrationConfig } from "@/lib/integrations"
import type { CampaignEnvironment } from "@/lib/campaigns"
import { getIntegration, type LeadDetail } from "@/lib/server/queries"

export type LandingPagePreview = { url: string; displayUrl: string } | { message: string }

const PAGE_STATES = new Set(["page_ready", "page_approved", "letter_ready", "letter_approved", "queued", "sent"])
const UNAVAILABLE = { message: "Seite derzeit nicht erreichbar. Bitte später erneut versuchen." }

/** Nur lesen, immer mit Testschlüssel; ein Ausfall darf die Freigabeansicht nicht aufhalten. */
export async function getLandingPagePreview(
  lead: Pick<LeadDetail, "campaign" | "company" | "slug" | "state" | "resume_state">,
  environment: CampaignEnvironment,
): Promise<LandingPagePreview> {
  const state = lead.state === "failed" ? lead.resume_state : lead.state
  if (!state || !PAGE_STATES.has(state) || !lead.slug || !isValidLandingSlug(lead.slug)) {
    return { message: "Die Seite ist noch nicht in Directus angelegt." }
  }

  // Testkampagnen legen ihre Seite unter <slug>-test an.
  const slug = directusSlug(lead.slug, environment)
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<LandingPagePreview>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(UNAVAILABLE)
    }, 2_000)
  })
  const load = async (): Promise<LandingPagePreview> => {
    const token = configValue("DIRECTUS_SETUP_TOKEN") ?? ""
    if (!token.trim()) return UNAVAILABLE
    const integration = await getIntegration("directus")
    const config = parseIntegrationConfig("directus", integration?.config ?? {})
    const urls = await briefUrls([slug], {
      url: config.url ?? "",
      collection: config.collection,
      siteUrl: config.siteUrl ?? "",
      token,
      fetch: (url, init) => fetch(url, { ...init, cache: "no-store", signal: controller.signal }),
    }, "test", { campaign: lead.campaign, company: lead.company })
    const url = urls.get(slug)
    if (!url) return { message: "Keine Seite mit aktivem Testschlüssel verfügbar." }
    const displayUrl = new URL(url)
    displayUrl.searchParams.delete(LANDING_KEY_PARAM)
    return { url, displayUrl: displayUrl.toString() }
  }

  try {
    // Umfasst auch das Lesen der Einstellungen und des Antworttexts, nicht nur die HTTP-Header.
    return await Promise.race([load(), timeout])
  } catch {
    return UNAVAILABLE
  } finally {
    clearTimeout(timer)
  }
}
