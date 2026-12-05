import Link from "next/link"
import { Shell } from "@/components/shell"
import { InboxDetail } from "@/components/inbox-detail"
import { buildInbox, inboxContext, inboxTime, isInboxKind, type InboxKind } from "@/lib/inbox"
import { reviewTab, type ReviewTab } from "@/lib/inbox-review"
import { getLandingPagePreview } from "@/lib/server/landing-page-preview"
import { getCampaign, leadDetail, listInboxLeads } from "@/lib/server/queries"
import { requireUser } from "@/lib/server/session"

export const dynamic = "force-dynamic"

const TAG: Record<InboxKind, string> = { brief: "Brief", seite: "Seite", lead: "Lead" }

type Params = { art?: string | string[]; kampagne?: string | string[]; lead?: string | string[]; tab?: string | string[] }
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

function href(p: { art?: string | null; kampagne?: string | null; lead?: string | null; tab?: string | null }) {
  const q = new URLSearchParams()
  if (p.art) q.set("art", p.art)
  if (p.kampagne) q.set("kampagne", p.kampagne)
  if (p.lead) q.set("lead", p.lead)
  if (p.tab) q.set("tab", p.tab)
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
  const [detail, campaign] = selected
    ? await Promise.all([leadDetail(selected.campaign_key, selected.domain), getCampaign(selected.campaign_key)])
    : [undefined, undefined]
  const pagePreview = detail && campaign && reviewTab(detail.lead.state, one(params.tab)) === "seite"
    ? await getLandingPagePreview(detail.lead, campaign.environment)
    : null
  // Nach Entscheidung oder Überspringen: nächster Eintrag, am Ende der Liste wieder der erste.
  const nextEntry = view.next ?? view.entries.find((e) => e.id !== selected?.id)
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
            {selected && detail && campaign ? (
              <InboxDetail
                campaign={campaign}
                detail={detail}
                pagePreview={pagePreview}
                tab={one(params.tab)}
                tabHref={(tab: ReviewTab) => href({ art, kampagne, lead: selected.id, tab })}
                nextHref={href({ art, kampagne, lead: nextEntry?.id })}
              />
            ) : selected ? (
              <p className="muted" style={{ padding: 24 }}>Die Details zu diesem Eintrag sind nicht mehr verfügbar. Bitte lade die Liste neu.</p>
            ) : (
              <p className="muted" style={{ padding: 24 }}>Keine Einträge für diesen Filter.</p>
            )}
          </div>
        </div>
      )}
    </Shell>
  )
}
