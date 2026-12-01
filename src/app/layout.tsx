import type { Metadata } from "next"
import { connection } from "next/server"
import type { ReactNode } from "react"
import { instanceAssessment } from "@/lib/server/instance"
import "./globals.css"

const DESCRIPTION = "Briefakquise: Kampagnen und angebundene Systeme"

const TITLE_PREFIX = { test: "[Test] ", production: "", error: "[Konfigurationsfehler] " } as const

// Die Umgebung ergibt sich zur Laufzeit aus den gekennzeichneten Zugängen (src/lib/config-env.ts), nicht beim Build.
export async function generateMetadata(): Promise<Metadata> {
  await connection()
  const { status } = await instanceAssessment()
  return { title: `${TITLE_PREFIX[status]}letterflow`, description: DESCRIPTION }
}

const FONTS =
  "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Serif:wght@400;600&display=swap"

async function EnvironmentBanner() {
  await connection()
  const { status } = await instanceAssessment()
  if (status === "production") return null
  const text = status === "test"
    ? "Testumgebung: keine echten Daten, kein echter Versand"
    : "Konfiguration widersprüchlich: Test- und Produktionszugänge gemischt oder nicht gekennzeichnet"
  return <div className={`env-banner env-${status}`} role="status" data-environment={status}>{text}</div>
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FONTS} />
      </head>
      <body>
        <EnvironmentBanner />
        {children}
      </body>
    </html>
  )
}
