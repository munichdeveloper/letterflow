import { Shell } from "@/components/shell"
import { countWaitingLeads } from "@/lib/server/queries"
import { requireUser } from "@/lib/server/session"

export const dynamic = "force-dynamic"

export default async function InboxPage() {
  const user = await requireUser()
  const waiting = await countWaitingLeads()
  return (
    <Shell user={user.name} active="inbox">
      <h1>Posteingang</h1>
      <p>Kommt in Teil 2.</p>
      <p className="muted">{waiting} {waiting === 1 ? "Lead wartet" : "Leads warten"} auf Freigabe.</p>
    </Shell>
  )
}
