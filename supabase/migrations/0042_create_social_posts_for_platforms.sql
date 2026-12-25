-- Create independent tenant posts for each selected channel in one transaction.
create function public.create_social_posts_for_platforms(
  target_organization_id uuid, post_body text, target_platforms text[], post_source text default 'manual'
) returns uuid[] language plpgsql security invoker set search_path = public, pg_temp as $$
declare new_post_id uuid; created_ids uuid[] := array[]::uuid[]; initial_status text; channel text;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;
  if char_length(trim(post_body)) not between 1 and 10000
    or cardinality(target_platforms) not between 1 and 4
    or not (target_platforms <@ array['instagram','facebook','linkedin','google_business']::text[])
    or cardinality(target_platforms) <> (select count(distinct u.platform_value) from unnest(target_platforms) as u(platform_value))
    or post_source not in ('manual','scheduled_ai','ai_generation','ai_revision') then
    raise exception 'Invalid multi-platform post data' using errcode = '22023';
  end if;
  select case when s.publication_mode = 'approval' then 'pending_approval' else 'draft' end
    into initial_status from public.organization_social_settings s where s.organization_id = target_organization_id;
  foreach channel in array target_platforms loop
    insert into public.social_posts(organization_id,body,platform,status,source,created_by)
      values(target_organization_id,trim(post_body),channel,coalesce(initial_status,'draft'),post_source,auth.uid())
      returning id into new_post_id;
    insert into public.social_post_versions(organization_id,post_id,body,platform,source,created_by)
      values(target_organization_id,new_post_id,trim(post_body),channel,
        case when post_source in ('scheduled_ai','ai_generation') then 'ai_generation' when post_source='ai_revision' then 'ai_revision' else 'manual' end,auth.uid());
    created_ids := array_append(created_ids,new_post_id);
  end loop;
  return created_ids;
end;
$$;
revoke all on function public.create_social_posts_for_platforms(uuid,text,text[],text) from public,anon;
grant execute on function public.create_social_posts_for_platforms(uuid,text,text[],text) to authenticated;
