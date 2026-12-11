-- letterflow: Row Level Security auf allen Tabellen im Schema acq (Absicherung in der Tiefe).
-- Voraussetzung: business-os 20261120110000_acq_pipeline_core.sql (Schema acq, Rolle bos_automation).
--
-- Heute hat keine API-Rolle (anon, authenticated, service_role) USAGE auf acq; Zugriff haben nur bos_automation
-- (App-Login) und der Eigentümer postgres. Diese Migration ändert den wirksamen Zugriff nicht: Die Policies lassen
-- bos_automation alles zu, was die bestehenden GRANTs erlauben. Die GRANTs bleiben die eigentliche Grenze (z. B. kein
-- UPDATE auf acq.leads, Zustände nur über acq.transition). Security-definer-Funktionen gehören postgres und umgehen RLS
-- als Eigentümer, ebenso der Migrationslauf (postgres). Wird acq je über die Data API freigegeben oder eine Rolle zu
-- breit berechtigt, sperrt RLS standardmäßig.
-- Betroffen sind heute: campaigns, events, evidence, integrations, landing_inquiries, leads, letters, proposals,
-- suppression (letter_pdfs, chain_runs, interest_balancings haben RLS schon).

do $$
declare
  t text;
begin
  -- Alle Tabellen in acq, die noch kein RLS haben (die Buchführung des Migrationslaufs gesondert, siehe unten).
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'acq' and c.relkind in ('r', 'p') and not c.relrowsecurity
      and c.relname <> 'letterflow_migrations'
    order by c.relname
  loop
    execute format('alter table acq.%I enable row level security', t);
    execute format('revoke all on acq.%I from public, anon, authenticated', t);
    execute format('drop policy if exists %I on acq.%I', t || '_bos_automation', t);
    execute format(
      'create policy %I on acq.%I for all to bos_automation using (true) with check (true)',
      t || '_bos_automation', t
    );
  end loop;

  -- Buchführung des Migrationslaufs: nur postgres (Eigentümer), keine Policy nötig.
  if to_regclass('acq.letterflow_migrations') is not null then
    alter table acq.letterflow_migrations enable row level security;
    revoke all on acq.letterflow_migrations from public, anon, authenticated;
  end if;
end
$$;
