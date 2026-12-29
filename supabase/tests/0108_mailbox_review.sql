begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('staff_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','review-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='staff_a';
grant select on fx to authenticated, service_role;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from fx where label=target),true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from fx where label=target),'role','authenticated')::text,true);
end $$;
create function pg_temp.state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;

select plan(27);

set local role service_role;
insert into public.mailbox_reviews(organization_id,channel,people,answered,waiting,listed,pending_ids) values
 (pg_temp.org('owner_a'),'imap_email',41,35,6,6,array['7:1','7:2']),(pg_temp.org('owner_b'),'gmail',3,3,0,0,'{}');
select is((select status from public.mailbox_reviews where organization_id=pg_temp.org('owner_a')),'queued','a new review waits for its turn');
select is(pg_temp.state(format('insert into public.mailbox_reviews(organization_id,channel) values(%L,''imap_email'')',pg_temp.org('owner_a'))),'23505','one review per mailbox');
select is(pg_temp.state(format('insert into public.mailbox_reviews(organization_id,channel) values(%L,''messenger'')',pg_temp.org('owner_a'))),'23514','only mailboxes have reviews');
select is(pg_temp.state('update public.mailbox_reviews set status=''done'''),'23514','a finished review always has its end date');
select is(pg_temp.state('update public.mailbox_reviews set waiting=-1'),'23514','nobody can wait minus once');
select is(pg_temp.state('update public.mailbox_reviews set pending_ids=(select array_agg(n::text) from generate_series(1,201) n)'),'23514','the list of messages to read is limited');
select is(pg_temp.state('delete from public.mailbox_reviews'),'42501','the server does not delete reviews');
reset role;

select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.mailbox_reviews'::regclass),'row security is on and forced');

select pg_temp.act_as('staff_a');
set local role authenticated;
select is((select array_agg(waiting) from public.mailbox_reviews),array[6],'people from the company see only their review');
reset role;

select pg_temp.act_as('owner_a');
set local role authenticated;
select is(pg_temp.state('update public.mailbox_reviews set waiting=0'),'42501','even the owner can not change the result');
select is(pg_temp.state(format('insert into public.mailbox_reviews(organization_id,channel) values(%L,''gmail'')',pg_temp.org('owner_a'))),'42501','only the server starts a review');
reset role;

select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select array_agg(channel) from public.mailbox_reviews),array['gmail'],'another company sees only its own');
reset role;
set local role anon;
select is(pg_temp.state('select 1 from public.mailbox_reviews'),'42501','nothing without signing in');
reset role;

-- Nowe pola wiadomości
insert into public.inbox_cases(organization_id,channel,source_message_id,sender,subject,message_body) values(pg_temp.org('owner_a'),'imap_email','7:1','Ola <ola@wp.pl>','Cena','Ile kosztuje?');
select is((select in_review from public.inbox_cases where organization_id=pg_temp.org('owner_a')),false,'a usual message is not from a review');
select ok((select needs_reply is null and answered_elsewhere_at is null from public.inbox_cases where organization_id=pg_temp.org('owner_a')),'nothing is known about it until the AI reads it');
select ok((select indexdef like '%WHERE in_review%' from pg_indexes where indexname='inbox_cases_review_idx'),'the review list has its own small index');

-- Odpowiedź wysłana poza aplikacją zamyka rozmowę
insert into public.inbox_cases(organization_id,channel,source_message_id,sender,status,reply_status,needs_ai_reply) values
 (pg_temp.org('owner_a'),'imap_email','7:2','jan@wp.pl','owner_decision','suggested',true),(pg_temp.org('owner_a'),'imap_email','7:3','ewa@wp.pl','new','approved',false),
 (pg_temp.org('owner_a'),'imap_email','7:4','iza@wp.pl','resolved','none',false),(pg_temp.org('owner_b'),'imap_email','7:5','obcy@wp.pl','new','none',false);
create function pg_temp.answers() returns jsonb language sql as $$ select jsonb_agg(jsonb_build_object('id',id,'at','2026-12-05T10:00:00Z')) from public.inbox_cases where source_message_id like '7:%' $$;
create temp table closed(id uuid);
grant all on closed to service_role;
select is(pg_temp.state(format('select public.close_answered_outside(%L,''[]'')',pg_temp.org('owner_a'))),'42501','only the server closes answered conversations');
select pg_temp.act_as('owner_a');
set local role authenticated;
select is(pg_temp.state(format('select public.close_answered_outside(%L,''[]'')',pg_temp.org('owner_a'))),'42501','not even the owner from the browser');
reset role;
select set_config('request.jwt.claim.role','service_role',true),set_config('request.jwt.claims','{"role":"service_role"}',true);
insert into closed select unnest(public.close_answered_outside(pg_temp.org('owner_a'),pg_temp.answers()));
select is((select array_agg(source_message_id order by source_message_id) from public.inbox_cases where id in (select id from closed)),array['7:1','7:2'],'waiting messages are closed, planned and finished ones stay');
select is((select status||' '||needs_ai_reply||' '||reply_status from public.inbox_cases where organization_id=pg_temp.org('owner_a') and source_message_id='7:2'),'resolved false suggested','the draft stays, nobody waits for it any more');
select is((select answered_elsewhere_at from public.inbox_cases where organization_id=pg_temp.org('owner_a') and source_message_id='7:2'),'2026-12-05T10:00:00Z'::timestamptz,'and we know when the answer went out');
select is((select status from public.inbox_cases where source_message_id='7:5'),'new','another company is never touched');
select is((select details->>'before' from public.inbox_case_history h join public.inbox_cases c on c.id=h.case_id where c.source_message_id='7:2' and h.details ? 'answered_outside'),'owner_decision','the history says what changed');
select is((select count(*)::int from public.inbox_case_history where details ? 'answered_outside'),2,'one entry for each closed message');
select is(public.close_answered_outside(pg_temp.org('owner_a'),pg_temp.answers()),'{}'::uuid[],'the second call has nothing to do');
select is(pg_temp.state(format('select public.close_answered_outside(%L,''{}'')',pg_temp.org('owner_a'))),'22023','only a list is accepted');

delete from public.inbox_case_history where organization_id=pg_temp.org('owner_b');
delete from public.inbox_cases where organization_id=pg_temp.org('owner_b');
delete from public.organizations where id=pg_temp.org('owner_b');
select is((select count(*)::int from public.mailbox_reviews where channel='gmail' and people=3),0,'deleting a company deletes its review');

select * from finish();
rollback;
