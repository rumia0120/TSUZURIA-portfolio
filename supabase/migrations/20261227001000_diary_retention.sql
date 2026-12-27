-- Nobody can read a diary once its author has left, so keep it for 30 days in case the author asks for it, then erase it.
-- The rest of the ended membership goes with it: its reactions, its dates, and the notebook if nobody else belongs to it.
create function diary_private.erase_ended_memberships()
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  cutoff timestamptz := now() - interval '30 days';
  left_groups uuid[];
begin
  -- Lock the groups first and in the same order as deleting an account does.
  select coalesce(array_agg(locked.id), '{}') into left_groups
  from (
    select g.id from public.diary_groups g
    where g.id in (select m.group_id from public.group_members m where m.left_at <= cutoff)
    order by g.id
    for update
  ) locked;

  delete from public.diary_reactions r using public.group_members m
  where m.id = r.member_id and m.left_at <= cutoff;
  delete from public.diary_entries e using public.group_members m
  where m.group_id = e.group_id and m.id = e.author_member_id and m.left_at <= cutoff;
  delete from public.group_members m where m.left_at <= cutoff;

  -- Nobody can open a group that has no memberships left.
  delete from public.diary_groups g
  where g.id = any (left_groups)
    and not exists (select 1 from public.group_members m where m.group_id = g.id);
end;
$$;
revoke all on function diary_private.erase_ended_memberships() from public, anon, authenticated, service_role;

create extension if not exists pg_cron with schema pg_catalog;
-- Every day at 03:17 in Japan.
select cron.schedule('tsuzuria-erase-ended-memberships', '17 18 * * *',
  'select diary_private.erase_ended_memberships()');
