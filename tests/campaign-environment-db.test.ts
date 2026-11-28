import type { Sql } from "postgres"
import { readFileSync } from "node:fs"
import { afterAll, describe, expect, it } from "vitest"
import { startTestDatabase, type TestDatabase } from "./helpers/postgres"

/**
 * Migration 20261128200000_acq_campaign_environment.sql gegen das Testgerüst des Kerns (tests/fixtures/acq-core-stub.sql).
 * Nur erfundene Daten. Ohne Postgres wird übersprungen.
 */

const started = await startTestDatabase()
const pg = "skip" in started ? undefined : started
if ("skip" in started) console.warn(`Datenbank-Tests übersprungen: ${started.skip}`)

let n = 0
function letter(sql: Sql, campaign: string, environment: "sandbox" | "production") {
  n += 1
  return sql`insert into acq.letters (campaign, landing_slug, company, environment, idempotency_key, pdf_sha256)
             values (${campaign}, ${`beispiel-${n}`}, 'Beispiel GmbH', ${environment}, ${`key-${n}`}, ${"b".repeat(64)})
             returning id`
}

describe.skipIf(!pg)("Kampagnen-Umgebung in der Datenbank", () => {
  const db = pg as TestDatabase

  afterAll(async () => {
    await db.stop()
  })

  it("neue Kampagnen sind Testkampagnen, andere Werte lehnt die Datenbank ab", async () => {
    await db.admin`insert into acq.campaigns (key, title, offer, segment) values ('beispiel-test', 'Beispiel GmbH', 'dsb', 'Musterweg 1')`
    const [row] = await db.admin<{ environment: string }[]>`select environment from acq.campaigns where key = 'beispiel-test'`
    expect(row.environment).toBe("test")
    await expect(db.admin`insert into acq.campaigns (key, title, offer, segment, environment) values ('beispiel-x', 'Beispiel GmbH', 'dsb', 'Musterweg 1', 'staging')`).rejects.toThrow()
  })

  it("Testkampagne: sandbox ja, production nein (auch nicht per Update)", async () => {
    await expect(letter(db.app, "beispiel-test", "sandbox")).resolves.toHaveLength(1)
    await expect(letter(db.app, "beispiel-test", "production")).rejects.toMatchObject({ code: "22023" })
    const [sandbox] = await letter(db.app, "beispiel-test", "sandbox")
    await expect(db.app`update acq.letters set environment = 'production' where id = ${sandbox.id}`).rejects.toMatchObject({ code: "22023" })
    await expect(letter(db.app, "unbekannt", "production")).rejects.toMatchObject({ code: "22023" })
  })

  it("Produktionskampagne: production erlaubt", async () => {
    await db.admin`insert into acq.campaigns (key, title, offer, segment, environment) values ('beispiel-prod', 'Beispiel GmbH', 'dsb', 'Musterweg 1', 'production')`
    await expect(letter(db.app, "beispiel-prod", "production")).resolves.toHaveLength(1)
  })

  it("Migration läuft ein zweites Mal ohne Fehler, Trigger-Funktion nur für Eigentümer", async () => {
    await db.admin.unsafe(readFileSync("supabase/migrations/20261128200000_acq_campaign_environment.sql", "utf8"))
    const rights = await db.admin<{ role: string; allowed: boolean }[]>`
      select r as role, has_function_privilege(r, 'acq.letters_check_environment()', 'execute') as allowed
      from unnest(array['anon', 'authenticated', 'bos_automation']) r`
    expect(rights.every((r) => !r.allowed)).toBe(true)
  })
})
