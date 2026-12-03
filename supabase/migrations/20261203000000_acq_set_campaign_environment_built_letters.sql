-- letterflow: Umstellung Test → Echt sperren, solange gebaute Briefe mit Test-Schlüssel warten (Teil von #60).
-- Briefe einer Testkampagne tragen den Seitenschlüssel „test“. Ein Lead in letter_ready oder letter_approved
-- würde nach der Umstellung mit diesem Schlüssel als Echtbrief in die Outbox gehen, und echte Aufrufe zählten als Test.
-- Deshalb verlangt die Umstellung auf 'production', dass kein Lead der Kampagne in einem dieser Zustände ist.
-- Ersetzt die Funktion aus 20261130150000_acq_set_campaign_environment.sql; Signatur und Rechte bleiben gleich.

create or replace function acq.set_campaign_environment(p_campaign_key text, p_environment text, p_actor text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_campaign_id uuid;
  v_current text;
begin
  if p_environment is null or p_environment not in ('test', 'production') then
    raise exception 'environment must be test or production' using errcode = '22023';
  end if;
  if p_actor is null or p_actor !~ '^human:.+' then
    raise exception 'only a person (human:<name>) may change the environment of a campaign' using errcode = '42501';
  end if;

  select c.id, c.environment into v_campaign_id, v_current from acq.campaigns c where c.key = p_campaign_key for update;
  if not found then
    raise exception 'campaign % not found', p_campaign_key using errcode = 'P0002';
  end if;
  if v_current = p_environment then
    return v_current;
  end if;

  if v_current = 'production' and p_environment = 'test' and exists (
    select 1 from acq.letters l where l.campaign = p_campaign_key
  ) then
    raise exception 'campaign % already has letters in the outbox and cannot go back to test', p_campaign_key
      using errcode = '55000';
  end if;

  if v_current = 'test' and p_environment = 'production' and exists (
    select 1 from acq.leads l where l.campaign_id = v_campaign_id and l.state in ('letter_ready', 'letter_approved')
  ) then
    raise exception 'campaign % has letters built with test keys (letter_ready or letter_approved)', p_campaign_key
      using errcode = '55006';
  end if;

  update acq.campaigns set environment = p_environment where key = p_campaign_key;
  return p_environment;
end $$;

revoke all on function acq.set_campaign_environment(text, text, text) from public, anon, authenticated;
grant execute on function acq.set_campaign_environment(text, text, text) to bos_automation;
