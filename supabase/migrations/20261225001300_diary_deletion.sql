-- Tell the reader which shared entries are their own, so the screen can offer to delete them.
drop function public.read_shared_diary_entries(uuid, uuid);
drop function diary_private.read_shared_diary_entries(uuid, uuid);

create function diary_private.read_shared_diary_entries(target_group uuid, target_entry uuid)
returns table (id uuid, body text, shared_at timestamptz, author_name text, is_mine boolean)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.body, e.shared_at, p.display_name, author.user_id = (select auth.uid())
  from public.diary_entries e
  join public.group_members author on author.group_id = e.group_id and author.id = e.author_member_id
  join public.profiles p on p.id = author.user_id
  where e.group_id = target_group
    and (target_entry is null or e.id = target_entry)
    and e.shared_at is not null
    and diary_private.can_read_diary_entry(e.group_id, e.author_member_id, e.shared_at);
$$;

create function public.read_shared_diary_entries(target_group uuid, target_entry uuid default null)
returns table (id uuid, body text, shared_at timestamptz, author_name text, is_mine boolean)
language sql stable security invoker set search_path = ''
as $$
  select * from diary_private.read_shared_diary_entries(target_group, target_entry);
$$;

-- Authors can delete their own draft or shared entry. Reactions go with it and the turn stays.
-- The caller says which of the two it means, so that a screen left open on a draft
-- cannot delete the entry after it was shared from another device.
create function diary_private.delete_diary_entry(target_entry uuid, is_shared boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  reader_id uuid := auth.uid();
begin
  if reader_id is null then
    raise exception using errcode = '42501', message = 'Sign in to delete a diary.';
  end if;

  -- Use the same group lock as sharing and reacting.
  perform 1
  from public.diary_entries e
  join public.group_members author on author.group_id = e.group_id and author.id = e.author_member_id
  join public.diary_groups g on g.id = e.group_id
  where e.id = target_entry and author.user_id = reader_id
  for update of g;

  delete from public.diary_entries e
  using public.group_members author
  where e.id = target_entry and (e.shared_at is not null) = is_shared
    and author.group_id = e.group_id and author.id = e.author_member_id and author.user_id = reader_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'The diary is unavailable.';
  end if;
end;
$$;

create function public.delete_diary_entry(target_entry uuid, is_shared boolean)
returns void
language sql security invoker set search_path = ''
as $$
  select diary_private.delete_diary_entry(target_entry, is_shared);
$$;

-- Deletes the caller's sign-in, name, memberships, reactions and every diary they wrote.
create function diary_private.delete_diary_account()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  reader_id uuid := auth.uid();
  joined_groups uuid[];
  active record;
begin
  if reader_id is null then
    raise exception using errcode = '42501', message = 'Sign in to delete your account.';
  end if;

  -- While this row is locked, joining or creating a group from another screen waits and then fails.
  perform 1 from public.profiles p where p.id = reader_id for update;

  -- Lock every group first, always in the same order.
  select coalesce(array_agg(locked.id), '{}') into joined_groups
  from (
    select g.id from public.diary_groups g
    where g.id in (select m.group_id from public.group_members m where m.user_id = reader_id)
    order by g.id
    for update
  ) locked;

  -- End active memberships as leaving does, so the turn moves on for those who stay.
  for active in
    select m.id, m.group_id from public.group_members m
    where m.user_id = reader_id and m.left_at is null
    order by m.group_id
  loop
    perform diary_private.end_diary_membership(active.group_id, active.id, false);
  end loop;

  delete from public.diary_reactions r where r.user_id = reader_id;
  delete from public.diary_entries e using public.group_members m
  where m.group_id = e.group_id and m.id = e.author_member_id and m.user_id = reader_id;
  delete from public.group_members m where m.user_id = reader_id;
  -- The profile, sessions, used invitations and notification setting cascade from the sign-in.
  delete from auth.users u where u.id = reader_id;

  -- Nobody can open a group that has no memberships left.
  delete from public.diary_groups g
  where g.id = any (joined_groups)
    and not exists (select 1 from public.group_members m where m.group_id = g.id);
end;
$$;

create function public.delete_diary_account()
returns void
language sql security invoker set search_path = ''
as $$
  select diary_private.delete_diary_account();
$$;

revoke all on function diary_private.read_shared_diary_entries(uuid, uuid),
  public.read_shared_diary_entries(uuid, uuid), diary_private.delete_diary_entry(uuid, boolean),
  public.delete_diary_entry(uuid, boolean), diary_private.delete_diary_account(),
  public.delete_diary_account() from public, anon, authenticated;
grant execute on function diary_private.read_shared_diary_entries(uuid, uuid),
  public.read_shared_diary_entries(uuid, uuid), diary_private.delete_diary_entry(uuid, boolean),
  public.delete_diary_entry(uuid, boolean), diary_private.delete_diary_account(),
  public.delete_diary_account() to authenticated;
