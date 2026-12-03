import { configEnv } from "@/lib/config-env"
import "server-only"
import type { Sql } from "postgres"
import { sqlOutboxStore, submitCampaignLetters, type OutboxStore, type SubmitResult } from "@/lib/chain/letter-outbox"
import { createPingenClient, pingenConfig, type PingenClient, type PingenConfig } from "@/lib/chain/pingen"
import type { IntegrationConfig } from "@/lib/integrations"
import { loadIntegrations } from "@/lib/server/chain"

type Env = Record<string, string | undefined>

export type SubmitModules = {
  loadIntegrations(sql: Sql): Promise<IntegrationConfig>
  outbox(sql: Sql): OutboxStore
  pingen(config: PingenConfig): PingenClient
  log(line: string): void
}

const defaults: SubmitModules = {
  loadIntegrations,
  outbox: sqlOutboxStore,
  pingen: (config) => createPingenClient(config),
  log: (line) => console.log(line),
}

/**
 * Testbriefe einer Kampagne bei Pingen Staging abschicken. Nur für einen angemeldeten Menschen (die Server-Action prüft
 * die Sitzung und übergibt `human:<name>`); die Kette, das MCP-Endpoint und die Befehlszeile rufen das nie auf.
 * pingenConfig lehnt alles außer „staging“ ab, submitCampaignLetters fasst nur Outbox-Briefe der Umgebung „sandbox“ an.
 */
export async function submitTestLetters(sql: Sql, campaign: string, actor: string, env: Env = configEnv(), modules: Partial<SubmitModules> = {}) {
  if (!/^human:.+/.test(actor)) throw new Error("Abschicken darf nur ein angemeldeter Mensch.")
  const m: SubmitModules = { ...defaults, ...modules }
  const integrations = await m.loadIntegrations(sql)
  const config = pingenConfig(integrations.pingen, env)
  let client: PingenClient | undefined
  const results: SubmitResult[] = await submitCampaignLetters({ store: m.outbox(sql), pingen: () => (client ??= m.pingen(config)), campaign })
  for (const r of results) {
    m.log(`[letterflow] Testbrief ${campaign}/${r.slug}: ${r.action === "submitted" ? "an Pingen Staging abgeschickt" : `Fehler: ${r.error}`} (${actor})`)
  }
  return results
}
