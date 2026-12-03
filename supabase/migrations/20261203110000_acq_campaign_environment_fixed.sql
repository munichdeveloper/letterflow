-- letterflow: Umgebung einer Kampagne ist fest (Teil von #60).
-- Test- und Echtbetrieb bleiben streng getrennt: Die Umgebung wird beim Anlegen gesetzt und lässt sich danach
-- nicht mehr ändern, auch nicht durch einen Menschen. Wer echt versenden will, legt eine neue Echtkampagne an.
-- Die Umstell-Funktion aus 20261130150000/20261203000000 entfällt.

drop function if exists acq.set_campaign_environment(text, text, text);

create or replace function acq.campaigns_environment_fixed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.environment is distinct from old.environment then
    raise exception 'the environment of campaign % is fixed and cannot change', old.key using errcode = '55000';
  end if;
  return new;
end $$;
revoke all on function acq.campaigns_environment_fixed() from public, anon, authenticated;

drop trigger if exists campaigns_environment_fixed on acq.campaigns;
create trigger campaigns_environment_fixed
  before update of environment on acq.campaigns
  for each row execute function acq.campaigns_environment_fixed();
