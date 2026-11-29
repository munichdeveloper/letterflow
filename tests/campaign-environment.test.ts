import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"

// Aufgezeichnete Abfragen statt Datenbank: Text der Vorlage und Parameter.
const calls: { text: string; values: unknown[] }[] = []
vi.mock("server-only", () => ({}))
vi.mock("@/lib/server/db", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join("$"), values })
    return Promise.resolve([{ key: "beispiel-gmbh" }])
  }
  sql.json = (value: unknown) => value
  sql.unsafe = (value: string) => value
  return { db: () => sql }
})

import type { CampaignRow } from "@/lib/acq/store"
import type { CampaignInput } from "@/lib/campaigns"
import { toPublicCampaign, type CampaignRow as McpCampaignRow } from "@/lib/mcp/tools"
import { createCampaign, updateCampaign, type CampaignSummary } from "@/lib/server/queries"

const migration = readFileSync("supabase/migrations/20261128200000_acq_campaign_environment.sql", "utf8")

const INPUT = {
  key: "beispiel-gmbh",
  title: "Beispiel GmbH",
  offer: "dsb",
  segment: "Erfundene Firmen am Musterweg 1",
  letter: { sender: "Beispiel GmbH, Musterweg 1" },
  status: "active",
} as unknown as CampaignInput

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
    expect(calls[0].text).toContain("'test')")
    expect(calls[0].values).not.toContain("production")
  })

  it("updateCampaign ändert die Umgebung nicht", async () => {
    calls.length = 0
    await expect(updateCampaign("beispiel-gmbh", INPUT)).resolves.toBe("beispiel-gmbh")
    expect(calls).toHaveLength(1)
    expect(calls[0].text).toContain("update acq.campaigns set")
    expect(calls[0].text).not.toContain("environment")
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
