begin;
set local search_path=public,extensions,pg_temp;
create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('busy',gen_random_uuid()),('small',gen_random_uuid()),('member',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','sending-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.system_feature_flags set enabled=true;
grant select on fx to authenticated, service_role;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
declare u uuid := (select user_id from fx where label=target);
begin
  perform set_config('request.jwt.claim.sub',u::text,true); perform set_config('request.jwt.claim.role','authenticated',true); perform set_config('request.jwt.claims',json_build_object('sub',u,'role','authenticated')::text,true);
end $$;
create function pg_temp.act_as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','',true); perform set_config('request.jwt.claim.role','service_role',true); perform set_config('request.jwt.claims','{"role":"service_role"}',true);
end $$;
create function pg_temp.state(statement text) returns text language plpgsql as $$ begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;
-- Inne firmy z tej bazy nie mogą mieszać się do kolejek. Zmiana zniknie razem z testem.
update public.scheduled_messages set status='cancelled' where status in ('scheduled','sending');
update public.social_schedule_jobs set status='failed',completed_at=now(),lease_token=null,lease_expires_at=null where status in ('queued','leased');
insert into public.organization_members(organization_id,user_id,role) select pg_temp.org('busy'),user_id,'member' from fx where label='member';
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
  select organization_id,'social_publish',true,now()-interval '1 day',null,user_id from fx where label<>'member'
  on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
insert into public.organization_social_settings(organization_id,publication_mode,automation_enabled) select organization_id,'approval',false from fx where label<>'member'
  on conflict (organization_id) do update set publication_mode='approval';

select no_plan();

-- ------------------------------------------------------------ zaplanowane wiadomości: po kolei z każdej firmy
create function pg_temp.message(target text,name text,minutes integer) returns void language sql as $$
  insert into public.scheduled_messages(organization_id,created_by,channel,recipient,subject,body,send_at)
  select organization_id,user_id,'gmail',name||'@test.invalid','Temat','Treść',now()-make_interval(mins=>minutes) from fx where label=target $$;
select pg_temp.message('busy','b'||n,100-n) from generate_series(1,20) n;
select pg_temp.message('small','s1',5);
select pg_temp.message('small','s2',4);
select pg_temp.act_as_server();
create temp table got(step integer, recipient text);
insert into got select 1,recipient from public.claim_due_scheduled_messages(2);
select results_eq('select recipient from got where step=1 order by recipient',array['b1@test.invalid','s1@test.invalid'],'mała firma nie czeka, aż wyjdzie dwadzieścia wiadomości dużej');
insert into got select 2,recipient from public.claim_due_scheduled_messages(3);
select results_eq('select recipient from got where step=2 order by recipient',array['b2@test.invalid','b3@test.invalid','s2@test.invalid'],'potem druga wiadomość każdej firmy, a wolne miejsce zajmują następne');
select is((select count(*)::int from public.scheduled_messages where organization_id=pg_temp.org('busy') and status='sending' and attempts=1),3,'pobrana wiadomość jest oznaczona i ma policzoną próbę');
select is((select count(*)::int from public.claim_due_scheduled_messages(50)),10,'najwyżej dziesięć naraz');
update public.scheduled_messages set updated_at=now()-interval '16 minutes' where recipient='s1@test.invalid';
select is((select count(*)::int from public.claim_due_scheduled_messages(1)),1,'kolejka idzie dalej');
select is((select status||'/'||error_code from public.scheduled_messages where recipient='s1@test.invalid'),'failed/send_outcome_unknown','przerwana wysyłka nadal kończy się niepewnym wynikiem, a nie powtórką');
select pg_temp.act_as('busy');
select is(pg_temp.state('select public.claim_due_scheduled_messages(1)'),'42501','kolejkę pobiera tylko serwer');
select ok(not has_function_privilege('authenticated','public.claim_due_scheduled_messages(integer)','execute') and not has_function_privilege('anon','public.claim_due_scheduled_messages(integer)','execute')
  and has_function_privilege('service_role','public.claim_due_scheduled_messages(integer)','execute'),'uprawnienia bez zmian: wiadomości');
select ok(not has_function_privilege('authenticated','public.claim_due_social_jobs(integer,integer)','execute') and not has_function_privilege('anon','public.claim_due_social_jobs(integer,integer)','execute')
  and has_function_privilege('service_role','public.claim_due_social_jobs(integer,integer)','execute'),'uprawnienia bez zmian: posty');
select ok(has_function_privilege('authenticated','public.set_social_post_status(uuid,uuid,text)','execute') and not has_function_privilege('anon','public.set_social_post_status(uuid,uuid,text)','execute'),'uprawnienia bez zmian: stan posta');

-- ------------------------------------------------------------ posty
create function pg_temp.post(target text,name text,state text) returns uuid language sql as $$
  insert into public.social_posts(organization_id,body,platform,status,created_by,scheduled_at,last_error)
  select organization_id,name,'facebook',state,user_id,case when state in ('scheduled','failed') then now()-interval '1 hour' end,case when state='failed' then 'unknown:provider' end from fx where label=target returning id $$;
create function pg_temp.job(target text,name text,state text,minutes integer) returns void language plpgsql as $$
declare post uuid := pg_temp.post(target,name,case when state='queued' then 'scheduled' else 'failed' end); k uuid := gen_random_uuid();
begin
  insert into public.social_schedule_jobs(organization_id,post_id,platform,idempotency_key,scheduled_at,status,completed_at,error_code)
    values(pg_temp.org(target),post,'facebook',k,now()-make_interval(mins=>minutes),state,case when state='uncertain' then now() end,case when state='uncertain' then 'provider_outcome_unknown' end);
  insert into public.social_publications(organization_id,post_id,platform,status,idempotency_key,error_code)
    values(pg_temp.org(target),post,'facebook',case when state='queued' then 'queued' else 'failed' end,k,case when state='uncertain' then 'provider_outcome_unknown' end);
end $$;
create function pg_temp.id(name text) returns uuid language sql as $$ select id from public.social_posts where body=name and organization_id in (select organization_id from fx) $$;
select pg_temp.job('busy','p'||n,'queued',60-n) from generate_series(1,5) n;
select pg_temp.job('small','mały','queued',5);
select pg_temp.act_as_server();
create temp table posted(body text);
insert into posted select post_body from public.claim_due_social_jobs(2,300);
select results_eq('select body from posted order by body',array['mały','p1'],'posty też wychodzą po kolei z każdej firmy');
select is((select status from public.social_posts where id=pg_temp.id('mały')),'publishing','pobrany post jest oznaczony');

-- Post, którego publikacja się nie udała
select pg_temp.post('busy','nieudany','failed');
insert into public.social_publications(organization_id,post_id,platform,status,error_code,completed_at) values(pg_temp.org('busy'),pg_temp.id('nieudany'),'facebook','failed','unknown:provider_outcome_unknown',now());
select pg_temp.act_as('member');
select is(pg_temp.state(format('select public.set_social_post_status(%L,%L,%L)',pg_temp.org('busy'),pg_temp.id('nieudany'),'draft')),'42501','pracownik nie potwierdza, że posta nie ma na stronie');
select pg_temp.act_as('small');
select is(pg_temp.state(format('select public.set_social_post_status(%L,%L,%L)',pg_temp.org('busy'),pg_temp.id('nieudany'),'approved')),'42501','inna firma nie ma dostępu');
select pg_temp.act_as('busy');
select is(pg_temp.state(format('select public.set_social_post_status(%L,%L,%L)',pg_temp.org('busy'),pg_temp.id('nieudany'),'approved')),'ok','właściciel zatwierdza ponownie');
select is((select status||'/'||coalesce(last_error,'-')||'/'||coalesce(scheduled_at::text,'-') from public.social_posts where id=pg_temp.id('nieudany')),'approved/-/-','post jest zatwierdzony, bez błędu i bez dawnego terminu');
select is((select error_code from public.social_publications where post_id=pg_temp.id('nieudany')),'checked:unknown:provider_outcome_unknown','ślad po niepewnej próbie zostaje, ale już nie blokuje');
-- Zaplanowany, z niepewnym wynikiem: po potwierdzeniu można go zaplanować drugi raz (baza dopuszcza jedno czynne zadanie na post)
select pg_temp.job('busy','niepewny','uncertain',30);
select is(pg_temp.state(format('select public.set_social_post_status(%L,%L,%L)',pg_temp.org('busy'),pg_temp.id('niepewny'),'draft')),'ok','właściciel przenosi do szkiców');
select is((select status from public.social_schedule_jobs where post_id=pg_temp.id('niepewny')),'failed','dawne zadanie nie zajmuje miejsca nowemu');
select pg_temp.post('busy','wychodzi','publishing');
select is(pg_temp.state(format('select public.set_social_post_status(%L,%L,%L)',pg_temp.org('busy'),pg_temp.id('wychodzi'),'draft')),'P0002','posta, który właśnie się publikuje, nie da się cofnąć');

-- Ręczna publikacja przerwana w połowie
insert into public.social_publications(organization_id,post_id,platform,status,created_at) values(pg_temp.org('busy'),pg_temp.id('wychodzi'),'facebook','publishing',now()-interval '5 minutes');
select pg_temp.act_as_server();
select count(*) from public.claim_due_social_jobs(1,300);
select is((select status from public.social_posts where id=pg_temp.id('wychodzi')),'publishing','po pięciu minutach jeszcze czekamy');
update public.social_publications set created_at=now()-interval '20 minutes' where post_id=pg_temp.id('wychodzi');
update public.social_publications set created_at=now()-interval '2 days' where post_id=pg_temp.id('mały');
select count(*) from public.claim_due_social_jobs(1,300);
select is((select p.status||'/'||p.last_error||'/'||b.status from public.social_posts p join public.social_publications b on b.post_id=p.id where p.id=pg_temp.id('wychodzi')),'failed/unknown:interrupted/failed','po piętnastu właściciel może go odblokować');
select is((select status from public.social_posts where id=pg_temp.id('mały')),'publishing','posta z kolejki pilnuje jego własne zadanie, nawet gdy był zaplanowany dwa dni temu');

select * from finish();
rollback;
