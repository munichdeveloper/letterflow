import Link from "next/link"
import type { ReactNode } from "react"
import { logout } from "@/app/actions"
import { countWaitingLeads, getPingenEnvironment } from "@/lib/server/queries"

export type ShellTab = "inbox" | "campaigns" | "settings"

const TABS: { key: ShellTab; href: string; label: string }[] = [
  { key: "inbox", href: "/", label: "Posteingang" },
  { key: "campaigns", href: "/campaigns", label: "Kampagnen" },
  { key: "settings", href: "/settings", label: "Systeme" },
]

async function countWaiting() {
  try {
    return await countWaitingLeads()
  } catch {
    return 0
  }
}

export async function Shell({ user, active, children }: { user: string; active: ShellTab; children: ReactNode }) {
  const environment = await getPingenEnvironment()
  const waiting = await countWaiting()
  return (
    <>
      <header className={active === "inbox" ? "top top-inbox" : "top"}>
        <Link href="/" className="brand"><i>✉</i>letterflow</Link>
        <nav>
          {TABS.map((t) => (
            <Link key={t.key} href={t.href} className={t.key === active ? "on" : undefined} aria-current={t.key === active ? "page" : undefined}>{t.label}{t.key === "inbox" && waiting > 0 && <span className="badge">{waiting}</span>}</Link>
          ))}
        </nav>
        <div className="r">
          <span className="stg">{environment === "production" ? "Pingen Produktion" : "Pingen Staging"}</span>
          <span>{user}</span>
          <form action={logout} className="row">
            <button className="secondary" type="submit">Abmelden</button>
          </form>
        </div>
      </header>
      <main className={active === "inbox" ? "inbox-main" : undefined}>{children}</main>
    </>
  )
}
