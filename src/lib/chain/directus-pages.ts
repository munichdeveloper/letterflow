import { randomBytes } from "node:crypto"
import type { Seed, SeedPage } from "@/lib/acq/pipeline"

/**
 * Seiten und Schlüssel in Directus anlegen (nur serverseitig verwenden, braucht das Setup-Token).
 * Collections, Felder und Rechte legt die Website an; hier entstehen nur Seiten und Schlüssel.
 */

export const LANDING_PATH = "/fuer"
export const LANDING_KEY_PARAM = "k"
export type LandingKeyPurpose = "brief" | "test"

/** Nur der Slug in Directus erhält die Endung; Lead und Vorschlag behalten ihren Slug. */
export function directusSlug(slug: string, environment: Seed["environment"]): string {
  return environment === "test" ? `${slug}-test` : slug
}

/**
 * Welche Schlüssel eine Seite bekommt und welcher davon in den Brief kommt. Das Feld `purpose` der Schlüssel
 * kennzeichnet in Directus Test und Echt: Die Website speichert es bei jedem Aufruf mit. Seiten einer
 * Testkampagne bekommen deshalb nur einen Schlüssel „test“, auch im Brief; so zählt kein Testaufruf als echter.
 */
export function seedPurposes(environment: Seed["environment"]): LandingKeyPurpose[] {
  return environment === "test" ? ["test"] : ["brief", "test"]
}

export function letterKeyPurpose(environment: Seed["environment"]): LandingKeyPurpose {
  return environment === "test" ? "test" : "brief"
}

export type DirectusDeps = {
  url: string
  collection: string
  siteUrl: string
  token: string
  fetch: (url: string, init?: RequestInit) => Promise<Response>
}

export class LandingSlugConflictError extends Error {
  constructor(slug: string, campaign: string | null | undefined) {
    super(`Slug „${slug}“ gehört schon zur Kampagne „${campaign ?? "ohne Kampagnenschlüssel"}“. Bitte mit import-proposals einen neuen Vorschlag mit einem anderen Slug einlesen.`)
    this.name = "LandingSlugConflictError"
  }
}

export function landingOffer(value: unknown): "saas" | "managed" | "dsb" {
  return value === "managed" || value === "dsb" ? value : "saas"
}

export function isValidLandingSlug(slug: string) {
  return slug.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
}

export function isValidLandingKey(key: unknown): key is string {
  return typeof key === "string" && /^[A-Za-z0-9_-]{12,64}$/.test(key)
}

export function landingPageUrl(siteUrl: string, slug: string, key: string) {
  return `${siteUrl}${LANDING_PATH}/${slug}?${LANDING_KEY_PARAM}=${encodeURIComponent(key)}`
}

function assertDeps(deps: DirectusDeps) {
  if (!deps.siteUrl?.trim()) throw new Error("Website-URL fehlt: Bitte unter „Systeme“ bei Directus eintragen.")
  if (!deps.token?.trim()) throw new Error("Umgebungsvariable DIRECTUS_SETUP_TOKEN fehlt.")
  if (!deps.url?.trim()) throw new Error("Directus-URL fehlt: Bitte unter „Systeme“ bei Directus eintragen.")
}

