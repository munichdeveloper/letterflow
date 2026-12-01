/**
 * Spielt fehlende Migrationen aus supabase/migrations/ ein, siehe src/lib/migrations/runner.ts.
 * Beim Deploy als Compose-Dienst `migrate` vor der App: node --experimental-strip-types scripts/migrate.ts
 * Zugang: ACQ_MIGRATION_DATABASE_URL (Rolle mit DDL-Rechten auf acq, Supabase Session Pooler, Port 5432). Kommt beim
 * Deploy aus dem GitHub-Secret gleichen Namens (deploy.secrets in .github/software-factory.yml), nie von Hand auf den Host.
 * Optional ACQ_DATABASE_CA_CERT wie bei der App. Ohne Zugang oder bei einem Fehler endet der Lauf mit Code 1.
 * Nur relative Importe mit .ts-Endung und Node-Bordmittel: Das Laufzeit-Image hat weder tsx noch den Next-Build dafür.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import postgres from "postgres"
import { databaseTlsOptions } from "../src/lib/server/database-tls.ts"
import { runMigrations } from "../src/lib/migrations/runner.ts"
import { configValue } from "../src/lib/config-env.ts"

const url = configValue("ACQ_MIGRATION_DATABASE_URL") // ohne Kennzeichen test:/prod:, siehe src/lib/config-env.ts
if (!url) {
  console.error("ACQ_MIGRATION_DATABASE_URL fehlt: Migrationen können nicht eingespielt werden, die App startet nicht.")
  process.exit(1)
}

const dir = fileURLToPath(new URL("../supabase/migrations", import.meta.url))
const files = readdirSync(dir)
  .filter((name) => name.endsWith(".sql"))
  .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }))

const sql = postgres(url, {
  ssl: databaseTlsOptions(process.env.ACQ_DATABASE_CA_CERT),
  max: 1,
  prepare: false,
  connect_timeout: 15,
  onnotice: () => {},
  connection: { application_name: "letterflow-migrate" },
})

let code = 0
try {
  const result = await runMigrations(sql, files, (line) => console.log(line))
  console.log(
    `Migrationen: ${result.applied.length} eingespielt, ${result.baseline.length} als vorhanden vermerkt, ${result.unchanged} unverändert` +
      (result.changed.length ? `, ${result.changed.length} nachträglich geändert (Warnung)` : ""),
  )
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  code = 1
} finally {
  await sql.end({ timeout: 5 })
}
process.exit(code)
