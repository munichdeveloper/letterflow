import Link from "next/link"
import { notFound } from "next/navigation"
import { CampaignEnvironmentBadge } from "@/components/campaign-environment"
import { CampaignEnvironmentForm, ChainButton, SubmitTestLettersButton } from "@/components/forms"
import { Shell } from "@/components/shell"
import { STATE_LABELS, WAITING_FOR_HUMAN } from "@/lib/campaigns"
import { interestBalancingLabel, isInterestBalancingApproved } from "@/lib/interest-balancing"
import { campaignLeads, draftTestLetters, getCampaign } from "@/lib/server/queries"
import { requireUser } from "@/lib/server/session"

export const dynamic = "force-dynamic"

export default async function CampaignPage({ params }: { params: Promise<{ key: string }> }) {
  const user = await requireUser()
  const { key } = await params
  const campaign = await getCampaign(key)
  if (!campaign) notFound()
  const [leads, drafts] = await Promise.all([campaignLeads(key), draftTestLetters(key)])
  const balancing = campaign.interest_balancing
  return (
    <Shell user={user.name} active="campaigns">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>{campaign.title}</h1>
        <Link href={`/campaigns/${key}/edit`}>Bearbeiten</Link>
      </div>
      <CampaignEnvironmentBadge environment={campaign.environment} />
      <p className="muted">{campaign.key} · Angebot {campaign.offer} · {campaign.status}</p>
      <p>{campaign.segment}</p>
      <p className={isInterestBalancingApproved(balancing) ? undefined : "bad"}>
        {interestBalancingLabel(balancing)}
        {!isInterestBalancingApproved(balancing) && ": Briefe dieser Kampagne können nicht freigegeben werden"}
        {balancing && <> · <a href={`/campaigns/${key}/interest-balancing/${balancing.version}`} target="_blank" rel="noreferrer">ansehen</a></>}
        {" · "}<Link href={`/campaigns/${key}/edit`}>{isInterestBalancingApproved(balancing) ? "neue Version hochladen" : balancing ? "freigeben oder neue Version" : "hochladen"}</Link>
      </p>
      <section className="card" aria-label="Kampagnenumgebung ändern">
        <CampaignEnvironmentForm key={campaign.environment} campaign={campaign.key} environment={campaign.environment} hasLetters={campaign.has_letters} />
      </section>
      <h2>Kette</h2>
      <p className="muted">Treibt jeden Lead so weit, wie es ohne Mensch geht: Seiten anlegen, Briefe bauen, freigegebene Briefe prüfen und zu Pingen (Staging) laden.</p>
      <ChainButton campaign={campaign.key} />
      <h2>Testbriefe abschicken (Pingen Staging)</h2>
      <p className="muted">Die Kette lädt freigegebene Briefe als Entwurf zu Pingen Staging. Erst hier gehen sie in den (simulierten) Versand; nichts wird gedruckt oder verschickt. Den Versandstatus gleicht der nächste Lauf der Kette ab.</p>
      {drafts.length ? (
        <>
          <div className="scroll">
            <table>
              <thead><tr><th>Firma</th><th>Seite</th><th>Status</th><th>Pingen</th></tr></thead>
              <tbody>
                {drafts.map((d) => (
                  <tr key={d.id}>
                    <td><strong>{d.company}</strong>{d.last_error && <div className="bad">{d.last_error}</div>}</td>
                    <td>{d.landing_slug}</td>
                    <td>{d.status}</td>
                    <td>{d.provider_status ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: "0.75rem" }}><SubmitTestLettersButton campaign={campaign.key} count={drafts.length} /></div>
        </>
      ) : (
        <p className="muted">Keine Testbriefe, die auf das Abschicken warten.</p>
      )}
      <h2>Leads</h2>
      <p className="muted">Firma anklicken, um Belege, Seite und Brief zu sehen und freizugeben oder abzulehnen.</p>
      <div className="scroll">
        <table>
          <thead>
            <tr><th>Firma</th><th>Zustand</th><th>Seite</th><th>Belege</th><th>Brief</th><th>Geändert</th></tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id}>
                <td><Link href={`/campaigns/${key}/leads/${l.domain}`}><strong>{l.company}</strong></Link><div className="muted">{l.domain}</div></td>
                <td className={WAITING_FOR_HUMAN.includes(l.state) ? "warn" : l.state === "failed" || l.state === "rejected" ? "bad" : undefined}>
                  {STATE_LABELS[l.state] ?? l.state}
                  {l.state_reason && <div className="muted">{l.state_reason}</div>}
                </td>
                <td>{l.slug ?? "–"}{l.latest_revision ? <div className="muted">Rev. {l.latest_revision}{l.approved_revision ? `, frei: ${l.approved_revision}` : ""}</div> : null}</td>
                <td>{l.evidence_count}</td>
                <td>{l.letter_status ?? "–"}</td>
                <td>{new Date(l.updated_at).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}</td>
              </tr>
            ))}
            {!leads.length && <tr><td colSpan={6} className="muted">Noch keine Leads.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  )
}
