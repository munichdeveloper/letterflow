import "server-only"
import { assessConfig, type ConfigAssessment, type ConfigSource } from "@/lib/config-env"
import { getPingenEnvironment } from "@/lib/server/queries"

/**
 * Umgebung dieser Instanz: Kennzeichen der Zugänge (src/lib/config-env.ts) plus die Pingen-Einstellung aus
 * acq.integrations. Ist die Datenbank nicht erreichbar, zählt nur die Konfiguration.
 */
export async function instanceAssessment(): Promise<ConfigAssessment> {
  const extra: ConfigSource[] = []
  if (process.env.ACQ_DATABASE_URL?.trim() && (await getPingenEnvironment()) === "production") {
    extra.push({ name: "Pingen-Einstellung (Systeme)", tag: "prod" })
  }
  return assessConfig(process.env, extra)
}