async function api(deps: DirectusDeps, method: string, route: string, body?: unknown): Promise<{ status: number; data: any }> {
  const base = deps.url.replace(/\/$/, "")
  const res = await deps.fetch(`${base}${route}`, {
    method,
    headers: { Authorization: `Bearer ${deps.token.trim()}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: any = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = {}
  }
  // 403/404 on a GET means "does not exist" (Directus answers 403 for unknown collections); writes must succeed
  if (!res.ok && !(method === "GET" && (res.status === 403 || res.status === 404))) {
    // Never include the request headers (token) in the message.
    throw new Error(`Directus ${method} ${route}: HTTP ${res.status} ${JSON.stringify(json.errors ?? "").slice(0, 300)}`)
  }
  return { status: res.status, data: json.data }
}

/** Das optionale Directus-Feld muss lesbar/schreibbar sein; bei Ablehnung keine Seite oder Schlüssel anlegen. */
async function environmentPageApi(deps: DirectusDeps, slug: string, method: "GET" | "POST", route: string, body?: unknown) {
  try {
    const result = await api(deps, method, route, body)
    if (result.status === 403 || result.status === 404) throw new Error(`HTTP ${result.status}`)
    return result
  } catch (error) {
    throw new Error(`Directus-Seite „${slug}“ konnte nicht ${method === "GET" ? "gelesen" : "angelegt"} werden. Bitte prüfen, ob das Feld „environment“ (test/production) in „${deps.collection}“ existiert und das App-Token Lese- und Schreibrecht darauf hat. Ursache: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** The seed also carries the letter of each page; that part never goes to Directus. */
function pageFields(entry: SeedPage): Omit<SeedPage, "letter"> {
  const { letter: _letter, ...fields } = entry
  return fields
}

/**
 * Seite anlegen oder Texte aktualisieren, fehlende Schlüssel anlegen: bei Produktionskampagnen „brief“ und „test“,
 * bei Testkampagnen nur „test“. Neue Seiten sind veröffentlicht, damit auch ein Testbrief auf eine erreichbare Seite führt.
 */
export async function setupPages(seed: Seed, deps: DirectusDeps): Promise<void> {
  assertDeps(deps)
  const pages = deps.collection
  const keys = `${deps.collection}_keys`
  for (const raw of seed.pages) {
    const entry = { ...pageFields(raw), slug: directusSlug(raw.slug, seed.environment) }
    if (!isValidLandingSlug(entry.slug)) throw new Error(`Ungültiger Slug: ${entry.slug} (Directus: höchstens 60 Zeichen, nur Kleinbuchstaben, Ziffern und einzelne Bindestriche)`)
    const { data: found } = await environmentPageApi(deps, entry.slug, "GET", `/items/${pages}?filter[slug][_eq]=${encodeURIComponent(entry.slug)}&fields=id,campaign,environment&limit=1`)
    const existingPage = found?.[0]
    if (existingPage && existingPage.campaign !== seed.campaign) {
      throw new LandingSlugConflictError(entry.slug, existingPage.campaign)
    }
    const existingEnvironment = existingPage?.environment ?? "production"
    if (existingPage && existingEnvironment !== seed.environment) {
      throw new Error(`Slug „${entry.slug}“ gehört zur Umgebung „${existingEnvironment}“, die Kampagne zur Umgebung „${seed.environment}“. Die Seite und ihre Schlüssel bleiben unverändert.`)
    }
    let pageId: string | number | undefined = found?.[0]?.id
    if (pageId === undefined) {
      const { data } = await environmentPageApi(deps, entry.slug, "POST", `/items/${pages}`, { ...entry, offer: landingOffer(entry.offer), campaign: seed.campaign, environment: seed.environment, status: "published" })
      pageId = data.id as string | number
    } else {
      // Own campaign and environment only: status, campaign, environment and keys stay as they are.
      const { slug: _slug, ...texts } = entry
      await api(deps, "PATCH", `/items/${pages}/${pageId}`, { ...texts, offer: landingOffer(entry.offer) })
    }
    const { data: existing } = await api(deps, "GET", `/items/${keys}?filter[landingpage][_eq]=${pageId}&fields=access_key,purpose&limit=50`)
    for (const purpose of seedPurposes(seed.environment)) {
      let key = existing?.find((row: any) => row.purpose === purpose)?.access_key
      if (!key) {
        // 16 random bytes, URL-safe: short enough for a small QR code, far too long to guess.
        key = randomBytes(16).toString("base64url")
        await api(deps, "POST", `/items/${keys}`, { landingpage: pageId, access_key: key, purpose, active: true })
      }
      if (!isValidLandingKey(key)) throw new Error(`${entry.slug}: Schlüssel „${purpose}“ in Directus ist kürzer als 12 Zeichen`)
    }
  }
}

/** Directus-Slug → URL mit aktivem Schlüssel des Zwecks (Slugs vorher mit directusSlug ableiten); optional auf die Kampagne und Firma der geprüften Seite begrenzt. */
export async function briefUrls(
  slugs: string[],
  deps: DirectusDeps,
  purpose: LandingKeyPurpose = "brief",
  page?: { campaign: string; company: string },
): Promise<Map<string, string>> {
  assertDeps(deps)
  const wanted = new Set(slugs)
  const urls = new Map<string, string>()
  if (!wanted.size) return urls
  const params = new URLSearchParams({ "filter[purpose][_eq]": purpose, "filter[active][_eq]": "true", fields: "access_key,landingpage.slug", limit: "-1" })
  if (page) {
    params.set("filter[landingpage][campaign][_eq]", page.campaign)
    params.set("filter[landingpage][company][_eq]", page.company)
    params.set("fields", "access_key,landingpage.slug,landingpage.campaign,landingpage.company")
  }
  const { data } = await api(deps, "GET", `/items/${deps.collection}_keys?${params.toString()}`)
  for (const row of data ?? []) {
    const slug = row.landingpage?.slug
    if (page && (row.landingpage?.campaign !== page.campaign || row.landingpage?.company !== page.company)) continue
    if (wanted.has(slug) && isValidLandingSlug(slug) && isValidLandingKey(row.access_key) && !urls.has(slug)) {
      urls.set(slug, landingPageUrl(deps.siteUrl, slug, row.access_key))
    }
  }
  return urls
}
