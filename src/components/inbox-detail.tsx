import Link from "next/link"
import { LeadDecision } from "@/components/decision"
import { LandingPageLink } from "@/components/landing-page-link"
import { letterAddress } from "@/lib/acq/rules"
import { canReject, canResume, STAGE_FOR_STATE, STAGE_LABELS } from "@/lib/approvals"
import { STATE_LABELS } from "@/lib/campaigns"
import { interestBalancingLabel, isInterestBalancingApproved } from "@/lib/interest-balancing"
import { formatEvidenceSourceUrl, REVIEW_TABS, reviewSideCards, reviewTab, TAB_LABELS, type ReviewTab } from "@/lib/inbox-review"
import { letterBodyBlocks } from "@/lib/letter-body"
import type { getCampaign, leadDetail } from "@/lib/server/queries"
import type { LandingPagePreview } from "@/lib/server/landing-page-preview"

type Campaign = NonNullable<Awaited<ReturnType<typeof getCampaign>>>
type Detail = NonNullable<Awaited<ReturnType<typeof leadDetail>>>

const time = (d: Date | string) => new Date(d).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })

/** Rechte Seite des Posteingangs: Reiter, Inhalt, Belege-Karten und Aktionsleiste für den gewählten Vorgang. */
export function InboxDetail({ campaign, detail, pagePreview, tab: requested, tabHref, nextHref }: {
  campaign: Campaign
  detail: Detail
  pagePreview?: LandingPagePreview | null
  tab?: string | null
  tabHref: (tab: ReviewTab) => string
  nextHref: string
}) {
  const { lead, evidence, events, proposal } = detail
  const tab = reviewTab(lead.state, requested)
  const sideCards = reviewSideCards(tab, lead)
  const stage = STAGE_FOR_STATE[lead.state]
  const page = proposal?.content?.page
  const letter = proposal?.content?.letter
  const settings = campaign.letter as Record<string, unknown>
  const missingBalancing = stage === "letter" && !isInterestBalancingApproved(campaign.interest_balancing)
  const pdfHref = `/campaigns/${campaign.key}/leads/${encodeURIComponent(lead.domain)}/letter.pdf`
  const meta = [campaign.title, STATE_LABELS[lead.state] ?? lead.state, stage === "letter" ? lead.letter_pdf_sha256?.slice(0, 12) : proposal ? `Rev. ${proposal.revision}` : null].filter(Boolean).join(" · ")
  const hint = stage === "letter" ? "Freigegeben wird genau dieses PDF" : stage === "page" && proposal ? `Freigegeben wird genau Revision ${proposal.revision}` : undefined

  return (
    <>
      <div className="head">
        <h1>{lead.company}</h1>
        <div className="muted">{meta}</div>
      </div>
      <nav className="tabs">
        {REVIEW_TABS.map((t) => (
          <Link key={t} href={tabHref(t)} className={t === tab ? "on" : undefined}>
            {TAB_LABELS[t]}{t === "belege" && ` ${evidence.length}`}
          </Link>
        ))}
        <Link href={`/campaigns/${campaign.key}/leads/${encodeURIComponent(lead.domain)}`} style={{ marginLeft: "auto" }}>Details</Link>
      </nav>
      <div className={tab === "belege" ? "review review-evidence" : "review"}>
        <div>
          {tab === "brief" && (
            <>
              {lead.letter_pdf_sha256 && <p><a href={pdfHref} target="_blank" rel="noreferrer">Brief-PDF</a></p>}
              {letter ? (
                <div className="sheet">
                  <div className="from">{String(settings.sender ?? "")}</div>
                  <div style={{ whiteSpace: "pre-line", margin: "10px 0" }}>
                    {letterAddress({ company: lead.company, street: lead.street, postalCode: lead.postal_code, city: lead.city }).join("\n")}
                  </div>
                  <p className="place">{String(settings.place ?? "")}</p>
                  <p><strong>{letter.subject}</strong></p>
                  <p>{String(settings.salutation ?? "Sehr geehrte Damen und Herren,")}</p>
                  {letterBodyBlocks(letter.body ?? []).map((block, i) => block.type === "list" ? (
                    <ul key={i} className="letter-list">
                      {block.items.map((item, j) => <li key={j} style={{ whiteSpace: "pre-line" }}>{item}</li>)}
                    </ul>
                  ) : <p key={i} style={{ whiteSpace: "pre-line" }}>{block.text}</p>)}
                  <p>{String(settings.closing ?? "Mit freundlichen Grüßen")}</p>
                  {Array.isArray(settings.signature) && <p style={{ whiteSpace: "pre-line" }}>{settings.signature.join("\n")}</p>}
                  <div className="qr">QR</div>
                  <div className="foot">{String(settings.footer ?? "")}</div>
                </div>
              ) : <p className="muted">Noch kein Brieftext.</p>}
            </>
          )}
          {tab === "seite" && (
            <>
              {pagePreview && <LandingPageLink preview={pagePreview} />}
              {proposal ? (
                <div className="browser">
                  <div className="url">{lead.slug ? `/${lead.slug}` : "/"}</div>
                  <div className="body">
                    <h3 style={{ marginTop: 0 }}>{page?.headline}</h3>
                    <p>{page?.intro}</p>
                    {page?.observations?.map((o: { text: string; evidenceRef: string }, i: number) => (
                      <div className="obs" key={i}>{o.text} <span className="ref">{o.evidenceRef}</span></div>
                    ))}
                    {page?.proposal?.length > 0 && <ul>{page.proposal.map((p: string, i: number) => <li key={i}>{p}</li>)}</ul>}
                    <div className="muted">Angebot: {page?.offer ?? campaign.offer} · erstellt von {proposal.created_by}, {time(proposal.created_at)}</div>
                  </div>
                </div>
              ) : <p className="muted">Noch kein Seitentext.</p>}
            </>
          )}
          {tab === "belege" && (
            <div className="scroll">
              <table className="evidence-table">
                <colgroup>
                  <col className="evidence-ref" />
                  <col className="evidence-kind" />
                  <col />
                  <col className="evidence-source" />
                </colgroup>
                <thead><tr><th>Ref</th><th>Art</th><th>Aussage</th><th>Quelle</th></tr></thead>
                <tbody>
                  {evidence.map((e) => (
                    <tr key={e.ref}>
                      <td><code title={e.ref}>{e.ref}</code></td>
                      <td>{e.kind === "fact" ? "Fakt" : "Hypothese"}</td>
                      <td>{e.claim}{e.quote && <div className="muted">„{e.quote}“</div>}</td>
                      <td className="evidence-source"><a href={e.source_url} title={e.source_url} target="_blank" rel="noreferrer noopener">{formatEvidenceSourceUrl(e.source_url)}</a><time className="muted" dateTime={new Date(e.retrieved_at).toISOString()}>{time(e.retrieved_at)}</time></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tab === "verlauf" && (
            <div className="scroll">
              <table>
                <thead><tr><th>Zeit</th><th>Schritt</th><th>Wer</th><th>Details</th></tr></thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id}>
                      <td>{time(e.created_at)}</td>
                      <td>{e.from_state ? `${STATE_LABELS[e.from_state] ?? e.from_state} → ` : ""}{STATE_LABELS[e.to_state] ?? e.to_state}</td>
                      <td>{e.actor}</td>
                      <td className="muted">{Object.entries(e.detail ?? {}).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="side">
          {sideCards.includes("evidence") && <div className="card">
            <h3>Belege</h3>
            {evidence.length === 0 && <p className="muted">Keine Belege.</p>}
            {evidence.map((e) => (
              <p key={e.ref}><span className="ref">{e.ref}</span> {e.claim} <span className="muted">({e.kind === "fact" ? "Fakt" : "Hypothese"})</span></p>
            ))}
          </div>}
          {sideCards.includes("checks") && <div className="card">
            <h3>Vor der Freigabe geprüft</h3>
            {stage === "letter" && (
              missingBalancing
                ? <p className="bad">✗ {interestBalancingLabel(campaign.interest_balancing)}. <Link href={`/campaigns/${campaign.key}/edit`}>{campaign.interest_balancing ? "Freigeben" : "Hochladen und freigeben"}</Link>, sonst ist keine Brieffreigabe möglich.</p>
                : <p className="ok">✓ {interestBalancingLabel(campaign.interest_balancing)}</p>
            )}
            {lead.approved_revision != null && <p className="ok">✓ Seite freigegeben (Revision {lead.approved_revision})</p>}
          </div>}
          {sideCards.includes("reason") && <div className="card">
            <h3>Warum diese Firma</h3>
            <p>{lead.fit_reason ?? "–"}</p>
            {lead.niche && <p className="muted">Nische: {lead.niche}</p>}
          </div>}
        </div>
      </div>
      <LeadDecision
        key={`${campaign.key}/${lead.domain}`}
        campaign={campaign.key}
        domain={lead.domain}
        state={lead.state}
        approveLabel={stage && !missingBalancing ? STAGE_LABELS[stage] : undefined}
        revision={stage === "page" ? proposal?.revision : undefined}
        pdfSha256={stage === "letter" ? lead.letter_pdf_sha256 : undefined}
        canReject={canReject(lead.state)}
        canResume={canResume(lead.state, lead.resume_state)}
        resumeLabel={lead.resume_state ? `Weitermachen bei „${STATE_LABELS[lead.resume_state] ?? lead.resume_state}“` : undefined}
        bar={{ nextHref, hint }}
      />
    </>
  )
}
