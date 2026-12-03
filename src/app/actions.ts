"use server"

import { configEnv } from "@/lib/config-env"
import { instanceAssessment } from "@/lib/server/instance"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { ZodError } from "zod"
import { checkLogin, createSessionToken, SESSION_COOKIE } from "@/lib/auth"
import type { LeadState } from "@/lib/acq/contracts"
import { approve } from "@/lib/acq/pipeline"
import { sqlAcqStore } from "@/lib/acq/store"
import { actorFor, canReject, canResume, STAGE_FOR_STATE } from "@/lib/approvals"
import { CAMPAIGN_ENVIRONMENT_LABELS, CampaignEnvironmentSchema, CampaignInputSchema, campaignFromForm } from "@/lib/campaigns"
import { INTEGRATION_KEYS, parseIntegrationConfig, testIntegration, type IntegrationKey } from "@/lib/integrations"
import { interestBalancingFromForm } from "@/lib/interest-balancing"
import { runChain } from "@/lib/server/chain"
import { submitTestLetters } from "@/lib/server/submit-letters"
import { db } from "@/lib/server/db"
import { approveInterestBalancing, saveInterestBalancing } from "@/lib/server/interest-balancings"
import { createCampaign, getIntegration, leadDetail, recordIntegrationTest, saveIntegration, setCampaignEnvironment, updateCampaign } from "@/lib/server/queries"
import { requireUser } from "@/lib/server/session"

export type FormState = { error?: string; ok?: string }

function message(error: unknown) {
  if (error instanceof ZodError) return error.issues.map((i) => `${i.path.join(".") || "Eingabe"}: ${i.message}`).join(" · ")
  const text = error instanceof Error ? error.message : String(error)
  // Meldungen von acq.transition und acq.approve_interest_balancing verständlich machen
  if (/needs a human/.test(text)) return "Diese Freigabe braucht einen Menschen."
  if (/interest balancing hash mismatch/.test(text)) return "Die Interessenabwägung hat sich geändert. Bitte die Seite neu laden."
  if (/not the latest interest balancing/.test(text)) return "Es gibt eine neuere Version der Interessenabwägung. Bitte die Seite neu laden."
  if (/interest balancing/.test(text)) return "Die neueste Interessenabwägung dieser Kampagne ist nicht freigegeben. Erst hochladen und freigeben (Kampagne bearbeiten), dann den Brief freigeben."
  if (/not allowed/.test(text)) return `Dieser Schritt ist im aktuellen Zustand nicht erlaubt (${text}).`
  return text
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  // Gemischte oder ungekennzeichnete Zugänge: kein Login, auch nicht an der gesperrten Login-Seite vorbei.
  const instance = await instanceAssessment()
  if (instance.status === "error") return { error: "Login gesperrt: Konfiguration widersprüchlich. " + instance.problems.join(" ") }
  const name = checkLogin(String(form.get("name") ?? ""), String(form.get("password") ?? ""))
  if (!name) return { error: "Name oder Passwort stimmt nicht." }
  ;(await cookies()).set(SESSION_COOKIE, createSessionToken(name), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 3600,
  })
  redirect("/")
}

export async function logout() {
  ;(await cookies()).delete(SESSION_COOKIE)
  redirect("/login")
}

export async function saveCampaign(_: FormState, form: FormData): Promise<FormState> {
  await requireUser()
  const existing = String(form.get("existingKey") ?? "")
  let key: string
  try {
    if (existing) form.set("key", existing) // Schlüssel ist beim Bearbeiten fest
    const input = campaignFromForm(form)
    key = existing ? await updateCampaign(existing, input) : await createCampaign(input)
  } catch (error) {
    return { error: message(error) }
  }
  revalidatePath("/campaigns")
  redirect(`/campaigns/${key}`)
}

function revalidateCampaign(campaign: string) {
  revalidatePath("/")
  revalidatePath("/campaigns")
  revalidatePath(`/campaigns/${campaign}`)
  revalidatePath(`/campaigns/${campaign}/edit`)
}

