import "server-only"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { readSessionToken, SESSION_COOKIE } from "@/lib/auth"
import { instanceAssessment } from "@/lib/server/instance"

/** Angemeldete Person oder Umleitung zum Login. Der Name wird zum Akteur human:<name>. */
export async function requireUser() {
  const session = readSessionToken((await cookies()).get(SESSION_COOKIE)?.value)
  if (!session) redirect("/login")
  // Wird die Konfiguration während einer Sitzung widersprüchlich, endet der Zugang (die Login-Seite erklärt warum).
  if ((await instanceAssessment()).status === "error") redirect("/login")
  return session
}
