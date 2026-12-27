begin;

create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(13);

create function pg_temp.person(member integer) returns uuid
language sql immutable as $$
  select ('c1000000-0000-0000-0000-00000000000' || member)::uuid;
$$;
create function pg_temp.notebook(number integer) returns uuid
language sql immutable as $$
  select ('c0000000-0000-0000-0000-00000000000' || number)::uuid;
$$;
create function pg_temp.seat(number integer, seat integer) returns uuid
language sql immutable as $$
  select ('c2000000-0000-0000-0000-00000000' || lpad(number::text, 2, '0') || lpad(seat::text, 2, '0'))::uuid;
$$;
create function pg_temp.act_as(member integer) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.person(member)::text, true);
$$;

-- Notebook 1: persons 1 to 3 go on. Person 4 left 31 days ago, person 5 left 29 days ago,
-- and person 1 left 40 days ago and came back.
-- Notebook 2: both people left 31 days ago. Notebook 3: one left 31 days ago, the other 2 days ago.
insert into auth.users (id, email, email_confirmed_at)
select pg_temp.person(member), 'diary-retention-test-' || member || '@example.invalid', now()
from generate_series(1, 5) as fixtures(member);
insert into public.profiles (id, display_name)
select pg_temp.person(member), 'Person ' || member from generate_series(1, 5) as fixtures(member);
insert into public.diary_groups (id, name, created_by)
select pg_temp.notebook(number), 'Retention notebook ' || number, case when number = 1 then pg_temp.person(1) end
from generate_series(1, 3) as fixtures(number);
insert into public.group_members (id, group_id, user_id, turn_position, joined_at, left_at)
select pg_temp.seat(number, seat), pg_temp.notebook(number), pg_temp.person(member), turn_position,
  now() - make_interval(days => joined), now() - make_interval(days => ended)
from (values
  (1, 1, 1, 1, 60, 40), (1, 2, 1, 1, 35, null), (1, 3, 2, 2, 60, null), (1, 4, 3, 3, 60, null),
  (1, 5, 4, 4, 60, 31), (1, 6, 5, 5, 60, 29),
  (2, 1, 2, 1, 60, 31), (2, 2, 3, 2, 60, 31),
  (3, 1, 2, 1, 60, 31), (3, 2, 3, 2, 60, 2)
) as members(number, seat, member, turn_position, joined, ended);
update public.diary_groups set current_member_id = pg_temp.seat(1, 2) where id = pg_temp.notebook(1);
insert into public.diary_entries (id, group_id, author_member_id, body, created_at, shared_at)
select ('c3000000-0000-0000-0000-00000000' || lpad(number::text, 2, '0') || lpad(seat::text, 2, '0'))::uuid,
  pg_temp.notebook(number), pg_temp.seat(number, seat), format('%s-%s', number, seat),
  now() - interval '59 days', case when not draft then now() - make_interval(days => shared) end
from (values
  (1, 1, 50, false), (1, 2, 34, false), (1, 3, 33, false), (1, 4, 33, true), (1, 5, 33, false), (1, 6, 33, false),
  (2, 1, 50, false), (2, 2, 50, true), (3, 1, 50, false), (3, 2, 50, false)
) as entries(number, seat, shared, draft);
insert into public.diary_reactions (entry_id, user_id, kind, member_id) values
  ('c3000000-0000-0000-0000-000000000103', pg_temp.person(1), 'heart', pg_temp.seat(1, 2)),
  ('c3000000-0000-0000-0000-000000000103', pg_temp.person(4), 'smile', pg_temp.seat(1, 5)),
  ('c3000000-0000-0000-0000-000000000103', pg_temp.person(5), 'smile', pg_temp.seat(1, 6)),
  ('c3000000-0000-0000-0000-000000000105', pg_temp.person(2), 'heart', pg_temp.seat(1, 3));
