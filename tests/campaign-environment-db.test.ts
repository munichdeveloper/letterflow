import type { Sql } from "postgres"
import { readFileSync } from "node:fs"
import { afterAll, describe, expect, it } from "vitest"
import { startTestDatabase, type TestDatabase } from "./helpers/postgres"

/**
 * Migrationen 20261128200000_acq_campaign_environment.sql und 20261203110000_acq_campaign_environment_fixed.sql gegen das Testgerüst des Kerns (tests/fixtures/acq-core-stub.sql).
 * Nur erfundene Daten. Ohne Postgres wird übersprungen.
 */

const started = await startTestDatabase()
const pg = "skip" in started ? undefined : started
if ("skip" in started) console.warn(`Datenbank-Tests übersprungen: ${started.skip}`)

let n = 0
function campaign(sql: Sql, key: string, environment?: "test" | "production") {
  return environment
    ? sql`insert into acq.campaigns (key, title, offer, segment, environment)
          values (${key}, 'Beispiel GmbH', 'dsb', 'Musterweg 1', ${environment}) on conflict (key) do nothing`
    : sql`insert into acq.campaigns (key, title, offer, segment)
          values (${key}, 'Beispiel GmbH', 'dsb', 'Musterweg 1') on conflict (key) do nothing`
}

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
    await campaign(db.admin, "beispiel-default")
    const [row] = await db.admin<{ environment: string }[]>`select environment from acq.campaigns where key = 'beispiel-default'`
    expect(row.environment).toBe("test")
    await expect(db.admin`insert into acq.campaigns (key, title, offer, segment, environment) values ('beispiel-x', 'Beispiel GmbH', 'dsb', 'Musterweg 1', 'staging')`).rejects.toThrow()
  })

  it("Testkampagne: sandbox ja, production nein (auch nicht per Update)", async () => {
    await campaign(db.admin, "beispiel-test", "test")
    await expect(letter(db.app, "beispiel-test", "sandbox")).resolves.toHaveLength(1)
    await expect(letter(db.app, "beispiel-test", "production")).rejects.toMatchObject({ code: "22023" })
    const [sandbox] = await letter(db.app, "beispiel-test", "sandbox")
    await expect(db.app`update acq.letters set environment = 'production' where id = ${sandbox.id}`).rejects.toMatchObject({ code: "22023" })
    await expect(letter(db.app, "unbekannt", "production")).rejects.toMatchObject({ code: "22023" })
  })

  it("Produktionskampagne: production erlaubt", async () => {
    await campaign(db.admin, "beispiel-prod", "production")
    await expect(letter(db.app, "beispiel-prod", "production")).resolves.toHaveLength(1)
  })

  it("Produktionsbrief lässt sich keiner Testkampagne zuordnen", async () => {
    await campaign(db.admin, "beispiel-prod-umzug", "production")
    await campaign(db.admin, "beispiel-test-umzug", "test")
    const [brief] = await letter(db.app, "beispiel-prod-umzug", "production")
    await expect(db.app`update acq.letters set campaign = 'beispiel-test-umzug' where id = ${brief.id}`).rejects.toMatchObject({ code: "22023" })
    await expect(db.app`update acq.letters set campaign = 'unbekannt' where id = ${brief.id}`).rejects.toMatchObject({ code: "22023" })
    const [row] = await db.admin<{ campaign: string }[]>`select campaign from acq.letters where id = ${brief.id}`
    expect(row.campaign).toBe("beispiel-prod-umzug")
  })

  it("Umgebung einer Kampagne ist fest: kein Wechsel, auch nicht durch den Eigentümer", async () => {
    await campaign(db.admin, "beispiel-fest-test", "test")
    await campaign(db.admin, "beispiel-fest-echt", "production")
    await expect(db.admin`update acq.campaigns set environment = 'production' where key = 'beispiel-fest-test'`).rejects.toMatchObject({ code: "55000" })
    await expect(db.admin`update acq.campaigns set environment = 'test' where key = 'beispiel-fest-echt'`).rejects.toMatchObject({ code: "55000" })
    await expect(db.app`update acq.campaigns set environment = 'production' where key = 'beispiel-fest-test'`).rejects.toThrow()
    const rows = await db.admin<{ key: string; environment: string }[]>`
      select key, environment from acq.campaigns where key in ('beispiel-fest-test', 'beispiel-fest-echt') order by key`
    expect(rows).toEqual([{ key: "beispiel-fest-echt", environment: "production" }, { key: "beispiel-fest-test", environment: "test" }])
    // andere Felder bleiben änderbar
    await db.admin`update acq.campaigns set title = 'Muster AG' where key = 'beispiel-fest-test'`
  })

  it("keine Umstell-Funktion mehr", async () => {
    const [row] = await db.admin<{ exists: boolean }[]>`
      select exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'acq' and p.proname = 'set_campaign_environment') as exists`
    expect(row.exists).toBe(false)
  })

  it("Migration läuft ein zweites Mal ohne Fehler, Trigger-Funktion nur für Eigentümer", async () => {
    await db.admin.unsafe(readFileSync("supabase/migrations/20261128200000_acq_campaign_environment.sql", "utf8"))
    await db.admin.unsafe(readFileSync("supabase/migrations/20261203110000_acq_campaign_environment_fixed.sql", "utf8"))
    const rights = await db.admin<{ role: string; allowed: boolean }[]>`
      select r as role, has_function_privilege(r, 'acq.letters_check_environment()', 'execute')
                          or has_function_privilege(r, 'acq.campaigns_environment_fixed()', 'execute') as allowed
      from unnest(array['anon', 'authenticated', 'bos_automation']) r`
    expect(rights.every((r) => !r.allowed)).toBe(true)
  })
})
