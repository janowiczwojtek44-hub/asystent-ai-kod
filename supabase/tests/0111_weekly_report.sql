begin;
set local search_path=public,extensions,pg_temp;
-- Raporty innych firm z tej samej bazy nie mogą wejść w drogę; na końcu wszystko się cofa.
update public.business_profiles set weekly_report=false;
create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid()),('owner_c',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','raport-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='member_a';
create function pg_temp.org(who text) returns uuid language sql as $$ select organization_id from fx where label=who $$;

-- Zegar testowy: poniedziałek 28 grudnia 2026, 7:30 czasu polskiego.
create table public.test_now(at timestamptz not null); insert into public.test_now values('2026-12-28 07:30+01');
create function public.test_clock() returns timestamptz language sql stable as $$ select at from public.test_now $$;
grant select on public.test_now to public;
do $$ declare item text; begin
  foreach item in array array['public.claim_weekly_reports(integer)','public.visits_summary(uuid,timestamptz,timestamptz)','public.visits_by_channel(uuid,timestamptz,timestamptz)'] loop
    execute replace(pg_get_functiondef(item::regprocedure),'now()','public.test_clock()');
  end loop;
end $$;

insert into public.organization_integrations(organization_id,provider,connection_status) select organization_id,'google_gmail','connected' from fx where label in ('owner_a','owner_b');
insert into public.booking_settings(organization_id,slug,trade,mode,notify_email) select organization_id,'raport-'||left(organization_id::text,8),'fryzjer','visits','szef@salon.test' from fx where label='owner_a';
update public.business_profiles set business_name='Salon A' where organization_id=pg_temp.org('owner_a');
insert into public.business_hours(organization_id,weekday,is_open,opens_at,closes_at) select pg_temp.org('owner_a'),d,true,'09:00','17:00' from generate_series(1,5) d on conflict (organization_id,weekday) do update set is_open=true,opens_at='09:00',closes_at='17:00';

insert into public.inbox_cases(id,organization_id,channel,source_message_id,sender,message_body,reply_status,ai_draft)
select ('00000000-0000-4000-9111-00000000000'||n)::uuid,pg_temp.org('owner_a'),ch,'raport-'||n,who,'Dzień dobry','sent',draft
from (values(1,'instagram_dm','Ola <1>','60 zł'),(2,'instagram_dm','ola <1>','70 zł'),(3,'gmail','Iza <iza@test.invalid>',null),(4,'gmail','Ewa <ewa@test.invalid>','x')) x(n,ch,who,draft);
insert into public.inbox_case_history(organization_id,case_id,event_type,details,created_at)
select pg_temp.org('owner_a'),('00000000-0000-4000-9111-00000000000'||n)::uuid,kind,details::jsonb,at::timestamptz
from (values(1,'reply_sent','{"automated":true}','2026-12-21 00:00+01'),(2,'reply_sent','{"automated":false}','2026-12-23 12:00+01'),(3,'reply_sent','{}','2026-12-27 23:59+01'),(4,'reply_sent','{}','2026-12-28 00:00+01'),(4,'reply_drafted','{}','2026-12-22 10:00+01')) x(n,kind,details,at);
insert into public.visits(organization_id,kind,status,title,starts_at,ends_at,price_gr,source,created_at,inbox_case_id)
select pg_temp.org('owner_a'),'visit',st,'Strzyżenie',s::timestamptz,s::timestamptz+interval '1 hour',price,src,c::timestamptz,box::uuid
from (values('booked','2026-12-22 10:00+01',6000,'online','2026-12-21 20:00+01','00000000-0000-4000-9111-000000000001'),('done','2026-12-23 11:00+01',8000,'online','2026-12-22 10:00+01',null),
  ('cancelled','2026-12-23 12:00+01',9000,'manual','2026-12-22 10:00+01',null),('booked','2026-12-29 10:00+01',5000,'online','2026-12-27 12:00+01',null),('done','2026-12-18 10:00+01',7000,'online','2026-12-17 20:00+01',null)) x(st,s,price,src,c,box);
insert into public.visit_openings(organization_id,cause,starts_at,ends_at,status,taken_at,recovered_gr)
select pg_temp.org('owner_a'),'cancelled',s::timestamptz,s::timestamptz+interval '1 hour','taken',t::timestamptz,gr from (values('2026-12-24 10:00+01','2026-12-23 09:00+01',18000),('2026-12-17 10:00+01','2026-12-16 09:00+01',5000)) x(s,t,gr);
create temp table out(n int,r jsonb);
grant select on fx to authenticated;

select plan(23);
select is((select weekly_report from public.business_profiles where organization_id=pg_temp.org('owner_a')),true,'a new company gets the report');
update public.business_profiles set weekly_report=false;
select throws_ok('select * from public.claim_weekly_reports(5)','42501',null,'only the server may collect reports');
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select is((select count(*) from public.claim_weekly_reports(5)),0::bigint,'nobody who did not turn it on gets a report');
update public.business_profiles set weekly_report=true where organization_id in (select organization_id from fx);

update public.test_now set at='2026-12-28 06:59+01'; select is((select count(*) from public.claim_weekly_reports(5)),0::bigint,'not before seven');
update public.test_now set at='2026-12-28 10:00+01'; select is((select count(*) from public.claim_weekly_reports(5)),0::bigint,'not after ten');
update public.test_now set at='2026-12-29 07:30+01'; select is((select count(*) from public.claim_weekly_reports(5)),0::bigint,'not on Tuesday');
update public.test_now set at='2026-12-28 07:30+01';
insert into out select 1,x from public.claim_weekly_reports(5) x;
select is((select count(*) from out),2::bigint,'two companies with a mailbox, the third one has none');
create function pg_temp.a() returns jsonb language sql as $$ select r from out where r->>'organization_id'=pg_temp.org('owner_a')::text $$;
select is(pg_temp.a()->>'from','2026-12-21','the week starts last Monday');
select is(pg_temp.a()->'replies','{"people":2,"written":2,"automated":1}'::jsonb,'two people got a reply; the same person twice counts once, next Monday does not count');
select is((pg_temp.a()->'visits'->>'online')||'|'||(pg_temp.a()->'visits'->>'after_hours'),'3|2','three online bookings, two of them after hours');
select is((pg_temp.a()->'visits'->>'done')||'|'||(pg_temp.a()->'visits'->>'revenue_gr'),'2|14000','two finished visits, a cancelled one is not income');
select ok(pg_temp.a()->'channels' @> '[{"channel":"instagram_dm","visits":1,"revenue_gr":6000}]'::jsonb,'Instagram brought 60 zł');
select is(pg_temp.a()->'recovered','{"count":1,"gr":18000}'::jsonb,'recovered this week only');
select is(pg_temp.a()->>'to','szef@salon.test','to the address for notifications');
select is((pg_temp.a()->>'channel')||'|'||(pg_temp.a()->>'business')||'|'||(pg_temp.a()->>'has_hours'),'gmail|Salon A|true','from the mailbox of the company');
select is(pg_temp.a()->>'actor',(select user_id::text from fx where label='owner_a'),'the owner is the author');
select ok((select r->>'to' from out where r->>'organization_id'=pg_temp.org('owner_b')::text) like 'raport-owner_b-%@test.invalid','without other addresses: the login of the owner');
select is((select count(*) from public.claim_weekly_reports(5)),0::bigint,'the second run finds nothing');
update public.test_now set at='2027-01-04 08:00+01'; select is((select count(*) from public.claim_weekly_reports(1)),1::bigint,'next Monday starts again, in batches');

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from fx where label='member_a'),'role','authenticated')::text,true);
update public.business_profiles set weekly_report=false where organization_id=pg_temp.org('owner_a');
select is((select weekly_report from public.business_profiles where organization_id=pg_temp.org('owner_a')),true,'an employee cannot turn it off');
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from fx where label='owner_a'),'role','authenticated')::text,true);
update public.business_profiles set weekly_report=false where organization_id in (select organization_id from fx);
select is((select weekly_report from public.business_profiles where organization_id=pg_temp.org('owner_a')),false,'the owner can');
select throws_ok('update public.business_profiles set weekly_report_on=null','42501',null,'the date of sending belongs to the server');
reset role;
select is((select weekly_report from public.business_profiles where organization_id=pg_temp.org('owner_b')),true,'another company stays untouched');
select * from finish();
rollback;
