import "server-only"
import { CampaignEnvironmentSchema, WAITING_FOR_HUMAN, type CampaignEnvironment, type CampaignInput } from "@/lib/campaigns"
import type { InterestBalancingStatus } from "@/lib/interest-balancing"
import { assertPingenAllowed, INTEGRATION_KEYS, parseIntegrationConfig, type IntegrationKey, type TestResult } from "@/lib/integrations"
import type { InboxLead } from "@/lib/inbox"
import { db } from "@/lib/server/db"

export type CampaignSummary = {
  key: string
  title: string
  offer: string
  segment: string
  status: string
  environment: CampaignEnvironment
  letter: Record<string, unknown>
  counts: Record<string, number>
  /** Neueste Version der Interessenabwägung (Regel 7) oder null. */
  interest_balancing: InterestBalancingStatus | null
}

// Neueste Version der Interessenabwägung je Kampagne, ohne Inhalt.
const LATEST_BALANCING = `(select to_jsonb(b) from (
    select ib.id, ib.version, ib.file_name, ib.content_type, ib.sha256, ib.uploaded_by, ib.uploaded_at, ib.approved_by, ib.approved_at
    from acq.interest_balancings ib where ib.campaign_id = c.id order by ib.version desc limit 1) b) as interest_balancing`

export async function listCampaigns() {
  const sql = db()
  return sql<CampaignSummary[]>`
    select c.key, c.title, c.offer, c.segment, c.status, c.environment, c.letter, ${sql.unsafe(LATEST_BALANCING)},
           coalesce((select jsonb_object_agg(state, n) from (
              select l.state, count(*)::int as n from acq.leads l where l.campaign_id = c.id group by l.state) s), '{}'::jsonb) as counts
    from acq.campaigns c
    order by c.status = 'active' desc, c.created_at desc`
}

export async function getCampaign(key: string) {
  const sql = db()
  const [row] = await sql<(CampaignSummary & { has_letters: boolean })[]>`
    select c.key, c.title, c.offer, c.segment, c.status, c.environment, c.letter, '{}'::jsonb as counts, ${sql.unsafe(LATEST_BALANCING)},
           exists(select 1 from acq.letters l where l.campaign = c.key) as has_letters
    from acq.campaigns c where c.key = ${key}`
  return row
}

export type LeadOverviewRow = {
  id: string
  company: string
  domain: string
  slug: string | null
  state: string
  state_reason: string | null
  updated_at: Date
  latest_revision: number | null
  approved_revision: number | null
  evidence_count: number
  letter_status: string | null
}

export async function campaignLeads(key: string) {
  return db()<LeadOverviewRow[]>`
    select id, company, domain, slug, state, state_reason, updated_at, latest_revision, approved_revision,
           evidence_count::int as evidence_count, letter_status
    from acq.lead_overview where campaign = ${key} order by updated_at desc`
}

export type DraftLetterRow = { id: string; landing_slug: string; company: string; status: string; provider_status: string | null; last_error: string | null }

/** Outbox-Briefe der Kampagne, die bei Pingen Staging als Entwurf liegen und abgeschickt werden können. */
export async function draftTestLetters(key: string) {
  return db()<DraftLetterRow[]>`
    select id, landing_slug, company, status, provider_status, last_error
    from acq.letters
    where campaign = ${key} and environment = 'sandbox' and status = 'created' and provider_letter_id is not null
    order by landing_slug`
}

export async function createCampaign(input: Omit<CampaignInput, "environment"> & { environment?: CampaignEnvironment }) {
  const environment = CampaignEnvironmentSchema.parse(input.environment)
  const sql = db()
  const [row] = await sql<{ key: string }[]>`
    insert into acq.campaigns (key, title, offer, segment, letter, status, environment)
    values (${input.key}, ${input.title}, ${input.offer}, ${input.segment}, ${sql.json(input.letter)}, ${input.status}, ${environment})
    on conflict (key) do nothing
    returning key`
  if (!row) throw new Error(`Eine Kampagne mit dem Schlüssel „${input.key}“ gibt es schon.`)
  return row.key
}

