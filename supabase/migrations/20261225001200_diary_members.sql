-- Members see who reads the notebook and in which order it goes around.
create function diary_private.read_diary_members(target_group uuid)
returns table (
  id uuid, display_name text, turn_position smallint,
  is_me boolean, is_writer boolean, is_manager boolean
)
language sql stable security definer set search_path = ''
as $$
  select m.id, p.display_name, m.turn_position,
    m.user_id = (select auth.uid()),
    coalesce(m.id = g.current_member_id, false) and diary_private.has_diary_quorum(g.id),
    coalesce(m.user_id = g.created_by, false)
  from public.diary_groups g
  join public.group_members m on m.group_id = g.id and m.left_at is null
  join public.profiles p on p.id = m.user_id
  where g.id = target_group
    and exists (
      select 1 from public.group_members reader
      where reader.group_id = g.id and reader.user_id = (select auth.uid())
        and reader.left_at is null
    );
$$;

create function public.read_diary_members(target_group uuid)
returns table (
  id uuid, display_name text, turn_position smallint,
  is_me boolean, is_writer boolean, is_manager boolean
)
language sql stable security invoker set search_path = ''
as $$
  select * from diary_private.read_diary_members(target_group);
$$;

-- Leaving, being removed and deleting an account all end a membership here.
-- The caller must hold the group row lock and have checked who may do this.
create function diary_private.end_diary_membership(
  target_group uuid, ending_membership uuid, cancel_unused_links boolean
)
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  ending public.group_members%rowtype;
  invite_manager uuid;
  current_writer uuid;
  first_user uuid;
  remaining record;
  position smallint := 0;
begin
  select g.created_by, g.current_member_id into strict invite_manager, current_writer
  from public.diary_groups g where g.id = target_group;
  select m.* into strict ending from public.group_members m
  where m.group_id = target_group and m.id = ending_membership and m.left_at is null;

  update public.group_members set left_at = greatest(clock_timestamp(), ending.joined_at)
  where id = ending.id and group_id = target_group;

  if current_writer = ending.id then
    select m.id into current_writer
    from public.group_members m
    where m.group_id = target_group and m.left_at is null
    order by (m.turn_position <= ending.turn_position), m.turn_position
    limit 1;
  end if;

  -- Pack the active slots in ascending order. Each target slot is either the
  -- same slot or already vacant, so the active-position unique index is preserved.
  for remaining in
    select m.id, m.user_id, m.turn_position from public.group_members m
    where m.group_id = target_group and m.left_at is null
    order by m.turn_position
  loop
    position := position + 1;
    if position = 1 then
      first_user := remaining.user_id;
    end if;
    if position <> remaining.turn_position then
      update public.group_members set turn_position = position
      where id = remaining.id and group_id = target_group;
    end if;
  end loop;

  if invite_manager is null or invite_manager = ending.user_id then
    invite_manager := first_user;
    cancel_unused_links := true;
  end if;
  if cancel_unused_links then
    delete from diary_private.diary_invites i
    where i.group_id = target_group and i.accepted_by is null;
  end if;

  update public.diary_groups set created_by = invite_manager, current_member_id = current_writer
  where id = target_group;
end;
$$;

create or replace function diary_private.leave_diary_group(target_group uuid, expected_membership uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  reader_id uuid := auth.uid();
begin
  -- Include historical memberships so a retry cannot end a later membership.
  perform 1
  from public.diary_groups g
  join public.group_members m on m.group_id = g.id and m.id = expected_membership
  where g.id = target_group and m.user_id = reader_id
  for update of g;

  if not found then
    raise exception using errcode = '42501', message = 'You cannot leave this membership.';
  end if;
  if exists (select 1 from public.group_members m where m.id = expected_membership and m.left_at is not null) then
    return;
  end if;

  perform diary_private.end_diary_membership(target_group, expected_membership, false);
end;
$$;

create function diary_private.remove_diary_member(target_group uuid, target_membership uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  reader_id uuid := auth.uid();
  target public.group_members%rowtype;
begin
  perform 1
  from public.diary_groups g
  join public.group_members m on m.group_id = g.id and m.user_id = reader_id and m.left_at is null
  where g.id = target_group and g.created_by = reader_id
  for update of g;

  if not found then
    raise exception using errcode = '42501', message = 'Only the group creator can remove a member.';
  end if;

  select m.* into target from public.group_members m
  where m.group_id = target_group and m.id = target_membership;
  if not found then
    raise exception using errcode = 'P0002', message = 'The member is unavailable.';
  end if;
  if target.user_id = reader_id then
    raise exception using errcode = '22023', message = 'Leave the group instead.';
  end if;
  if target.left_at is not null then
    return;
  end if;

  -- The removed person may still hold an unused link, so cancel those as well.
  perform diary_private.end_diary_membership(target_group, target_membership, true);
end;
$$;

create function public.remove_diary_member(target_group uuid, target_membership uuid)
returns void
language sql security invoker set search_path = ''
as $$
  select diary_private.remove_diary_member(target_group, target_membership);
$$;

-- Returns how many links were still usable.
create function diary_private.revoke_diary_invites(target_group uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  reader_id uuid := auth.uid();
  revoked_count integer;
begin
  perform 1
  from public.diary_groups g
  join public.group_members m on m.group_id = g.id and m.user_id = reader_id and m.left_at is null
  where g.id = target_group and g.created_by = reader_id
  for update of g;

  if not found then
    raise exception using errcode = '42501', message = 'Only the group creator can cancel links.';
  end if;

  with revoked as (
    delete from diary_private.diary_invites i
    where i.group_id = target_group and i.accepted_by is null
    returning i.expires_at
  )
  select count(*) filter (where revoked.expires_at > clock_timestamp()) into revoked_count from revoked;
  return revoked_count;
end;
$$;

create function public.revoke_diary_invites(target_group uuid)
returns integer
language sql security invoker set search_path = ''
as $$
  select diary_private.revoke_diary_invites(target_group);
$$;

revoke all on function diary_private.end_diary_membership(uuid, uuid, boolean)
  from public, anon, authenticated;
revoke all on function diary_private.read_diary_members(uuid), public.read_diary_members(uuid),
  diary_private.remove_diary_member(uuid, uuid), public.remove_diary_member(uuid, uuid),
  diary_private.revoke_diary_invites(uuid), public.revoke_diary_invites(uuid)
  from public, anon, authenticated;
grant execute on function diary_private.read_diary_members(uuid), public.read_diary_members(uuid),
  diary_private.remove_diary_member(uuid, uuid), public.remove_diary_member(uuid, uuid),
  diary_private.revoke_diary_invites(uuid), public.revoke_diary_invites(uuid)
  to authenticated;
