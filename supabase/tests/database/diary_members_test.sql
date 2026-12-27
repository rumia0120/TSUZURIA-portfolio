begin;

create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(34);

create function pg_temp.person(member integer) returns uuid
language sql immutable as $$
  select ('91000000-0000-0000-0000-00000000000' || member)::uuid;
$$;
create function pg_temp.seat(member integer) returns uuid
language sql immutable as $$
  select ('92000000-0000-0000-0000-00000000000' || member)::uuid;
$$;
create function pg_temp.act_as(member integer) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.person(member)::text, true);
$$;

-- People 1 to 4 share a notebook that person 1 manages. Person 5 writes elsewhere, person 6 is a stranger.
insert into auth.users (id, email)
select pg_temp.person(member), 'diary-member-test-' || member || '@example.invalid'
from generate_series(1, 6) as fixtures(member);
insert into public.profiles (id, display_name)
select pg_temp.person(member), 'Member ' || member from generate_series(1, 6) as fixtures(member);

set local "test.member_group" = '90000000-0000-0000-0000-000000000001';
set local "test.member_other_group" = '90000000-0000-0000-0000-000000000002';
insert into public.diary_groups (id, name, created_by) values
  (current_setting('test.member_group')::uuid, 'Member test notebook', pg_temp.person(1)),
  (current_setting('test.member_other_group')::uuid, 'Another notebook', pg_temp.person(5));
insert into public.group_members (id, group_id, user_id, turn_position, joined_at)
select pg_temp.seat(member), current_setting('test.member_group')::uuid, pg_temp.person(member), member,
  now() - interval '2 days'
from generate_series(1, 4) as fixtures(member);
insert into public.group_members (id, group_id, user_id, turn_position)
values (pg_temp.seat(5), current_setting('test.member_other_group')::uuid, pg_temp.person(5), 1);
update public.diary_groups set current_member_id = pg_temp.seat(2)
where id = current_setting('test.member_group')::uuid;
insert into public.diary_entries (id, group_id, author_member_id, body, created_at, shared_at)
select ('93000000-0000-0000-0000-00000000000' || member)::uuid, current_setting('test.member_group')::uuid,
  pg_temp.seat(member), 'Diary of member ' || member, now() - interval '1 day', now() - interval '1 hour'
from generate_series(1, 4) as fixtures(member);

select ok(
  not has_function_privilege('anon', 'public.read_diary_members(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.remove_diary_member(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_diary_invites(uuid)', 'execute'),
  'Anonymous callers cannot list or remove members, or cancel links'
);
select ok(
  not has_function_privilege('authenticated', 'diary_private.end_diary_membership(uuid, uuid, boolean)', 'execute'),
  'The unchecked step that ends a membership cannot be called directly'
);

set local role authenticated;
set local "request.jwt.claims" = '{}';

