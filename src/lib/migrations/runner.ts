import { createHash } from "node:crypto"
import type { Sql } from "postgres"

/**
 * Spielt die Migrationen aus supabase/migrations/ in die Business-OS-Datenbank ein (Schema acq). Läuft beim Deploy als
 * einmaliger Compose-Dienst `migrate` vor der App (siehe compose.yaml) und in den Tests gegen eine Wegwerf-Datenbank.
 *
 * - Eigene Buchführung in acq.letterflow_migrations (Dateiname, Prüfsumme). Die Supabase-Historie
 *   (supabase_migrations.schema_migrations) teilt sich letterflow mit business-os und trägt die Zeitstempel der
 *   Handeinspielung, deshalb taugt `supabase db push` hier nicht.
 * - Erster Lauf (Tabelle fehlt noch): Dateien, deren Name ohne Zeitstempel schon in der Supabase-Historie steht, wurden
 *   früher per Hand eingespielt und werden nur als `baseline` vermerkt. Danach zählt nur noch die eigene Tabelle: Eine
 *   später von Hand eingespielte Migration läuft dann noch einmal und fällt notfalls laut auf, statt still zu fehlen.
 * - Jede Datei läuft mit ihrem Vermerk in einer eigenen Transaktion. Schlägt eine fehl, bleibt die Datenbank auf dem
 *   Stand davor, spätere Dateien laufen nicht und der Lauf endet mit Fehler (die App startet dann nicht).
 * - Ein Advisory Lock verhindert, dass zwei Läufe gleichzeitig migrieren.
 */

export type MigrationFile = { name: string; sql: string }
export type MigrationResult = { applied: string[]; baseline: string[]; unchanged: number; changed: string[] }

const NAME = /^(\d{14})_([a-z0-9_]+)\.sql$/
const LOCK_KEY = "letterflow-migrations"

export function checksum(text: string) {
  return createHash("sha256").update(text).digest("hex")
}

/** Name ohne Zeitstempel und Endung, so wie die Supabase-Historie ihn führt. */
export function historyName(file: string) {
  const match = NAME.exec(file)
  if (!match) throw new Error(`Ungültiger Migrationsname: ${file} (erwartet JJJJMMTThhmmss_name.sql)`)
  return match[2]
}

export async function runMigrations(
  sql: Sql,
  files: MigrationFile[],
  log: (line: string) => void = () => {},
): Promise<MigrationResult> {
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name))
  for (const file of sorted) historyName(file.name)
  const result: MigrationResult = { applied: [], baseline: [], unchanged: 0, changed: [] }
  const conn = await sql.reserve()
  try {
    await conn`select pg_advisory_lock(hashtext(${LOCK_KEY}))`
    try {
      const [{ exists }] = await conn<{ exists: boolean }[]>`select to_regclass('acq.letterflow_migrations') is not null as exists`
      if (!exists) {
        await conn.unsafe(`
          create table acq.letterflow_migrations (
            filename text primary key,
            checksum text not null,
            method text not null check (method in ('applied', 'baseline')),
            applied_at timestamptz not null default now()
          );
          revoke all on table acq.letterflow_migrations from public;
          comment on table acq.letterflow_migrations is 'Eingespielte Migrationen von letterflow (scripts/migrate.ts).';
        `)
      }
      const done = new Map(
        (await conn<{ filename: string; checksum: string }[]>`select filename, checksum from acq.letterflow_migrations`).map(
          (row) => [row.filename, row.checksum],
        ),
      )
      const history = new Set<string>()
      if (!exists) {
        const [{ present }] = await conn<{ present: boolean }[]>`select to_regclass('supabase_migrations.schema_migrations') is not null as present`
        if (present) {
          for (const row of await conn<{ name: string | null }[]>`select name from supabase_migrations.schema_migrations`) {
            if (row.name) history.add(row.name)
          }
        }
      }
      for (const file of sorted) {
        const sum = checksum(file.sql)
        const known = done.get(file.name)
        if (known !== undefined) {
          if (known !== sum) {
            result.changed.push(file.name)
            log(`Warnung: ${file.name} wurde nach dem Einspielen geändert (wird nicht erneut ausgeführt).`)
          } else {
            result.unchanged += 1
          }
          continue
        }
        if (history.has(historyName(file.name))) {
          await conn`insert into acq.letterflow_migrations (filename, checksum, method) values (${file.name}, ${sum}, 'baseline')`
          result.baseline.push(file.name)
          log(`Bereits eingespielt (Supabase-Historie): ${file.name}`)
          continue
        }
        log(`Spiele ein: ${file.name}`)
        await conn.unsafe("begin")
        try {
          await conn.unsafe("set local lock_timeout = '15s'; set local statement_timeout = '5min'")
          await conn.unsafe(file.sql)
          await conn`insert into acq.letterflow_migrations (filename, checksum, method) values (${file.name}, ${sum}, 'applied')`
          await conn.unsafe("commit")
        } catch (error) {
          await conn.unsafe("rollback").catch(() => {})
          const message = error instanceof Error ? error.message : String(error)
          throw new Error(`Migration ${file.name} fehlgeschlagen und zurückgerollt: ${message}`)
        }
        result.applied.push(file.name)
      }
    } finally {
      await conn`select pg_advisory_unlock(hashtext(${LOCK_KEY}))`.catch(() => {})
    }
  } finally {
    conn.release()
  }
  return result
}
