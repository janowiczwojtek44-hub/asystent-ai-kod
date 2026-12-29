begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
grant select on fx to authenticated, service_role;
-- Liczymy tylko firmy z tego testu, więc zgody zapisane wcześniej w bazie na chwilę wyłączamy (całość cofa rollback).
update public.booking_settings set share_stats=false where share_stats;
update public.system_feature_flags set enabled=true where feature_key='google_calendar';

create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from fx where label=target),true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from fx where label=target),'role','authenticated')::text,true);
end $$;
create function pg_temp.act_as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claim.role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
end $$;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;

-- total terminów, z czego missed to nieobecności. asked: czy proszono o zaliczkę.
create function pg_temp.terms(target text, total integer, missed integer, asked boolean, ago interval default '30 days', state text default 'done') returns void language sql as $$
  insert into public.visits(organization_id,kind,status,title,starts_at,ends_at,source,deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on)
  select pg_temp.org(target),'visit',case when i<=missed then 'no_show' else state end,'Test',now()-ago-make_interval(mins=>i*10),now()-ago-make_interval(mins=>i*10-5),'manual',
    case when asked then 5000 end,case when asked then 'zaliczka' end,case when asked then now()-ago-interval '9 days' end,case when asked then (now()-ago)::date end
  from generate_series(1,total) i $$;
create function pg_temp.firm(target text, trade_key text, agrees boolean default true) returns void language plpgsql as $$
declare person uuid := gen_random_uuid(); firm_id uuid;
begin
  insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
  values(person,'authenticated','authenticated','effect-'||target||'-'||person::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
  select m.organization_id into firm_id from public.organization_members m where m.user_id=person;
  insert into fx values(target,person,firm_id);
  insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by) values(firm_id,'google_calendar',true,now()-interval '1 day',null,person)
    on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
  insert into public.booking_settings(organization_id,trade,mode,share_stats) values(firm_id,trade_key,'visits',agrees);
end $$;
-- „6:4% / 7:12% lower”: wynik branży w jednej linijce.
create function pg_temp.effect(trade_key text) returns text language sql as $$
  select coalesce((select format('%s:%s%% / %s:%s%% %s',firms_with,percent_with,firms_without,percent_without,verdict) from asystent_private.deposit_effect(trade_key)),'nic') $$;

select plan(35);

-- Uprawnienia: wizyty wielu firm czyta tylko funkcja prywatna, a do niej nie ma wstępu nikt z zewnątrz.
select ok(not has_function_privilege('anon','asystent_private.deposit_effect(text)','execute') and not has_function_privilege('authenticated','asystent_private.deposit_effect(text)','execute')
  and not has_function_privilege('service_role','asystent_private.deposit_effect(text)','execute'),'nobody outside can call the cross-company function');
select ok(has_function_privilege('authenticated','public.deposit_effect(uuid)','execute') and not has_function_privilege('anon','public.deposit_effect(uuid)','execute'),'the owner function needs a signed-in person');
select ok(has_function_privilege('service_role','public.get_system_admin_deposit_effect(uuid)','execute') and not has_function_privilege('authenticated','public.get_system_admin_deposit_effect(uuid)','execute')
  and not has_function_privilege('anon','public.get_system_admin_deposit_effect(uuid)','execute'),'the administrator function is for the server only');
select is((select column_default from information_schema.columns where table_schema='public' and table_name='booking_settings' and column_name='share_stats'),'false','taking part is off by default');

-- Zgoda: kto i kiedy, wpisane przez bazę.
select pg_temp.firm('consent','groomer',false);
select is((select format('%s %s %s',share_stats,share_stats_changed_at is null,share_stats_changed_by is null) from public.booking_settings where organization_id=pg_temp.org('consent')),'f t t','a new company takes no part and has no decision recorded');
select pg_temp.act_as('consent');
set local role authenticated;
update public.booking_settings set share_stats=true, share_stats_changed_at='2020-01-01', share_stats_changed_by=gen_random_uuid() where organization_id=pg_temp.org('consent');
reset role;
select ok((select share_stats and share_stats_changed_at=now() and share_stats_changed_by=(select user_id from fx where label='consent') from public.booking_settings where organization_id=pg_temp.org('consent')),'the database records who agreed and when');
set local role authenticated;
update public.booking_settings set share_stats_changed_at='2020-01-01', share_stats_changed_by=null, intro='Zapraszamy' where organization_id=pg_temp.org('consent');
reset role;
select ok((select intro='Zapraszamy' and share_stats_changed_at=now() and share_stats_changed_by=(select user_id from fx where label='consent') from public.booking_settings where organization_id=pg_temp.org('consent')),'the record cannot be changed or erased');

