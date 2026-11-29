-- letterflow: Umgebungsmarker an Kampagnen (Teil von #60).
-- Jede Kampagne gehört genau einer Umgebung an. Bestehende Kampagnen werden 'test', weil bisher alle Läufe
-- nur gegen Pingen Staging liefen. Die Datenbank verhindert, dass für eine Testkampagne ein Brief in der
-- Outbox-Umgebung 'production' angelegt wird. Der Trigger prüft auch, wenn ein Brief einer anderen Kampagne zugeordnet wird.

alter table acq.campaigns add column if not exists environment text not null default 'test';
alter table acq.campaigns drop constraint if exists campaigns_environment_check;
alter table acq.campaigns add constraint campaigns_environment_check check (environment in ('test', 'production'));

create or replace function acq.letters_check_environment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.environment = 'production' and not exists (
    select 1 from acq.campaigns c where c.key = new.campaign and c.environment = 'production'
  ) then
    raise exception 'letters in environment production require a production campaign' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function acq.letters_check_environment() from public, anon, authenticated;

drop trigger if exists letters_check_environment on acq.letters;
create trigger letters_check_environment
  before insert or update of environment, campaign on acq.letters
  for each row execute function acq.letters_check_environment();