/** Eigene Umstellung durch einen Menschen; die Datenbank sperrt den Rückweg bei vorhandenen Outbox-Briefen. */
export async function setCampaignEnvironment(key: string, environment: CampaignEnvironment, actor: string) {
  const [row] = await db()<{ environment: CampaignEnvironment }[]>`
    select acq.set_campaign_environment(${key}, ${environment}, ${actor}) as environment`
  return row.environment
}

export async function updateCampaign(key: string, input: CampaignInput) {
  const sql = db()
  const [row] = await sql<{ key: string }[]>`
    update acq.campaigns set title = ${input.title}, offer = ${input.offer}, segment = ${input.segment},
      letter = ${sql.json(input.letter)}, status = ${input.status}
    where key = ${key} returning key`
  if (!row) throw new Error(`Kampagne „${key}“ gibt es nicht.`)
  return row.key
}

export type IntegrationRow = {
  key: IntegrationKey
  config: Record<string, unknown>
  avv_signed_at: string | null
  last_test_ok: boolean | null
  last_test_message: string | null
  last_test_at: Date | null
  updated_by: string
  updated_at: Date
}

export async function listIntegrations() {
  const rows = await db()<IntegrationRow[]>`
    select key, config, avv_signed_at::text, last_test_ok, last_test_message, last_test_at, updated_by, updated_at
    from acq.integrations`
  const byKey = new Map(rows.map((r) => [r.key, r]))
  return INTEGRATION_KEYS.map((key) => byKey.get(key) ?? null).map((row, i) => ({ key: INTEGRATION_KEYS[i], row }))
}

export async function getIntegration(key: IntegrationKey) {
  const [row] = await db()<IntegrationRow[]>`
    select key, config, avv_signed_at::text, last_test_ok, last_test_message, last_test_at, updated_by, updated_at
    from acq.integrations where key = ${key}`
  return row
}

export async function saveIntegration(key: IntegrationKey, rawConfig: unknown, avvSignedAt: string | null, actor: string) {
  const config = parseIntegrationConfig(key, rawConfig)
  if (key === "pingen") assertPingenAllowed(config as { environment: "staging" | "production" }, avvSignedAt)
  const sql = db()
  await sql`
    insert into acq.integrations (key, config, avv_signed_at, updated_by, updated_at)
    values (${key}, ${sql.json(config as Record<string, unknown>)}, ${avvSignedAt}, ${actor}, now())
    on conflict (key) do update set config = excluded.config, avv_signed_at = excluded.avv_signed_at,
      updated_by = excluded.updated_by, updated_at = now(), last_test_ok = null, last_test_message = null, last_test_at = null`
}

/**
 * Pingen-Umgebung für die Kopfleiste; ohne gespeicherte Konfiguration (oder bei unbekanntem Wert) gilt staging.
 * Fehler (Datenbank nicht erreichbar, Tabelle acq.integrations fehlt) dürfen keine Seite abbrechen,
 * vor allem nicht die Diagnoseseite „Systeme“; dann gilt ebenfalls staging.
 */
export async function getPingenEnvironment(): Promise<"staging" | "production"> {
  try {
    const [row] = await db()<{ config: Record<string, unknown> | null }[]>`select config from acq.integrations where key = 'pingen'`
    return row?.config?.environment === "production" ? "production" : "staging"
  } catch {
    return "staging"
  }
}

/** Leads, die auf eine Entscheidung warten (checked, page_ready, letter_ready), über alle aktiven Kampagnen. */
export async function countWaitingLeads(): Promise<number> {
  const [row] = await db()<{ n: number }[]>`select count(*)::int as n from acq.leads l join acq.campaigns c on c.id = l.campaign_id
    where c.status = 'active' and l.state = any(${WAITING_FOR_HUMAN})`
  return row?.n ?? 0
}

