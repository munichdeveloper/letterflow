import { readFileSync } from "node:fs"
import { beforeEach, describe, expect, it, vi } from "vitest"

// Aufgezeichnete Abfragen statt Datenbank: Text der Vorlage und Parameter.
const calls: { text: string; values: unknown[] }[] = []
let rows: unknown[] = []
vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/db", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("$"), values })
    return Promise.resolve(rows)
  }
  sql.json = (value: unknown) => value
  sql.unsafe = (value: string) => value
  return { db: () => sql }
})

import type { CampaignRow } from "@/lib/acq/store"
import { campaignFromForm, type CampaignInput } from "@/lib/campaigns"
import { toPublicCampaign, type CampaignRow as McpCampaignRow } from "@/lib/mcp/tools"
import { createCampaign, getPingenEnvironment, updateCampaign, type CampaignSummary } from "@/lib/server/queries"

const migration = readFileSync("supabase/migrations/20261128200000_acq_campaign_environment.sql", "utf8")

const INPUT = {
  key: "beispiel-gmbh",
  title: "Beispiel GmbH",
  offer: "dsb",
  segment: "Erfundene Firmen am Musterweg 1",
  letter: {
    sender: "Beispiel GmbH, Musterweg 1", place: "Musterstadt", salutation: "Sehr geehrte Damen und Herren,",
    qrText: "Mehr erfahren", closing: "Mit freundlichen Grüßen", signature: ["Erika Beispiel"],
    footer: "Beispiel GmbH. Herkunft: Branchenverzeichnis. Widerspruch und Datenschutz: example.test.",
  },
  status: "active",
} satisfies Omit<CampaignInput, "environment">

beforeEach(() => {
  calls.length = 0
  rows = [{ key: INPUT.key }]
})

describe("Kampagnen-Umgebung", () => {
  it("Typen tragen die Umgebung, die MCP-Ausgabe nennt sie nicht", () => {
    const row: CampaignRow = { id: "c1", key: "beispiel-gmbh", title: "Beispiel GmbH", offer: "dsb", segment: "Musterweg 1", letter: {}, interest_balancing_ref: null, status: "active", environment: "test" }
    const summary: Pick<CampaignSummary, "environment"> = { environment: "production" }
    const mcp: McpCampaignRow = { key: row.key, title: row.title, offer: row.offer, segment: row.segment, status: row.status, environment: summary.environment, counts: {} }
    expect(row.environment).toBe("test")
    expect(toPublicCampaign(mcp)).toEqual({ key: "beispiel-gmbh", title: "Beispiel GmbH", offer: "dsb", segment: "Musterweg 1", status: "active", counts: {} })
  })

  it("createCampaign legt ohne Angabe eine Testkampagne an", async () => {
    calls.length = 0
    await expect(createCampaign(INPUT)).resolves.toBe("beispiel-gmbh")
    expect(calls).toHaveLength(1)
    expect(calls[0].text).toMatch(/insert into acq\.campaigns \([^)]*\benvironment\b[^)]*\)/)
    expect(calls[0].values.at(-1)).toBe("test")
    expect(calls[0].values).not.toContain("production")
  })

  it("createCampaign übernimmt die bewusst gewählte Echt-Umgebung", async () => {
    await createCampaign({ ...INPUT, environment: "production" })
    expect(calls[0].values.at(-1)).toBe("production")
  })

  it("createCampaign lehnt ungültige Umgebungen vor dem INSERT ab", async () => {
    await expect(createCampaign({ ...INPUT, environment: "staging" as "test" })).rejects.toThrow()
    expect(calls).toHaveLength(0)
  })

  it("liest Test als Standard, Echt ausdrücklich und lehnt fremde Werte im Formular ab", () => {
    const form = new FormData()
    const { letter, ...fields } = INPUT
    for (const [name, value] of Object.entries({ ...fields, ...letter, signature: letter.signature.join("\n") })) form.set(name, value)
    expect(campaignFromForm(form).environment).toBe("test")
    form.set("environment", "production")
    expect(campaignFromForm(form).environment).toBe("production")
    form.set("environment", "staging")
    expect(() => campaignFromForm(form)).toThrow()
  })

  it("updateCampaign ändert die Umgebung nicht", async () => {
    calls.length = 0
    await expect(updateCampaign("beispiel-gmbh", { ...INPUT, environment: "production" })).resolves.toBe("beispiel-gmbh")
    expect(calls).toHaveLength(1)
    expect(calls[0].text).toContain("update acq.campaigns set")
    expect(calls[0].text).not.toContain("environment")
    expect(calls[0].values).not.toContain("production")
  })

  it.each(["staging", "production"] as const)("liest Pingen %s aus den Integrationseinstellungen", async (environment) => {
    rows = [{ config: { environment } }]
    expect(await getPingenEnvironment()).toBe(environment)
    expect(calls[0].text).toContain("from acq.integrations where key = 'pingen'")
  })

  it.each([
    { label: "fehlend", result: [] },
    { label: "leer", result: [{ config: {} }] },
    { label: "unbekannt", result: [{ config: { environment: "unbekannt" } }] },
    { label: "null", result: [{ config: null }] },
  ])("verwendet ohne gültige Pingen-Einstellung Staging ($label)", async ({ result }) => {
    rows = result
    expect(await getPingenEnvironment()).toBe("staging")
  })

  it("Migration ist idempotent und sichert die Outbox ab", () => {
    expect(migration).toContain("add column if not exists environment text not null default 'test'")
    expect(migration).toContain("check (environment in ('test', 'production'))")
    expect(migration).toContain("create or replace function acq.letters_check_environment")
    expect(migration).toContain("security definer set search_path = ''")
    expect(migration).toContain("errcode = '22023'")
    expect(migration).toContain("revoke all on function acq.letters_check_environment() from public, anon, authenticated")
    expect(migration).toContain("drop trigger if exists letters_check_environment on acq.letters")
    expect(migration).toContain("before insert or update of environment, campaign on acq.letters")
  })
})
