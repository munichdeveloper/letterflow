import type { Sql } from "postgres"
import { readFileSync } from "node:fs"
import { afterAll, describe, expect, it } from "vitest"
import { startTestDatabase, type TestDatabase } from "./helpers/postgres"

/**
 * Migrationen 20261130150000 und 20261203000000 (acq.set_campaign_environment) gegen das Testgerüst des Kerns.
 * Nur erfundene Daten. Ohne Postgres wird übersprungen.
 */

const started = await startTestDatabase()
const pg = "skip" in started ? undefined : started
if ("skip" in started) console.warn(`Datenbank-Tests übersprungen: ${started.skip}`)

let n = 0
function campaign(sql: Sql, key: string, environment: "test" | "production" = "test") {
  return sql`insert into acq.campaigns (key, title, offer, segment, environment)
             values (${key}, 'Beispiel GmbH', 'dsb', 'Musterweg 1', ${environment}) on conflict (key) do nothing`
}

function letter(sql: Sql, campaign: string) {
  n += 1
  return sql`insert into acq.letters (campaign, landing_slug, company, environment, idempotency_key, pdf_sha256)
             values (${campaign}, ${`muster-${n}`}, 'Beispiel GmbH', 'sandbox', ${`umgebung-${n}`}, ${"c".repeat(64)})`
}

async function environment(sql: Sql, key: string) {
  const [row] = await sql<{ environment: string }[]>`select environment from acq.campaigns where key = ${key}`
  return row.environment
}

describe.skipIf(!pg)("Kampagnen-Umgebung umstellen", () => {
  const db = pg as TestDatabase

  afterAll(async () => {
    await db.stop()
  })

  it("App-Rolle darf environment nicht direkt ändern", async () => {
    await campaign(db.admin, "beispiel-direkt")
    await expect(db.app`update acq.campaigns set environment = 'production' where key = 'beispiel-direkt'`).rejects.toThrow()
  })

  it("ein Mensch stellt Test auf Echt um, ein Agent nicht", async () => {
    await campaign(db.admin, "beispiel-um")
    await expect(db.app`select acq.set_campaign_environment('beispiel-um', 'production', 'agent:claude')`).rejects.toMatchObject({ code: "42501" })
    expect(await environment(db.admin, "beispiel-um")).toBe("test")
    await db.app`select acq.set_campaign_environment('beispiel-um', 'production', 'human:erika')`
    expect(await environment(db.admin, "beispiel-um")).toBe("production")
  })

  it("Rückweg Echt auf Test nur ohne Briefe in der Outbox", async () => {
    await campaign(db.admin, "beispiel-zurueck", "production")
    await db.app`select acq.set_campaign_environment('beispiel-zurueck', 'test', 'human:erika')`
    expect(await environment(db.admin, "beispiel-zurueck")).toBe("test")

    await campaign(db.admin, "beispiel-mit-brief", "production")
    await letter(db.app, "beispiel-mit-brief")
    await expect(db.app`select acq.set_campaign_environment('beispiel-mit-brief', 'test', 'human:erika')`).rejects.toMatchObject({ code: "55000" })
    expect(await environment(db.admin, "beispiel-mit-brief")).toBe("production")
  })

  it("Test auf Echt gesperrt, solange Briefe mit Test-Schlüssel erzeugt oder freigegeben sind", async () => {
    for (const [key, state] of [["beispiel-brief-fertig", "letter_ready"], ["beispiel-brief-frei", "letter_approved"]] as const) {
      await campaign(db.admin, key)
      await db.admin`insert into acq.leads (campaign_id, domain, company, state)
                     select id, ${`${key}.example`}, 'Beispiel GmbH', ${state} from acq.campaigns where key = ${key}`
      await expect(db.app`select acq.set_campaign_environment(${key}, 'production', 'human:erika')`).rejects.toMatchObject({ code: "55006" })
      expect(await environment(db.admin, key)).toBe("test")
    }

    await campaign(db.admin, "beispiel-seite-frei")
    await db.admin`insert into acq.leads (campaign_id, domain, company, state)
                   select id, 'seite.example', 'Muster AG', 'page_approved' from acq.campaigns where key = 'beispiel-seite-frei'`
    await db.app`select acq.set_campaign_environment('beispiel-seite-frei', 'production', 'human:erika')`
    expect(await environment(db.admin, "beispiel-seite-frei")).toBe("production")
  })

  it("lehnt unbekannte Werte und Kampagnen ab", async () => {
    await campaign(db.admin, "beispiel-wert")
    await expect(db.app`select acq.set_campaign_environment('beispiel-wert', 'staging', 'human:erika')`).rejects.toMatchObject({ code: "22023" })
    await expect(db.app`select acq.set_campaign_environment('gibt-es-nicht', 'production', 'human:erika')`).rejects.toMatchObject({ code: "P0002" })
  })

  it("Migration läuft ein zweites Mal ohne Fehler, Funktion nur für die App-Rolle", async () => {
    await db.admin.unsafe(readFileSync("supabase/migrations/20261130150000_acq_set_campaign_environment.sql", "utf8"))
    await db.admin.unsafe(readFileSync("supabase/migrations/20261203000000_acq_set_campaign_environment_built_letters.sql", "utf8"))
    const rights = await db.admin<{ role: string; allowed: boolean }[]>`
      select r as role, has_function_privilege(r, 'acq.set_campaign_environment(text, text, text)', 'execute') as allowed
      from unnest(array['anon', 'authenticated', 'bos_automation']) r`
    expect(Object.fromEntries(rights.map((r) => [r.role, r.allowed]))).toEqual({ anon: false, authenticated: false, bos_automation: true })
  })
})