-- Druga osoba w firmie: jako administrator może wycofać zgodę (i to ona jest zapisana), jako zwykły pracownik nie zdecyduje o niczym.
insert into fx(label,user_id,organization_id) select 'worker',gen_random_uuid(),pg_temp.org('consent');
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
  select user_id,'authenticated','authenticated','effect-worker-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx where label='worker';
delete from public.organization_members where user_id=(select user_id from fx where label='worker');
insert into public.organization_members(organization_id,user_id,role) select organization_id,user_id,'admin' from fx where label='worker';
select pg_temp.act_as('worker');
set local role authenticated;
update public.booking_settings set share_stats=false where organization_id=pg_temp.org('consent');
reset role;
select ok((select not share_stats and share_stats_changed_at=now() and share_stats_changed_by=(select user_id from fx where label='worker') from public.booking_settings where organization_id=pg_temp.org('consent')),'withdrawing is recorded as well, with the person who did it');
update public.organization_members set role='member' where user_id=(select user_id from fx where label='worker');
set local role authenticated;
update public.booking_settings set share_stats=true where organization_id=pg_temp.org('consent');
reset role;
select is((select share_stats from public.booking_settings where organization_id=pg_temp.org('consent')),false,'a team member cannot agree for the owner');

-- 5 firm z zaliczką i 5 bez niej. Do piątej w każdej grupie wyniku nie ma.
select pg_temp.firm('with'||i,'groomer'), pg_temp.firm('without'||i,'groomer') from generate_series(1,4) i;
select pg_temp.terms('with'||i,50,1+i%2,true), pg_temp.terms('without'||i,50,5+i%3,false) from generate_series(1,4) i;
select is(pg_temp.effect('groomer'),'nic','four companies on each side give nothing');
select pg_temp.firm('without5','groomer');
select pg_temp.terms('without5',50,6,false);
select is(pg_temp.effect('groomer'),'nic','five on one side only still give nothing');
select pg_temp.firm('with5','groomer');
select pg_temp.terms('with5',19,1,true);
select is(pg_temp.effect('groomer'),'nic','a company with fewer than 20 bookings does not count towards the five');
select pg_temp.terms('with5',31,1,true);
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','five on each side give one shared result');

-- Kto się nie liczy.
select pg_temp.firm('refuses','groomer',false);
select pg_temp.terms('refuses',500,500,true);
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','a company that did not agree changes nothing');
select pg_temp.firm('unmarked','groomer');
select pg_temp.terms('unmarked',200,0,true);
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','a company that never marks an absence is left out');
select pg_temp.terms('with1',300,300,true,'13 months');
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','bookings older than a year are left out');
select pg_temp.terms('with1',100,0,true,'20 days','cancelled');
select pg_temp.terms('with1',100,0,true,'-20 days','booked');
select pg_temp.terms('with1',100,0,true,'20 days','pending');
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','cancelled, future and unconfirmed bookings are left out');
insert into public.visits(organization_id,kind,status,title,starts_at,ends_at,source) select pg_temp.org('without1'),'block','done','Urlop',now()-interval '10 days'-make_interval(mins=>i*10),now()-interval '10 days'-make_interval(mins=>i*10-5),'manual' from generate_series(1,400) i;
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','blocked time is not a booking');
select is(pg_temp.effect('fryzjer'),'nic','another trade has its own result');
select is((select count(*)::integer from asystent_private.deposit_effect()),1,'only trades with enough companies are listed');

-- Termin, który minął bez oznaczenia, to termin odbyty (jak w Statystykach).
savepoint before_unmarked_past;
update public.visits set status='booked' where status='done' and organization_id=pg_temp.org('without1') and kind='visit';
select is(pg_temp.effect('groomer'),'5:3% / 5:12% lower','a past booking without a mark counts as kept');
rollback to before_unmarked_past;

-- Jedna wielka firma nie jest całym wynikiem: 5 firm, każda waży tyle samo.
savepoint before_giant;
select pg_temp.terms('without1',5000,5000,false,'60 days');
select is(pg_temp.effect('groomer'),'5:3% / 5:29% unclear','a giant weighs as much as any other company, and one odd company is no proof');
rollback to before_giant;

