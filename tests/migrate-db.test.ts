import { afterAll, describe, expect, it } from "vitest"
import { runMigrations } from "@/lib/migrations/runner"
import { migrationFiles, startTestDatabase, type TestDatabase } from "./helpers/postgres"

/**
 * Migrations-Runner (scripts/migrate.ts) gegen das Testgerüst des Kerns ohne vorab eingespielte Migrationen.
 * Nur erfundene Daten. Ohne Postgres wird übersprungen (in der CI Pflicht, ACQ_TEST_DATABASE_REQUIRED=1).
 */

const fresh = await startTestDatabase({ migrations: false })
const baselined = await startTestDatabase({ migrations: false })
const pg = "skip" in fresh ? undefined : fresh
const pg2 = "skip" in baselined ? undefined : baselined
if ("skip" in fresh) console.warn(`Datenbank-Tests übersprungen: ${fresh.skip}`)

describe.skipIf(!pg || !pg2)("Migrations-Runner", () => {
  const db = pg as TestDatabase
  const db2 = pg2 as TestDatabase

  afterAll(async () => {
    await Promise.allSettled([db.stop(), db2.stop()])
  })

  it("spielt alle Migrationen der Reihe nach ein und beim zweiten Lauf keine", async () => {
    const files = migrationFiles()
    const first = await runMigrations(db.admin, files)
    expect(first.applied).toEqual(files.map((f) => f.name))
    expect(first.baseline).toEqual([])
    const [{ environment }] = await db.admin<{ environment: string }[]>`
      select column_default as environment from information_schema.columns
      where table_schema = 'acq' and table_name = 'campaigns' and column_name = 'environment'`
    expect(environment).toContain("test")

    const second = await runMigrations(db.admin, files)
    expect(second).toEqual({ applied: [], baseline: [], unchanged: files.length, changed: [] })
  })

  it("rollt eine fehlerhafte Migration zurück, vermerkt sie nicht und lässt spätere aus", async () => {
    const broken = [
      { name: "29990101000000_beispiel_kaputt.sql", sql: "create table acq.beispiel_halb (id int); select 1/0;" },
      { name: "29990101000001_beispiel_danach.sql", sql: "create table acq.beispiel_danach (id int);" },
    ]
    await expect(runMigrations(db.admin, [...migrationFiles(), ...broken])).rejects.toThrow(/29990101000000_beispiel_kaputt\.sql/)
    const [row] = await db.admin<{ halb: string | null; danach: string | null }[]>`
      select to_regclass('acq.beispiel_halb')::text as halb, to_regclass('acq.beispiel_danach')::text as danach`
    expect(row).toEqual({ halb: null, danach: null })
    const names = await db.admin<{ filename: string }[]>`select filename from acq.letterflow_migrations where filename like '2999%'`
    expect(names).toEqual([])
    // Der Lock ist wieder frei: Ein späterer Lauf ohne die kaputte Datei geht durch.
    await expect(runMigrations(db.admin, migrationFiles())).resolves.toMatchObject({ applied: [] })
  })

  it("meldet nachträglich geänderte Dateien, ohne sie erneut auszuführen", async () => {
    const files = migrationFiles()
    const edited = files.map((f, i) => (i === 0 ? { ...f, sql: `${f.sql}\n-- geändert` } : f))
    const lines: string[] = []
    const result = await runMigrations(db.admin, edited, (line) => lines.push(line))
    expect(result.changed).toEqual([files[0].name])
    expect(lines.join("\n")).toContain("geändert")
  })

  it("vermerkt beim ersten Lauf von Hand eingespielte Migrationen aus der Supabase-Historie nur", async () => {
    const files = migrationFiles()
    const [old, ...rest] = files
    await db2.admin.unsafe(old.sql)
    await db2.admin.unsafe(`
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`)
    // Andere Zeitstempel als im Dateinamen, wie bei der Einspielung über Supabase-MCP.
    await db2.admin`insert into supabase_migrations.schema_migrations (version, name) values ('20990101000000', ${old.name.slice(15, -4)})`
    const result = await runMigrations(db2.admin, files)
    expect(result.baseline).toEqual([old.name])
    expect(result.applied).toEqual(rest.map((f) => f.name))
    const rows = await db2.admin<{ filename: string; method: string }[]>`
      select filename, method from acq.letterflow_migrations order by filename`
    expect(rows[0]).toEqual({ filename: old.name, method: "baseline" })
    expect(rows.slice(1).every((r) => r.method === "applied")).toBe(true)
  })

  it("lehnt Dateinamen ohne Zeitstempel ab, bevor etwas eingespielt wird", async () => {
    await expect(runMigrations(db.admin, [{ name: "kaputt.sql", sql: "select 1" }])).rejects.toThrow(/Ungültiger Migrationsname/)
  })
})