/** Bewusst bestätigte Umstellung, getrennt vom Speichern der Kampagnendaten. */
export async function changeCampaignEnvironment(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser()
  try {
    const campaign = CampaignInputSchema.shape.key.parse(String(form.get("campaign") ?? "").trim())
    const environment = CampaignEnvironmentSchema.removeDefault().parse(form.get("environment"))
    if (form.get("confirmEnvironment") !== environment) throw new Error("Bitte die Umstellung der Kampagnenumgebung ausdrücklich bestätigen.")
    const saved = await setCampaignEnvironment(campaign, environment, actorFor(user.name))
    revalidateCampaign(campaign)
    return { ok: `Kampagne auf „${CAMPAIGN_ENVIRONMENT_LABELS[saved]}“ umgestellt.` }
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) {
      if (error.code === "55000") return { error: "Diese Kampagne hat bereits Briefe in der Outbox und kann nicht auf Test zurückgestellt werden." }
      if (error.code === "55006") return { error: "Für diese Kampagne liegen schon Briefe mit dem Test-Schlüssel zur Freigabe bereit (Brief erzeugt oder freigegeben). Erst diese Leads abschließen oder zurückweisen, dann auf Echt umstellen." }
      if (error.code === "P0002") return { error: "Diese Kampagne gibt es nicht mehr. Bitte die Seite neu laden." }
    }
    return { error: message(error) }
  }
}

/** Interessenabwägung (.md oder .pdf, höchstens 2 MB) als neue Version speichern. Bis zur Freigabe keine Brieffreigabe. */
export async function uploadInterestBalancing(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser()
  const campaign = String(form.get("campaign") ?? "").trim()
  try {
    if (!campaign) throw new Error("Kampagne fehlt.")
    const file = await interestBalancingFromForm(form)
    const saved = await saveInterestBalancing(campaign, file, actorFor(user.name))
    revalidateCampaign(campaign)
    return { ok: `Version ${saved.version} gespeichert. Bitte prüfen und freigeben; bis dahin ist keine Brieffreigabe möglich.` }
  } catch (error) {
    return { error: message(error) }
  }
}

/** Digitale Freigabe der neuesten Version durch den angemeldeten Menschen, gebunden an den angezeigten SHA-256. */
export async function approveInterestBalancingVersion(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser()
  const text = (name: string) => String(form.get(name) ?? "").trim()
  const campaign = text("campaign")
  try {
    const row = await approveInterestBalancing(campaign, text("id"), text("sha256"), actorFor(user.name))
    revalidateCampaign(campaign)
    return { ok: `Interessenabwägung v${row.version} freigegeben.` }
  } catch (error) {
    return { error: message(error) }
  }
}

function integrationKey(form: FormData): IntegrationKey {
  const key = String(form.get("integration") ?? "")
  if (!(INTEGRATION_KEYS as readonly string[]).includes(key)) throw new Error("Unbekanntes System")
  return key as IntegrationKey
}

function configFromForm(key: IntegrationKey, form: FormData) {
  const text = (name: string) => String(form.get(name) ?? "").trim() || undefined
  if (key === "directus") return { url: text("url"), collection: text("collection"), siteUrl: text("siteUrl") }
  if (key === "pingen") return { environment: text("environment"), organisationId: text("organisationId") }
  const max = text("privacyMax")
  return { model: text("model"), privacyMax: max === undefined ? undefined : Number(max.replace(",", ".")) }
}

export async function saveIntegrationSettings(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser()
  try {
    const key = integrationKey(form)
    await saveIntegration(key, configFromForm(key, form), String(form.get("avvSignedAt") ?? "") || null, `human:${user.name}`)
    revalidatePath("/settings")
    return { ok: "Gespeichert." }
  } catch (error) {
    return { error: message(error) }
  }
}

export async function runIntegrationTest(_: FormState, form: FormData): Promise<FormState> {
  await requireUser()
  try {
    const key = integrationKey(form)
    const row = await getIntegration(key)
    if (!row) return { error: "Erst die Einstellungen speichern." }
    const result = await testIntegration(key, parseIntegrationConfig(key, row.config), { avvSignedAt: row.avv_signed_at })
    await recordIntegrationTest(key, result)
    revalidatePath("/settings")
    return result.ok ? { ok: result.message } : { error: result.message }
  } catch (error) {
    return { error: message(error) }
  }
}

/**
 * Freigeben, Ablehnen oder nach Fehler weitermachen. Die Freigabe bindet sich an genau das, was angezeigt wurde:
 * Zustand, Seitentext-Revision bzw. PDF-Hash müssen noch stimmen, sonst wird nichts geändert.
 */
