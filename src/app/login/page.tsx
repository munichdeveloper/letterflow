import { connection } from "next/server"
import { LoginForm } from "@/components/forms"
import { instanceAssessment } from "@/lib/server/instance"

export default async function LoginPage() {
  await connection()
  const instance = await instanceAssessment()
  const blocked = instance.status === "error"
  return (
    <main style={{ maxWidth: 420 }}>
      <h1>letterflow</h1>
      <p className="muted">Briefakquise: Kampagnen, Freigaben und angebundene Systeme.</p>
      {blocked && (
        <div className="card config-error" role="alert">
          <strong>Login gesperrt: Konfiguration widersprüchlich</strong>
          <ul>{instance.problems.map((p) => <li key={p}>{p}</li>)}</ul>
          <p className="muted">Jeder Zugang zu Datenbank, Directus und Pingen braucht das Kennzeichen <code>test:</code> oder <code>prod:</code> vor dem Wert, und alle müssen zur selben Umgebung gehören. Siehe README, Abschnitt „Login“.</p>
        </div>
      )}
      <LoginForm disabled={blocked} />
    </main>
  )
}
