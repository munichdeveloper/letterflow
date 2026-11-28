import { describe, expect, it } from "vitest"
import { buildInbox, inboxContext, inboxTime, type InboxLead } from "@/lib/inbox"

const lead = (o: Partial<InboxLead>): InboxLead => ({
  campaign_key: "k1", campaign_title: "Kampagne Eins", company: "Beispiel GmbH", domain: "beispiel.example", city: "Musterstadt",
  state: "checked", updated_at: "2026-11-01T10:00:00Z", evidence_count: 2, latest_revision: null, letter_subject: null, ...o,
})

const data: InboxLead[] = [
  lead({ domain: "a.example", state: "checked", updated_at: "2026-11-01T10:00:00Z" }),
  lead({ domain: "b.example", state: "checked", updated_at: "2026-11-02T10:00:00Z" }),
  lead({ domain: "c.example", state: "page_ready", latest_revision: 3 }),
  lead({ domain: "d.example", state: "letter_ready", letter_subject: "Hallo Musterweg 1" }),
  lead({ domain: "e.example", state: "letter_ready", campaign_key: "k2", campaign_title: "Zwei", updated_at: "2026-11-05T10:00:00Z" }),
  lead({ domain: "x.example", state: "sent" }),
]

describe("Posteingang", () => {
  it("gruppiert Briefe, Seiten, Leads und sortiert neueste zuerst", () => {
    const v = buildInbox(data)
    expect(v.groups.map((g) => g.kind)).toEqual(["brief", "seite", "lead"])
    expect(v.groups[0].entries.map((e) => e.domain)).toEqual(["e.example", "d.example"])
    expect(v.groups[2].entries.map((e) => e.domain)).toEqual(["b.example", "a.example"])
    expect(v.counts).toEqual({ all: 5, brief: 2, seite: 1, lead: 2 })
  })

  it("filtert nach Art und Kampagne", () => {
    expect(buildInbox(data, { art: "lead" }).entries.map((e) => e.domain)).toEqual(["b.example", "a.example"])
    const v = buildInbox(data, { kampagne: "k2" })
    expect(v.entries.map((e) => e.domain)).toEqual(["e.example"])
    expect(v.counts.all).toBe(1)
    expect(buildInbox(data, { art: "bogus" }).entries).toHaveLength(5)
  })

  it("wählt den ersten Eintrag und bestimmt den nächsten", () => {
    const v = buildInbox(data)
    expect(v.selected?.domain).toBe("e.example")
    expect(v.next?.domain).toBe("d.example")
    const w = buildInbox(data, { lead: "k1/a.example" })
    expect(w.selected?.domain).toBe("a.example")
    expect(w.next).toBeNull()
    expect(buildInbox(data, { lead: "k9/none" }).selected?.domain).toBe("e.example")
  })

  it("ist leer ohne wartende Leads", () => {
    const v = buildInbox([lead({ state: "sent" })])
    expect(v.selected).toBeNull()
    expect(v.counts.all).toBe(0)
  })

  it("formatiert Zeit und Kontext", () => {
    const now = new Date(2026, 10, 10, 12, 0)
    expect(inboxTime(new Date(2026, 10, 10, 9, 5), now)).toBe("09:05")
    expect(inboxTime(new Date(2026, 10, 9, 23, 0), now)).toBe("gestern")
    expect(inboxTime(new Date(2026, 10, 1, 8, 0), now)).toBe("01.11.2026")
    const v = buildInbox(data)
    expect(inboxContext(v.groups[0].entries[1])).toBe("Hallo Musterweg 1")
    expect(inboxContext(v.groups[1].entries[0])).toBe("Rev. 3")
    expect(inboxContext(v.groups[2].entries[0])).toBe("Musterstadt · 2 Belege · Kampagne Eins")
  })
})