export async function decideLead(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser()
  const text = (name: string) => String(form.get(name) ?? "").trim()
  const campaign = text("campaign")
  const domain = text("domain")
  try {
    const actor = actorFor(user.name)
    const detail = await leadDetail(campaign, domain)
    if (!detail) throw new Error("Diesen Lead gibt es nicht.")
    const { lead, proposal } = detail
    if (lead.state !== text("expectedState")) throw new Error("Der Lead hat sich inzwischen geändert. Bitte die Seite neu laden.")
    const store = sqlAcqStore(db())
    const decision = text("decision")
    if (decision === "approve") {
      const stage = STAGE_FOR_STATE[lead.state]
      if (!stage) throw new Error("In diesem Zustand gibt es nichts freizugeben.")
      if (stage === "page" && String(proposal?.revision ?? "") !== text("revision")) throw new Error("Es gibt eine neuere Revision des Seitentextes. Bitte neu laden.")
      if (stage === "letter" && (lead.letter_pdf_sha256 ?? "") !== text("pdfSha256")) throw new Error("Das Brief-PDF hat sich geändert. Bitte neu laden.")
      await approve(store, campaign, domain, stage, user.name)
    } else if (decision === "reject") {
      const reason = text("reason")
      if (reason.length < 3) throw new Error("Bitte einen Grund angeben.")
      if (!canReject(lead.state)) throw new Error("In diesem Zustand kann der Lead nicht abgelehnt werden.")
      await store.transition(lead.id, "rejected", actor, reason.slice(0, 500))
    } else if (decision === "resume") {
      if (!canResume(lead.state, lead.resume_state)) throw new Error("Weitermachen geht nur nach technischem Fehler und nicht in eine Freigabe hinein.")
      const extra = lead.resume_state === "letter_ready" ? { pdf_sha256: lead.letter_pdf_sha256 } : {}
      await store.transition(lead.id, lead.resume_state as LeadState, actor, null, extra)
    } else {
      throw new Error("Unbekannte Entscheidung.")
    }
  } catch (error) {
    return { error: message(error) }
  }
  revalidatePath(`/campaigns/${campaign}`)
  revalidatePath(`/campaigns/${campaign}/leads/${domain}`)
  revalidatePath("/")
  return { ok: "Gespeichert." }
}

export type ChainState = FormState & { lines?: string[] }

/** Kette für eine Kampagne anstoßen. Läuft schon ein Lauf, startet kein zweiter (Sperre in runChain). */
export async function runCampaignChain(_: ChainState, form: FormData): Promise<ChainState> {
  await requireUser()
  const campaign = String(form.get("campaign") ?? "").trim()
  try {
    if (!campaign) throw new Error("Kampagne fehlt.")
    const { ran, lines } = await runChain(db(), campaign, configEnv())
    revalidatePath(`/campaigns/${campaign}`)
    if (!ran) return { error: lines.join(" "), lines: [] }
    return { ok: lines.length ? "Lauf beendet." : "Lauf beendet, es gab nichts zu tun.", lines }
  } catch (error) {
    return { error: message(error) }
  }
}

/**
 * Testbriefe einer Kampagne bei Pingen Staging abschicken. Nur ein angemeldeter Mensch; die Kette schickt nie selbst ab.
 * Ein Fehler bei einem Brief hält die übrigen nicht auf, die Antwort nennt das Ergebnis je Brief.
 */
export async function submitCampaignTestLetters(_: ChainState, form: FormData): Promise<ChainState> {
  const user = await requireUser()
  const campaign = String(form.get("campaign") ?? "").trim()
  try {
    if (!campaign) throw new Error("Kampagne fehlt.")
    const actor = actorFor(user.name)
    const results = await submitTestLetters(db(), campaign, actor, configEnv())
    revalidatePath(`/campaigns/${campaign}`)
    if (!results.length) return { ok: "Keine Testbriefe zum Abschicken.", lines: [] }
    const lines = results.map((r) => r.action === "submitted"
      ? `✓ ${r.company} (${r.slug}): an Pingen Staging abgeschickt${r.providerStatus ? ` (${r.providerStatus})` : ""}`
      : `✗ ${r.company} (${r.slug}): ${r.error}`)
    lines.push(`Ausgelöst von ${actor}.`)
    const failed = results.filter((r) => r.action === "failed").length
    return failed ? { error: `${failed} von ${results.length} Briefen nicht abgeschickt.`, lines } : { ok: `${results.length} Testbrief(e) abgeschickt. Der nächste Lauf der Kette gleicht den Versandstatus ab.`, lines }
  } catch (error) {
    return { error: message(error) }
  }
}
