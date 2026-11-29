/**
 * In welcher Instanz läuft diese App? Kommt aus LETTERFLOW_ENVIRONMENT (pro Deployment gesetzt, z. B. in Coolify
 * oder in /docker/letterflow/.env). Das ist etwas anderes als die Umgebung einer Kampagne (acq.campaigns.environment)
 * oder der Pingen-Modus: Es kennzeichnet die ganze Instanz, damit man Test und Produktion nicht verwechselt.
 */
export type DeploymentKind = "test" | "production" | "unset"

export type Deployment = {
  kind: DeploymentKind
  /** Text für das Band oben auf jeder Seite; null, wenn kein Band nötig ist (Produktion). */
  banner: string | null
  /** Vorsatz vor dem Seitentitel im Browser-Tab. */
  titlePrefix: string
}

export function readDeployment(value = process.env.LETTERFLOW_ENVIRONMENT): Deployment {
  const v = value?.trim().toLowerCase()
  if (v === "production") return { kind: "production", banner: null, titlePrefix: "" }
  if (v === "test") return { kind: "test", banner: "Testumgebung: keine echten Daten, kein echter Versand", titlePrefix: "[Test] " }
  return { kind: "unset", banner: "Umgebung nicht gesetzt (LETTERFLOW_ENVIRONMENT): Test oder Produktion?", titlePrefix: "[?] " }
}