-- Różnica, która może być przypadkiem, nie dostaje werdyktu.
savepoint before_close;
delete from public.visits where organization_id in (select organization_id from fx where label like 'without_');
select pg_temp.terms('without'||i,50,(array[0,1,2,3,5])[i],false) from generate_series(1,5) i;
select is(pg_temp.effect('groomer'),'nic','a company that has no absences left falls out and the result disappears');
update public.visits set status='no_show' where id=(select id from public.visits where organization_id=pg_temp.org('without1') and status='done' and kind='visit' limit 1);
select is(pg_temp.effect('groomer'),'5:3% / 5:5% unclear','a small difference is not called an effect');
rollback to before_close;

-- „3% i 3%” nie może udawać różnicy tylko dlatego, że po przecinku jest co innego.
savepoint before_equal;
delete from public.visits where organization_id in (select organization_id from fx where label like 'with_' or label like 'without_');
select pg_temp.terms('with'||i,38,1,true), pg_temp.terms('without'||i,30,1,false) from generate_series(1,5) i;
select is(pg_temp.effect('groomer'),'5:3% / 5:3% unclear','two equal figures are never called a difference');
rollback to before_equal;

-- Odwrotny wynik też mówimy wprost.
savepoint before_higher;
update public.visits set deposit_asked_at=case when deposit_gr is null then now()-interval '40 days' end, deposit_kind=case when deposit_gr is null then 'zaliczka' end,
  deposit_due_on=case when deposit_gr is null then current_date-30 end, deposit_gr=case when deposit_gr is null then 5000 end
  where organization_id in (select organization_id from fx where label like 'with%') and kind='visit' and status in ('done','no_show') and starts_at>now()-interval '12 months';
select is(pg_temp.effect('groomer'),'5:12% / 5:3% higher','the opposite result is reported just as plainly');
rollback to before_higher;

-- Firma z wyłączonym dostępem i firma, która się wycofała, znikają od razu.
savepoint before_blocked;
insert into public.organization_access(organization_id,enabled,updated_by) values(pg_temp.org('with1'),false,(select user_id from fx where label='with1')) on conflict (organization_id) do update set enabled=false;
select is(pg_temp.effect('groomer'),'nic','a company without access is no longer counted');
rollback to before_blocked;
savepoint before_withdrawal;
update public.booking_settings set share_stats=false where organization_id=pg_temp.org('with1');
select is(pg_temp.effect('groomer'),'nic','withdrawing takes the company out at once');
rollback to before_withdrawal;

-- „Inna działalność” to nie branża: porównanie nic by nie znaczyło.
savepoint before_other;
update public.booking_settings set trade='inna' where share_stats;
select is((select count(*)::integer from asystent_private.deposit_effect()),0,'unnamed trades are never compared');
rollback to before_other;

-- Firma widzi wynik swojej branży tylko wtedy, gdy sama bierze udział.
select pg_temp.act_as('with1');
set local role authenticated;
select is((select format('%s %s %s %s %s',firms_with,percent_with,firms_without,percent_without,verdict) from public.deposit_effect(pg_temp.org('with1'))),'5 3 5 12 lower','a company that takes part sees the shared result');
select is((select count(*)::integer from public.deposit_effect(pg_temp.org('with2'))),0,'nobody can ask in the name of another company');
reset role;
select pg_temp.act_as('refuses');
set local role authenticated;
select is((select count(*)::integer from public.deposit_effect(pg_temp.org('refuses'))),0,'a company that does not take part sees nothing');
reset role;
update public.booking_settings set share_stats=true where organization_id=pg_temp.org('consent');
select pg_temp.act_as('worker');
set local role authenticated;
select is((select count(*)::integer from public.deposit_effect(pg_temp.org('consent'))),0,'a team member without the right to manage the calendar sees nothing');
reset role;

-- Panel administratora systemu.
select pg_temp.act_as_server();
select is(pg_temp.state(format('select * from public.get_system_admin_deposit_effect(%L)',(select user_id from fx where label='with1'))),'42501','an ordinary user is not a system administrator');
insert into public.system_admins(user_id) select user_id from fx where label='without1' on conflict do nothing;
select is((select string_agg(format('%s:%s:%s',trade,agreed,coalesce(verdict,'za mało')),', ' order by trade) from public.get_system_admin_deposit_effect((select user_id from fx where label='without1'))),'groomer:12:lower','the administrator sees how many companies take part and the shared result');

select * from finish();
rollback;
