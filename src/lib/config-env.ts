/**
 * Umgebung der Instanz aus der Konfiguration selbst ableiten (statt einer eigenen Variable, die man falsch setzen kann).
 *
 * Jeder Wert, der auf ein System mit Test- und Echtbetrieb zeigt, trägt sein Kennzeichen als Präfix im Wert:
 *   ACQ_DATABASE_URL=test:postgresql://…    PINGEN_CLIENT_SECRET=prod:abc…
 * Das Präfix wandert mit dem Wert: Wer einen Produktionswert in die Testumgebung kopiert, kopiert „prod:“ mit.
 * Vor der Verwendung wird es entfernt (configValue/configEnv).
 *
 * Neutral (ohne Präfix) sind Werte, die es nur einmal gibt oder die je Instanz ohnehin frei gewählt werden:
 * DIRECTUS_SETUP_TOKEN und TYPESAFE_API_KEY (Test nutzt dieselben Instanzen wie Produktion), LETTERFLOW_USERS, LETTERFLOW_SESSION_SECRET, LETTERFLOW_MCP_CLIENTS, ACQ_DATABASE_CA_CERT.
 *
 * Ergebnis (assessConfig):
 * - production: mindestens ein Wert ist „prod“, keiner „test“ – kein Band.
 * - test: kein Wert ist „prod“ (nur „test“ oder neutral) – Band „Testumgebung“.
 * - error: Test und Produktion gemischt, oder ein kennzeichnungspflichtiger Wert ohne/mit unbekanntem Präfix.
 *   Dann ist der Login gesperrt (Login-Seite, Login-Aktion und jede Sitzung).
 *
 * Nur Node-Bordmittel und keine @-Importe: scripts/migrate.ts lädt diese Datei im Laufzeit-Image direkt.
 */

export type ConfigTag = "test" | "prod"
type Env = Record<string, string | undefined>

/** Werte, die auf Systeme mit Test- und Echtbetrieb zeigen. Gesetzt müssen sie gekennzeichnet sein. */
export const TAGGED_KEYS = [
  "ACQ_DATABASE_URL",
  "ACQ_MIGRATION_DATABASE_URL",
  "PINGEN_CLIENT_ID",
  "PINGEN_CLIENT_SECRET",
] as const

const TAGGED = new Set<string>(TAGGED_KEYS)
const PREFIX = /^(test|prod):/i

export function parseTagged(raw: string): { tag: ConfigTag | null; value: string } {
  const value = raw.trim()
  const match = PREFIX.exec(value)
  if (!match) return { tag: null, value }
  return { tag: match[1].toLowerCase() as ConfigTag, value: value.slice(match[0].length).trim() }
}

/** Wert einer Variable ohne Kennzeichen; undefined, wenn nicht gesetzt. */
export function configValue(key: string, env: Env = process.env): string | undefined {
  const raw = env[key]
  if (raw === undefined || raw.trim() === "") return undefined
  return TAGGED.has(key) ? parseTagged(raw).value : raw
}

/** Kopie der Umgebung, in der die gekennzeichneten Werte ohne Präfix stehen (für Module, die `env` erwarten). */
export function configEnv(env: Env = process.env): Env {
  const out: Env = { ...env }
  for (const key of TAGGED_KEYS) {
    if (env[key] !== undefined) out[key] = configValue(key, env)
  }
  return out
}

export type ConfigSource = { name: string; tag: ConfigTag }

export type ConfigAssessment = {
  status: "test" | "production" | "error"
  /** Woher die Einschätzung kommt (Name, Kennzeichen), ohne Werte. */
  sources: ConfigSource[]
  /** Gründe für status "error", in Klartext für die Login-Seite. Enthalten nie Werte. */
  problems: string[]
}

/**
 * @param extra weitere Quellen außerhalb der Umgebungsvariablen, z. B. die Pingen-Einstellung aus acq.integrations
 */
export function assessConfig(env: Env = process.env, extra: ConfigSource[] = []): ConfigAssessment {
  const sources: ConfigSource[] = []
  const problems: string[] = []
  for (const key of TAGGED_KEYS) {
    const raw = env[key]
    if (raw === undefined || raw.trim() === "") continue
    const { tag } = parseTagged(raw)
    if (!tag) problems.push(`${key} ist nicht als test: oder prod: gekennzeichnet.`)
    else sources.push({ name: key, tag })
  }
  sources.push(...extra)
  const test = sources.filter((s) => s.tag === "test").map((s) => s.name)
  const prod = sources.filter((s) => s.tag === "prod").map((s) => s.name)
  if (test.length && prod.length) {
    problems.push(`Test- und Produktionszugänge gemischt. Test: ${test.join(", ")}. Produktion: ${prod.join(", ")}.`)
  }
  const status = problems.length ? "error" : prod.length ? "production" : "test"
  return { status, sources, problems }
}
