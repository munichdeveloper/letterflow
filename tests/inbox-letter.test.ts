import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { InboxDetail } from "@/components/inbox-detail"

vi.mock("@/components/decision", () => ({ LeadDecision: () => null }))

// postgres.js query results carry metadata even when no rows are returned.
function emptyQueryResult() {
  return Object.assign([], {
    columns: [], count: 0, command: "SELECT",
    statement: { name: "", string: "", types: [], columns: [] },
    state: { status: "I", pid: 0, secret: 0 },
  })
}

function preview(body: string[]) {
  const props: ComponentProps<typeof InboxDetail> = {
    campaign: {
      key: "beispiel-gmbh", title: "Beispiel GmbH", offer: "dsb", segment: "Erfundene Firmen",
      status: "active", environment: "test", counts: {}, interest_balancing: null,
      letter: { sender: "Beispiel Beratung, Musterweg 1", place: "Musterstadt", signature: ["Erika Beispiel"] },
    },
    detail: {
      lead: {
        id: "00000000-0000-4000-8000-000000000001", campaign: "beispiel-gmbh", company: "Beispiel GmbH",
        legal_form: "GmbH", domain: "example.test", street: "Musterweg 1", postal_code: "12345", city: "Musterstadt",
        niche: null, fit_reason: null, slug: "beispiel-gmbh", state: "letter_ready", state_reason: null,
        resume_state: null, approved_revision: null, letter_pdf_sha256: null, approved_pdf_sha256: null,
        updated_at: new Date("2026-12-03T10:00:00Z"),
      },
      evidence: emptyQueryResult(), events: emptyQueryResult(),
      proposal: {
        revision: 1, content: { letter: { subject: "Für die Beispiel GmbH", body } },
        created_by: "system:test", created_at: new Date("2026-12-03T10:00:00Z"),
      },
    },
    tab: "brief", tabHref: (tab) => `/inbox?tab=${tab}`, nextHref: "/inbox",
  }
  return renderToStaticMarkup(createElement(InboxDetail, props))
}

describe("Brief-Vorschau im Posteingang", () => {
  it("zeigt Zeilen und einzelne Punkt-Absätze als dieselbe Liste", () => {
    const items = ["- Erster Punkt", "- Zweiter Punkt", "- Dritter Punkt"]
    const html = preview([items.join("\n")])
    expect(html).toBe(preview(items))
    expect(html.match(/<ul\b/g)).toHaveLength(1)
    expect(html.match(/<li\b/g)).toHaveLength(3)
    expect(html).not.toMatch(/>[-] /)
  })

  it("stellt Einleitung und Fortsetzungszeilen genauso wie getrennte Absätze dar", () => {
    const html = preview(["Drei Vorschläge:\n- Erster Punkt\nFortsetzung ohne Marker.\n- Zweiter Punkt", "Ein eigener Absatz."])
    expect(html).toBe(preview(["Drei Vorschläge:", "- Erster Punkt\nFortsetzung ohne Marker.", "- Zweiter Punkt", "Ein eigener Absatz."]))
    expect(html).toContain("Erster Punkt\nFortsetzung ohne Marker.</li>")
    expect(html.match(/<li\b/g)).toHaveLength(2)
  })

  it("erhält Zeilenumbrüche in Absätzen ohne Liste", () => {
    const html = preview(["Beispiel GmbH - ein Beispiel.\nMit Zeilenumbruch."])
    expect(html).toContain('<p style="white-space:pre-line">Beispiel GmbH - ein Beispiel.\nMit Zeilenumbruch.</p>')
    expect(html).not.toContain("<ul")
  })
})