insert into diary_private.diary_invites (token_hash, group_id, expires_at, accepted_by)
values
  (sha256('retention notebook 2'), pg_temp.notebook(2), now() - interval '50 days', pg_temp.person(3)),
  (sha256('person 1 first'), pg_temp.notebook(1), now() - interval '53 days', pg_temp.person(1)),
  (sha256('person 1 again'), pg_temp.notebook(1), now() - interval '29 days', pg_temp.person(1)),
  (sha256('person 2'), pg_temp.notebook(1), now() - interval '53 days', pg_temp.person(2)),
  (sha256('person 4'), pg_temp.notebook(1), now() - interval '53 days', pg_temp.person(4)),
  (sha256('person 5'), pg_temp.notebook(1), now() - interval '53 days', pg_temp.person(5)),
  (sha256('unused'), pg_temp.notebook(1), now() + interval '1 day', null);

select ok(
  not has_function_privilege('anon', 'diary_private.erase_ended_memberships()', 'execute')
  and not has_function_privilege('authenticated', 'diary_private.erase_ended_memberships()', 'execute')
  and not has_function_privilege('service_role', 'diary_private.erase_ended_memberships()', 'execute'),
  'No API role can start the cleanup'
);
select ok((
  select count(*) = 1 from cron.job
  where jobname = 'tsuzuria-erase-ended-memberships' and schedule = '17 18 * * *'
    and command = 'select diary_private.erase_ended_memberships()'
), 'The cleanup is scheduled once a day');

select diary_private.erase_ended_memberships();

select ok((
  select array_agg(e.body order by e.body) = array['1-2', '1-3', '1-4', '1-6', '3-2']
  from public.diary_entries e where e.group_id::text like 'c0000000-%'
), 'Only diaries and drafts of memberships that ended 30 or more days ago are erased');
select ok((
  select array_agg(m.id order by m.id) = array[
    pg_temp.seat(1, 2), pg_temp.seat(1, 3), pg_temp.seat(1, 4), pg_temp.seat(1, 6), pg_temp.seat(3, 2)]
  from public.group_members m where m.group_id::text like 'c0000000-%'
), 'Those memberships are erased and the others stay');
select ok((
  select array_agg(r.user_id order by r.user_id) = array[pg_temp.person(1), pg_temp.person(5)]
  from public.diary_reactions r where r.entry_id::text like 'c3000000-%'
), 'Reactions of the erased memberships and on the erased diaries go with them');
select ok((
  select array_agg(g.id order by g.id) = array[pg_temp.notebook(1), pg_temp.notebook(3)]
  from public.diary_groups g where g.id::text like 'c0000000-%'
) and not exists (
  select 1 from diary_private.diary_invites where group_id = pg_temp.notebook(2)
), 'A notebook goes only once every membership in it is erased');
select ok((
  select count(*) = 4 and bool_and(i.token_hash in (
    sha256('person 1 again'), sha256('person 2'), sha256('person 5'), sha256('unused')))
  from diary_private.diary_invites i where i.group_id = pg_temp.notebook(1)
), 'The links of the erased memberships go, and the links of the others stay');
select ok((
  select count(*) = 5 from auth.users where id::text like 'c1000000-%'
) and (
  select count(*) = 5 from public.profiles where id::text like 'c1000000-%'
), 'Accounts and display names stay');

set local role authenticated;
select pg_temp.act_as(1);
select ok((
  select array_agg(body order by body) = array['1-2', '1-3']
  from public.read_shared_diary_entries(pg_temp.notebook(1))
), 'Someone who came back keeps the diaries of the new membership');
select ok((
  select writer_name = 'Person 1' and is_my_turn from public.read_diary_turn(pg_temp.notebook(1))
), 'The turn does not move');
do $$
begin
  perform public.publish_diary_draft(pg_temp.notebook(1), public.save_diary_draft(pg_temp.notebook(1), 'Going on'), 'Going on');
end;
$$;
select ok((
  select writer_name = 'Person 2' from public.read_diary_turn(pg_temp.notebook(1))
), 'The members who stay can go on writing');
reset role;

select diary_private.erase_ended_memberships();
select ok((
  select count(*) = 5 from public.group_members where group_id::text like 'c0000000-%'
), 'Running it again erases nothing more');
update public.group_members set left_at = now() - interval '30 days'
where group_id::text like 'c0000000-%' and left_at is not null;
select diary_private.erase_ended_memberships();
select ok((
  select count(*) = 3 and bool_and(left_at is null)
  from public.group_members where group_id::text like 'c0000000-%'
), 'The remaining ended memberships go when their 30 days are over');

select * from finish();
rollback;
