import { configEnv } from "@/lib/config-env"
import "server-only"
import type { Sql } from "postgres"
import { sqlOutboxStore, submitCampaignLetters, type OutboxStore, type SubmitResult } from "@/lib/chain/letter-outbox"
import { createPingenClient, pingenConfig, type PingenClient, type PingenConfig } from "@/lib/chain/pingen"
import type { IntegrationConfig } from "@/lib/integrations"
import { claimCampaignRun, loadIntegrations, releaseCampaignRun } from "@/lib/server/chain"

type Env = Record<string, string | undefined>

export type SubmitModules = {
  loadIntegrations(sql: Sql): Promise<IntegrationConfig>
  outbox(sql: Sql): OutboxStore
  pingen(config: PingenConfig): PingenClient
  claim(sql: Sql, campaign: string): Promise<string | undefined>
  release(sql: Sql, campaign: string, runId: string): Promise<void>
  log(line: string): void
}

const defaults: SubmitModules = {
  loadIntegrations,
  outbox: sqlOutboxStore,
  pingen: (config) => createPingenClient(config),
  claim: (sql, campaign) => claimCampaignRun(sql, campaign),
  release: (sql, campaign, runId) => releaseCampaignRun(sql, campaign, runId),
  log: (line) => console.log(line),
}

/**
 * Testbriefe einer Kampagne bei Pingen Staging abschicken. Nur für einen angemeldeten Menschen (die Server-Action prüft
 * die Sitzung und übergibt `human:<name>`); die Kette, das MCP-Endpoint und die Befehlszeile rufen das nie auf.
 * pingenConfig lehnt alles außer „staging“ ab, submitCampaignLetters fasst nur Outbox-Briefe der Umgebung „sandbox“ an.
 * Während des Abschickens ist die Kampagne gesperrt (dieselbe Zeile in acq.chain_runs wie ein Lauf der Kette):
 * Ein zweiter Klick, ein zweiter Mensch oder ein laufender Abgleich der Kette bekommen eine Meldung statt eines zweiten Versands.
 */
export async function submitTestLetters(sql: Sql, campaign: string, actor: string, env: Env = configEnv(), modules: Partial<SubmitModules> = {}) {
  if (!/^human:.+/.test(actor)) throw new Error("Abschicken darf nur ein angemeldeter Mensch.")
  const m: SubmitModules = { ...defaults, ...modules }
  const integrations = await m.loadIntegrations(sql)
  const config = pingenConfig(integrations.pingen, env)
  const runId = await m.claim(sql, campaign)
  if (!runId) throw new Error("Für diese Kampagne läuft gerade ein Abschicken oder ein Lauf der Kette. Bitte kurz warten und die Seite neu laden.")
  let results: SubmitResult[]
  try {
    let client: PingenClient | undefined
    results = await submitCampaignLetters({ store: m.outbox(sql), pingen: () => (client ??= m.pingen(config)), campaign })
  } finally {
    await m.release(sql, campaign, runId)
  }
  for (const r of results) {
    m.log(`[letterflow] Testbrief ${campaign}/${r.slug}: ${r.action === "submitted" ? "an Pingen Staging abgeschickt" : `Fehler: ${r.error}`} (${actor})`)
  }
  return results
}
