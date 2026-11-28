import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type { CampaignRow } from "@/lib/acq/store"
import { toPublicCampaign, type CampaignRow as McpCampaignRow } from "@/lib/mcp/tools"

const sql = readFileSync("supabase/migrations/20261128200000_acq_campaign_environment.sql", "utf8")

describe("Kampagnen-Umgebung", () => {
  it("Typen tragen die Umgebung", () => {
    const row: CampaignRow = { id: "c1", key: "beispiel", title: "Beispiel GmbH", offer: "dsb", segment: "Musterweg 1", letter: {}, interest_balancing_ref: null, status: "active", environment: "test" }
    const mcp: McpCampaignRow = { key: row.key, title: row.title, offer: row.offer, segment: row.segment, status: row.status, environment: "production", counts: {} }
    expect(row.environment).toBe("test")
    expect(toPublicCampaign(mcp).key).toBe("beispiel")
  })

  it("Migration ist idempotent und sichert die Outbox ab", () => {
    expect(sql).toContain("add column if not exists environment text not null default 'test'")
    expect(sql).toContain("check (environment in ('test', 'production'))")
    expect(sql).toContain("create or replace function acq.letters_check_environment")
    expect(sql).toContain("security definer set search_path = ''")
    expect(sql).toContain("errcode = '22023'")
    expect(sql).toContain("revoke all on function acq.letters_check_environment() from public, anon, authenticated")
    expect(sql).toContain("drop trigger if exists letters_check_environment on acq.letters")
    expect(sql).toContain("before insert or update of environment on acq.letters")
  })
})
