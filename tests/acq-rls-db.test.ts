import { afterAll, describe, expect, it } from "vitest"
import { startTestDatabase, type TestDatabase } from "./helpers/postgres"

/**
 * Migration 20261211130000_acq_enable_rls.sql gegen das Testgerüst des Kerns (tests/fixtures/acq-core-stub.sql):
 * Jede Tabelle in acq hat RLS, und bos_automation behält den Zugriff, den die GRANTs erlauben.
 * Nur erfundene Daten. Ohne Postgres wird übersprungen.
 */

const started = await startTestDatabase()
const pg = "skip" in started ? undefined : started
if ("skip" in started) console.warn(`Datenbank-Tests übersprungen: ${started.skip}`)

describe.skipIf(!pg)("Row Level Security im Schema acq", () => {
  const db = pg as TestDatabase

  afterAll(async () => {
    await db.stop()
  })

  it("keine Tabelle in acq ist ohne RLS", async () => {
    const rows = await db.admin<{ relname: string }[]>`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'acq' and c.relkind in ('r', 'p') and not c.relrowsecurity`
    expect(rows.map((r) => r.relname)).toEqual([])
  })

  it("bos_automation liest und schreibt weiter, soweit die GRANTs es erlauben", async () => {
    await db.app`insert into acq.campaigns (key, title, offer, segment) values ('beispiel-rls', 'Beispiel GmbH', 'dsb', 'Musterweg 1')`
    const rows = await db.app<{ key: string }[]>`select key from acq.campaigns where key = 'beispiel-rls'`
    expect(rows).toHaveLength(1)
  })

  it("anon sieht nichts", async () => {
    await db.admin`grant usage on schema acq to anon`
    await db.admin`grant select on acq.campaigns to anon`
    const rows = await db.admin.begin(async (tx) => {
      await tx`set local role anon`
      return tx<{ key: string }[]>`select key from acq.campaigns`
    })
    expect(rows).toEqual([])
  })
})