-- Who is in the notebook.
select pg_temp.act_as(3);
select ok((
  select array_agg(display_name order by turn_position) = array['Member 1', 'Member 2', 'Member 3', 'Member 4']
    and array_agg(display_name) filter (where is_me) = array['Member 3']
    and array_agg(display_name) filter (where is_writer) = array['Member 2']
    and array_agg(display_name) filter (where is_manager) = array['Member 1']
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'A member sees everyone in writing order, with themselves, the writer and the manager marked');
select ok(not exists (
  select 1 from public.profiles where id <> auth.uid()
), 'Listing members does not open up their profile rows');
select pg_temp.act_as(5);
select ok(not exists (
  select 1 from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Someone outside the notebook sees no members');
set local "request.jwt.claim.sub" = '';
select ok(not exists (
  select 1 from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Without a user identity no members are listed');

-- Who can remove whom.
select throws_ok($$
  select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(4))
$$, '42501', null, 'Removing a member requires a user identity');
select pg_temp.act_as(2);
select throws_ok($$
  select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(4))
$$, '42501', null, 'An ordinary member cannot remove anyone, even on their own turn');
select throws_ok($$
  select public.revoke_diary_invites(current_setting('test.member_group')::uuid)
$$, '42501', null, 'An ordinary member cannot cancel links');
select pg_temp.act_as(5);
select throws_ok($$
  select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(4))
$$, '42501', null, 'The manager of another notebook cannot remove a member here');
select pg_temp.act_as(1);
select throws_ok($$
  select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(1))
$$, '22023', null, 'The manager leaves instead of removing themselves');
select throws_ok($$
  select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(5))
$$, 'P0002', null, 'A membership of another notebook cannot be removed through this one');
select ok((
  select count(*) = 4 from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Rejected requests remove nobody');

-- Links: one is used by the stranger, two stay unused, one is expired.
do $$
begin
  for link in 1..4 loop
    perform set_config('test.member_link_' || link, public.create_diary_invite(current_setting('test.member_group')::uuid), true);
  end loop;
end;
$$;
select pg_temp.act_as(6);
select ok(
  public.accept_diary_invite(current_setting('test.member_link_1'), null) = current_setting('test.member_group')::uuid,
  'The wrong person joins with a link that was sent to them by mistake'
);
reset role;
update diary_private.diary_invites set expires_at = now() - interval '1 minute'
where token_hash = sha256(convert_to(current_setting('test.member_link_4'), 'UTF8'));
select set_config('test.member_wrong_seat', (
  select id::text from public.group_members
  where group_id = current_setting('test.member_group')::uuid and user_id = pg_temp.person(6)
), true);

set local role authenticated;
select pg_temp.act_as(3);
select ok((
  select array_agg(display_name order by turn_position) = array['Member 1', 'Member 2', 'Member 3', 'Member 4', 'Member 6']
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Members can notice who has just joined');

select pg_temp.act_as(1);
select public.remove_diary_member(current_setting('test.member_group')::uuid, current_setting('test.member_wrong_seat')::uuid);
select ok((
  select array_agg(display_name order by turn_position) = array['Member 1', 'Member 2', 'Member 3', 'Member 4']
    and array_agg(display_name) filter (where is_writer) = array['Member 2']
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Removing someone who is not writing keeps the current turn');
select pg_temp.act_as(6);
select ok(
  not exists (select 1 from public.diary_groups where id = current_setting('test.member_group')::uuid)
  and not exists (select 1 from public.read_shared_diary_entries(current_setting('test.member_group')::uuid))
  and not exists (select 1 from public.read_diary_members(current_setting('test.member_group')::uuid))
  and not exists (select 1 from public.read_diary_turn(current_setting('test.member_group')::uuid)),
  'The removed person immediately loses the notebook, its entries, its members and its turn'
);
select throws_ok($$
  select public.accept_diary_invite(current_setting('test.member_link_1'), null)
$$, 'P0002', null, 'The removed person cannot return with the link they already used');
select throws_ok($$
  select public.accept_diary_invite(current_setting('test.member_link_2'), null)
$$, 'P0002', null, 'The removed person cannot return with another link issued before the removal');

-- Cancelling links without removing anyone. Links of another notebook must survive.
select pg_temp.act_as(5);
do $$
begin
  perform set_config('test.member_other_link', public.create_diary_invite(current_setting('test.member_other_group')::uuid), true);
end;
$$;
select pg_temp.act_as(1);
do $$
begin
  for link in 5..7 loop
    perform set_config('test.member_link_' || link, public.create_diary_invite(current_setting('test.member_group')::uuid), true);
  end loop;
end;
$$;
reset role;
update diary_private.diary_invites set expires_at = now() - interval '1 minute'
where token_hash = sha256(convert_to(current_setting('test.member_link_7'), 'UTF8'));
set local role authenticated;
select ok(
  public.revoke_diary_invites(current_setting('test.member_group')::uuid) = 2,
  'Cancelling reports only the links that could still be used'
);
select ok(
  public.revoke_diary_invites(current_setting('test.member_group')::uuid) = 0,
  'Cancelling again finds nothing left'
);
select pg_temp.act_as(6);
select throws_ok($$
  select public.preview_diary_invite(current_setting('test.member_link_5'))
$$, 'P0002', null, 'A cancelled link reveals nothing');
select throws_ok($$
  select public.accept_diary_invite(current_setting('test.member_link_6'), null)
$$, 'P0002', null, 'A cancelled link cannot be used to join');
select is(
  public.preview_diary_invite(current_setting('test.member_other_link')),
  'Another notebook',
  'Cancelling links leaves the links of other notebooks alone'
);

-- Removing the person whose turn it is.
select pg_temp.act_as(2);
do $$
begin
  perform public.save_diary_draft(current_setting('test.member_group')::uuid, 'Draft that never gets shared');
end;
$$;
select pg_temp.act_as(1);
select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(2));
select ok((
  select array_agg(display_name order by turn_position) = array['Member 1', 'Member 3', 'Member 4']
    and array_agg(turn_position::integer order by turn_position) = array[1, 2, 3]
    and array_agg(display_name) filter (where is_writer) = array['Member 3']
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Removing the writer closes the gap in the order and hands the turn to the next member');
select ok((
  select count(*) = 3 and bool_and(author_name <> 'Member 2')
  from public.read_shared_diary_entries(current_setting('test.member_group')::uuid)
), 'Entries by the removed member disappear and the others stay');
select pg_temp.act_as(2);
select throws_ok($$
  select public.save_diary_draft(current_setting('test.member_group')::uuid, 'Written after removal')
$$, '42501', null, 'The removed writer cannot save a draft');

-- Coming back needs a fresh link, and an old request cannot end the new membership.
select pg_temp.act_as(1);
do $$
begin
  perform set_config('test.member_link_8', public.create_diary_invite(current_setting('test.member_group')::uuid), true);
end;
$$;
select pg_temp.act_as(2);
select ok(
  public.accept_diary_invite(current_setting('test.member_link_8'), null) = current_setting('test.member_group')::uuid,
  'A removed person can be invited again with a new link'
);
select pg_temp.act_as(1);
select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(2));
select ok((
  select array_agg(display_name order by turn_position) = array['Member 1', 'Member 3', 'Member 4', 'Member 2']
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'Repeating the earlier removal leaves the new membership alone');

-- Dropping below three members pauses the notebook.
select public.remove_diary_member(current_setting('test.member_group')::uuid, member.id)
from public.read_diary_members(current_setting('test.member_group')::uuid) member
where member.display_name in ('Member 2', 'Member 4');
select ok((
  select count(*) = 2 and not bool_or(is_writer)
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'With two members left nobody is shown as the writer');
select pg_temp.act_as(3);
select throws_ok($$
  select public.save_diary_draft(current_setting('test.member_group')::uuid, 'Written while paused')
$$, '42501', null, 'The paused notebook accepts no drafts');

-- The role follows the earliest remaining member when the manager leaves.
select pg_temp.act_as(1);
select public.leave_diary_group(current_setting('test.member_group')::uuid, pg_temp.seat(1));
select throws_ok($$
  select public.remove_diary_member(current_setting('test.member_group')::uuid, pg_temp.seat(3))
$$, '42501', null, 'A manager who left can no longer remove members');
select pg_temp.act_as(3);
select ok((
  select count(*) = 1 and bool_and(is_me and is_manager)
  from public.read_diary_members(current_setting('test.member_group')::uuid)
), 'The next member becomes the manager');

reset role;
select ok((
  select count(*) = 4 from public.diary_entries
  where group_id = current_setting('test.member_group')::uuid and shared_at is not null
), 'Removing members hides their entries without deleting them');

select * from finish();
rollback;
