import type { Metadata } from "next"
import { connection } from "next/server"
import type { ReactNode } from "react"
import { readDeployment } from "@/lib/deployment"
import "./globals.css"

const DESCRIPTION = "Briefakquise: Kampagnen und angebundene Systeme"

// LETTERFLOW_ENVIRONMENT wird zur Laufzeit gelesen (nicht beim Build), damit dasselbe Image in Test und Produktion läuft.
export async function generateMetadata(): Promise<Metadata> {
  await connection()
  return { title: `${readDeployment().titlePrefix}letterflow`, description: DESCRIPTION }
}

const FONTS =
  "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Serif:wght@400;600&display=swap"

async function EnvironmentBanner() {
  await connection()
  const deployment = readDeployment()
  if (!deployment.banner) return null
  return (
    <div className={`env-banner env-${deployment.kind}`} role="status" data-environment={deployment.kind}>
      {deployment.banner}
    </div>
  )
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
