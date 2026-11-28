export type InboxLead = {
  campaign_key: string
  campaign_title: string
  company: string
  domain: string
  city: string | null
  state: string
  updated_at: Date | string
  evidence_count: number
  latest_revision: number | null
  letter_subject: string | null
}

export type InboxKind = "brief" | "seite" | "lead"
export const INBOX_KINDS: InboxKind[] = ["brief", "seite", "lead"]

const KIND_FOR_STATE: Record<string, InboxKind> = { letter_ready: "brief", page_ready: "seite", checked: "lead" }
export const GROUP_LABEL: Record<InboxKind, string> = { brief: "Briefe", seite: "Seiten", lead: "Leads" }

export type InboxFilter = { art?: string | null; kampagne?: string | null; lead?: string | null }

export type InboxEntry = InboxLead & { kind: InboxKind; id: string }
export type InboxGroup = { kind: InboxKind; label: string; entries: InboxEntry[] }

export type InboxView = {
  counts: { all: number; brief: number; seite: number; lead: number }
  campaigns: { key: string; title: string }[]
  groups: InboxGroup[]
  entries: InboxEntry[]
  selected: InboxEntry | null
  next: InboxEntry | null
}

export function inboxId(campaignKey: string, domain: string) {
  return `${campaignKey}/${domain}`
}

export function isInboxKind(value: string | null | undefined): value is InboxKind {
  return value === "brief" || value === "seite" || value === "lead"
}

const time = (d: Date | string) => new Date(d).getTime()

/**
 * Gruppiert die wartenden Leads (Briefe, Seiten, Leads; je Gruppe neueste zuerst), filtert nach Art und Kampagne
 * und bestimmt gewählten und nächsten Eintrag. Die Anzahlen der Chips beachten den Kampagnenfilter, aber nicht den Artfilter.
 */
export function buildInbox(leads: InboxLead[], filter: InboxFilter = {}): InboxView {
  const all: InboxEntry[] = []
  for (const l of leads) {
    const kind = KIND_FOR_STATE[l.state]
    if (kind) all.push({ ...l, kind, id: inboxId(l.campaign_key, l.domain) })
  }
  const campaigns = [...new Map(all.map((e) => [e.campaign_key, e.campaign_title])).entries()]
    .map(([key, title]) => ({ key, title }))
    .sort((a, b) => a.title.localeCompare(b.title, "de"))

  const kampagne = filter.kampagne || null
  const inCampaign = kampagne ? all.filter((e) => e.campaign_key === kampagne) : all
  const counts = {
    all: inCampaign.length,
    brief: inCampaign.filter((e) => e.kind === "brief").length,
    seite: inCampaign.filter((e) => e.kind === "seite").length,
    lead: inCampaign.filter((e) => e.kind === "lead").length,
  }

  const art = isInboxKind(filter.art) ? filter.art : null
  const groups: InboxGroup[] = INBOX_KINDS.filter((k) => !art || k === art).map((kind) => ({
    kind,
    label: GROUP_LABEL[kind],
    entries: inCampaign.filter((e) => e.kind === kind).sort((a, b) => time(b.updated_at) - time(a.updated_at)),
  })).filter((g) => g.entries.length > 0)

  const entries = groups.flatMap((g) => g.entries)
  const index = Math.max(0, entries.findIndex((e) => e.id === filter.lead))
  const selected = entries[index] ?? null
  const next = selected ? (entries[index + 1] ?? null) : null
  return { counts, campaigns, groups, entries, selected, next }
}

const pad = (n: number) => String(n).padStart(2, "0")

/** Heute als HH:MM, gestern als „gestern“, sonst TT.MM.JJJJ. */
export function inboxTime(value: Date | string, now: Date = new Date()): string {
  const d = new Date(value)
  const day = (x: Date) => Math.floor(new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime() / 86400000)
  const diff = day(now) - day(d)
  if (diff === 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (diff === 1) return "gestern"
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
}

export function inboxContext(e: InboxEntry): string {
  if (e.kind === "brief") return e.letter_subject || "Ohne Betreff"
  if (e.kind === "seite") return `Rev. ${e.latest_revision ?? 0}`
  return [e.city, `${e.evidence_count} ${e.evidence_count === 1 ? "Beleg" : "Belege"}`, e.campaign_title].filter(Boolean).join(" · ")
}
