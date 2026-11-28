import Link from "next/link"
import { Shell } from "@/components/shell"
import { buildInbox, inboxContext, inboxTime, isInboxKind, type InboxKind } from "@/lib/inbox"
import { listInboxLeads } from "@/lib/server/queries"
import { requireUser } from "@/lib/server/session"

export const dynamic = "force-dynamic"

const TAG: Record<InboxKind, string> = { brief: "Brief", seite: "Seite", lead: "Lead" }

type Params = { art?: string | string[]; kampagne?: string | string[]; lead?: string | string[] }
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

function href(p: { art?: string | null; kampagne?: string | null; lead?: string | null }) {
  const q = new URLSearchParams()
  if (p.art) q.set("art", p.art)
  if (p.kampagne) q.set("kampagne", p.kampagne)
  if (p.lead) q.set("lead", p.lead)
  const s = q.toString()
  return s ? `/?${s}` : "/"
}

export default async function InboxPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireUser()
  const params = await searchParams
  const art = isInboxKind(one(params.art)) ? one(params.art)! : null
  const kampagne = one(params.kampagne) || null
  const view = buildInbox(await listInboxLeads(), { art, kampagne, lead: one(params.lead) })
  const { counts, selected } = view
  const chips: { label: string; n: number; art: string | null }[] = [
    { label: "Alle", n: counts.all, art: null },
    { label: "Leads", n: counts.lead, art: "lead" },
    { label: "Seiten", n: counts.seite, art: "seite" },
    { label: "Briefe", n: counts.brief, art: "brief" },
  ]
  return (
    <Shell user={user.name} active="inbox">
      {counts.all === 0 ? (
        <p className="muted">Nichts wartet auf dich.</p>
      ) : (
        <div className="inbox">
          <div className="list">
            <form className="bar" action="/" method="get">
              {chips.map((c) => (
                <Link key={c.label} href={href({ art: c.art, kampagne })} className={`chip${c.art === art ? " on" : ""}`}>{c.label} {c.n}</Link>
              ))}
              {art && <input type="hidden" name="art" value={art} />}
              <select name="kampagne" defaultValue={kampagne ?? ""} aria-label="Kampagne">
                <option value="">Alle Kampagnen</option>
                {view.campaigns.map((c) => <option key={c.key} value={c.key}>{c.title}</option>)}
              </select>
              <button className="secondary" type="submit">Filtern</button>
            </form>
            {view.entries.length === 0 && <div className="empty">Nichts wartet auf dich.</div>}
            {view.groups.map((g) => (
              <section key={g.kind}>
                <div className="grp"><span>{g.label}</span><span>{g.entries.length}</span></div>
                {g.entries.map((e) => (
                  <Link key={e.id} href={href({ art, kampagne, lead: e.id })} className={`item${e.id === selected?.id ? " on" : ""}`}>
                    <div className="t"><strong>{e.company}</strong><span>{inboxTime(e.updated_at)}</span></div>
                    <div className="ctx"><span className={`tag ${e.kind}`}>{TAG[e.kind]}</span>{inboxContext(e)}</div>
                  </Link>
                ))}
              </section>
            ))}
          </div>
          <div className="detail">
            {selected ? (
              <>
                <h1>{selected.company}</h1>
                <p className="muted">{selected.campaign_title} · {TAG[selected.kind]} wartet auf Freigabe</p>
                <p><Link href={`/campaigns/${selected.campaign_key}/leads/${selected.domain}`}>Details</Link></p>
              </>
            ) : (
              <p className="muted">Nichts wartet auf dich.</p>
            )}
          </div>
        </div>
      )}
    </Shell>
  )
}