export async function listInboxLeads(): Promise<InboxLead[]> {
  return db()<InboxLead[]>`
    select c.key as campaign_key, c.title as campaign_title, l.company, l.domain, l.city, l.state, l.updated_at,
           (select count(*)::int from acq.evidence e where e.lead_id = l.id) as evidence_count,
           p.revision as latest_revision, p.content->'letter'->>'subject' as letter_subject
    from acq.leads l
    join acq.campaigns c on c.id = l.campaign_id
    left join lateral (select revision, content from acq.proposals where lead_id = l.id order by revision desc limit 1) p on true
    where c.status = 'active' and l.state = any(${WAITING_FOR_HUMAN})
    order by l.updated_at desc`
}

export async function recordIntegrationTest(key: IntegrationKey, result: TestResult) {
  await db()`update acq.integrations set last_test_ok = ${result.ok}, last_test_message = ${result.message.slice(0, 500)}, last_test_at = now()
             where key = ${key}`
}

export async function testDatabase(): Promise<TestResult> {
  try {
    const [row] = await db()<{ campaigns: number; leads: number }[]>`
      select (select count(*)::int from acq.campaigns) as campaigns, (select count(*)::int from acq.leads) as leads`
    return { ok: true, message: `Verbunden: ${row.campaigns} Kampagnen, ${row.leads} Leads.` }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

export type LeadDetail = {
  id: string
  campaign: string
  company: string
  legal_form: string
  domain: string
  street: string
  postal_code: string
  city: string
  niche: string | null
  fit_reason: string | null
  slug: string | null
  state: string
  state_reason: string | null
  resume_state: string | null
  approved_revision: number | null
  letter_pdf_sha256: string | null
  approved_pdf_sha256: string | null
  updated_at: Date
}
export type EvidenceRow = { ref: string; kind: string; claim: string; source_url: string; quote: string | null; retrieved_at: Date }
export type EventRow = { id: number; from_state: string | null; to_state: string; actor: string; detail: Record<string, unknown>; created_at: Date }
export type ProposalDetail = { revision: number; content: any; created_by: string; created_at: Date }

export async function leadDetail(campaignKey: string, domain: string) {
  const sql = db()
  const [lead] = await sql<LeadDetail[]>`
    select l.id, c.key as campaign, l.company, l.legal_form, l.domain, l.street, l.postal_code, l.city, l.niche, l.fit_reason,
           l.slug, l.state, l.state_reason, l.resume_state, l.approved_revision, l.letter_pdf_sha256, l.approved_pdf_sha256, l.updated_at
    from acq.leads l join acq.campaigns c on c.id = l.campaign_id
    where c.key = ${campaignKey} and l.domain = ${domain}`
  if (!lead) return undefined
  const [evidence, events, proposals] = await Promise.all([
    sql<EvidenceRow[]>`select ref, kind, claim, source_url, quote, retrieved_at from acq.evidence where lead_id = ${lead.id} order by ref`,
    sql<EventRow[]>`select id, from_state, to_state, actor, detail, created_at from acq.events where lead_id = ${lead.id} order by id desc`,
    sql<ProposalDetail[]>`select revision, content, created_by, created_at from acq.proposals where lead_id = ${lead.id} order by revision desc limit 1`,
  ])
  return { lead, evidence, events, proposal: proposals[0] }
}

/** id und aktueller PDF-Hash eines Leads, für die PDF-Ansicht. */
export async function leadLetterPdfRef(campaignKey: string, domain: string) {
  const [row] = await db()<{ id: string; letter_pdf_sha256: string | null }[]>`
    select l.id, l.letter_pdf_sha256
    from acq.leads l join acq.campaigns c on c.id = l.campaign_id
    where c.key = ${campaignKey} and l.domain = ${domain}`
  return row
}
