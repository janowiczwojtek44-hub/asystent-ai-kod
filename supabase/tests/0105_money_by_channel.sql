begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','channels-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
delete from public.organization_members where user_id=(select user_id from fx where label='member_a');
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='member_a';
update fx set organization_id=(select organization_id from fx where label='owner_a') where label='member_a';
update public.system_feature_flags set enabled=true where feature_key='google_calendar';
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select organization_id,'google_calendar',true,now()-interval '1 day',null,user_id from fx where label in ('owner_a','owner_b')
on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
insert into public.business_profiles(organization_id,business_name) select organization_id,'Firma '||label from fx where label in ('owner_a','owner_b') on conflict (organization_id) do nothing;
grant select on fx to authenticated, service_role;

create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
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
create function pg_temp.rid(n integer) returns uuid language sql as $$ select ('00000000-0000-4000-9105-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.insert_state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;
-- „instagram_dm 2x 300, gmail 1x 50”: wynik w jednej linijce.
create function pg_temp.money(target text) returns text language sql as $$
  select string_agg(format('%s %sx %s',channel,visits,revenue_gr),', ' order by revenue_gr desc, visits desc, channel) from public.visits_by_channel(pg_temp.org(target),now()-interval '30 days',now()+interval '30 days') $$;

select plan(16);

select ok(not has_function_privilege('anon','public.visits_by_channel(uuid,timestamptz,timestamptz)','execute') and has_function_privilege('authenticated','public.visits_by_channel(uuid,timestamptz,timestamptz)','execute'),'only signed-in people can ask');
select ok(not has_function_privilege('authenticated','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('anon','public.book_visit_online(uuid,jsonb)','execute') and has_function_privilege('service_role','public.book_visit_online(uuid,jsonb)','execute'),'online booking still belongs to the server');
select is((select prosecdef from pg_proc where proname='visits_by_channel'),false,'the summary obeys row level security');

insert into public.booking_settings(organization_id,trade,mode,online_enabled,slug,auto_confirm) values
  (pg_temp.org('owner_a'),'fryzjer','visits',true,'kanaly-a-0105',true),(pg_temp.org('owner_b'),'fryzjer','visits',true,'kanaly-b-0105',true);
insert into public.booking_services(id,organization_id,name,duration_min,price_gr,online,is_active) values(pg_temp.rid(1),pg_temp.org('owner_a'),'Strzyżenie',60,8000,true,true);
insert into public.inbox_cases(id,organization_id,channel,source_message_id) values
  (pg_temp.rid(11),pg_temp.org('owner_a'),'instagram_dm','channels-11'),
  (pg_temp.rid(12),pg_temp.org('owner_a'),'gmail','channels-12'),
  (pg_temp.rid(13),pg_temp.org('owner_b'),'messenger','channels-13');
insert into public.quotes(id,organization_id,number,channel,status,inbox_case_id) values
  (pg_temp.rid(21),pg_temp.org('owner_a'),'T/1','gmail','zaakceptowana',pg_temp.rid(12)),
  (pg_temp.rid(22),pg_temp.org('owner_a'),'T/2','whatsapp','zaakceptowana',null),
  (pg_temp.rid(23),pg_temp.org('owner_a'),'T/3','manual','zaakceptowana',null);

create function pg_temp.visit(n integer, target text, status text, price integer, source text, days numeric, case_id uuid default null, quote uuid default null, origin text default null, kind text default 'visit') returns void language sql as $$
  insert into public.visits(id,organization_id,kind,status,title,starts_at,ends_at,price_gr,source,inbox_case_id,quote_id,came_from)
  values(pg_temp.rid(n),pg_temp.org(target),kind,status,'Test',now()+make_interval(hours => (days*24)::integer),now()+make_interval(hours => (days*24)::integer+1),price,source,case_id,quote,origin) $$;

select is(pg_temp.money('owner_a'),null,'nothing happened yet');
select pg_temp.visit(31,'owner_a','done',10050,'inbox',-3,pg_temp.rid(11));
select pg_temp.visit(32,'owner_a','booked',20000,'series',-2,pg_temp.rid(11));
select pg_temp.visit(33,'owner_a','done',5000,'manual',-4,null,pg_temp.rid(21));
select pg_temp.visit(34,'owner_a','confirmed',7000,'manual',-5,null,pg_temp.rid(22));
select pg_temp.visit(35,'owner_a','done',1000,'manual',-6,null,pg_temp.rid(23));
select pg_temp.visit(36,'owner_a','done',9000,'online',-7,null,null,'instagram');
select pg_temp.visit(37,'owner_a','done',null,'online',-8);
select is(pg_temp.money('owner_a'),'instagram_dm 2x 30050, instagram 1x 9000, whatsapp 1x 7000, gmail 1x 5000, manual 1x 1000, online 1x 0','every finished visit has one origin and grosze are not lost');

select pg_temp.visit(41,'owner_a','no_show',99900,'inbox',-3,pg_temp.rid(11));
select pg_temp.visit(42,'owner_a','cancelled',99900,'inbox',-3,pg_temp.rid(11));
select pg_temp.visit(43,'owner_a','booked',99900,'inbox',3,pg_temp.rid(11));
select pg_temp.visit(44,'owner_a','pending',99900,'online',-1,null,null,'facebook');
select pg_temp.visit(45,'owner_a','booked',null,'manual',-1,null,null,null,'block');
select pg_temp.visit(46,'owner_a','done',99900,'inbox',-40,pg_temp.rid(11));
select is(pg_temp.money('owner_a'),'instagram_dm 2x 30050, instagram 1x 9000, whatsapp 1x 7000, gmail 1x 5000, manual 1x 1000, online 1x 0','missed, cancelled, future, unconfirmed and older visits bring no money');
select is((select sum(revenue_gr)::bigint from public.visits_by_channel(pg_temp.org('owner_a'),now()-interval '30 days',now()+interval '30 days')),
  (public.visits_summary(pg_temp.org('owner_a'),now()-interval '30 days',now()+interval '30 days')->>'revenue_gr')::bigint,'channels add up to the revenue shown above them');

-- Oferta skasowana razem z rozmową: wizyta zostaje i nadal się liczy.
select pg_temp.visit(51,'owner_b','done',4000,'inbox',-2,pg_temp.rid(13));
select is(pg_temp.money('owner_b'),'messenger 1x 4000','another company has its own numbers');

select pg_temp.act_as('owner_b');
set local role authenticated;
select is(pg_temp.money('owner_a'),null,'an owner cannot read another company');
select is(pg_temp.money('owner_b'),'messenger 1x 4000','but reads their own');
reset role;
select pg_temp.act_as('member_a');
set local role authenticated;
select ok(pg_temp.money('owner_a') like 'instagram_dm 2x 30050,%','an employee sees the same numbers as in the calendar');
reset role;

-- ------------------------------------------------------------ skąd klient otworzył link
select pg_temp.act_as_server();
set local role service_role;
create temp table booked as select days, public.book_visit_online(pg_temp.org('owner_a'),jsonb_build_object('kind','visit','service_id',pg_temp.rid(1),'starts_at',date_trunc('hour',now())+make_interval(days => days),'ends_at',date_trunc('hour',now())+make_interval(days => days, hours => 1),
    'candidates','[]'::jsonb,'name','Ola Test','phone','+486001002'||days,'came_from',origin)) as answer
  from (values (12,'instagram'),(13,'<script>'),(14,null),(15,'')) t(days,origin);
select is((select count(*) from booked where (answer->>'ok')::boolean),4::bigint,'an unknown origin never blocks a booking');
select is((select string_agg(coalesce(v.came_from,'-'),' ' order by b.days) from booked b join public.visits v on v.id=(b.answer->>'id')::uuid),'instagram - - -','only a plain channel name is kept');
reset role;
select is(pg_temp.insert_state(format('update public.visits set came_from=%L where id=%L','Instagram DM',pg_temp.rid(31))),'23514','the table refuses anything else');

delete from public.inbox_cases where id=pg_temp.rid(13);
select is(pg_temp.money('owner_b'),'manual 1x 4000','a deleted conversation leaves the visit and its price');
select is((select count(*) from pg_policies where schemaname='public' and tablename='visits'),4::bigint,'policies on visits are untouched');

select * from finish();
rollback;
