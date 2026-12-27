begin;

create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(36);

create function pg_temp.person(member integer) returns uuid
language sql immutable as $$
  select ('b1000000-0000-0000-0000-00000000000' || member)::uuid;
$$;
create function pg_temp.notebook(number integer) returns uuid
language sql immutable as $$
  select ('b0000000-0000-0000-0000-00000000000' || number)::uuid;
$$;
create function pg_temp.seat(number integer, member integer) returns uuid
language sql immutable as $$
  select ('b2000000-0000-0000-0000-00000000' || lpad(number::text, 2, '0') || lpad(member::text, 2, '0'))::uuid;
$$;
create function pg_temp.diary(number integer, member integer) returns uuid
language sql immutable as $$
  select ('b3000000-0000-0000-0000-00000000' || lpad(number::text, 2, '0') || lpad(member::text, 2, '0'))::uuid;
$$;
create function pg_temp.act_as(member integer) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.person(member)::text, true);
$$;

-- Notebook 1: four people, person 1 manages it and has the turn.
-- Notebook 2: three people, person 2 manages it and person 1 is an ordinary member.
-- Notebook 3: person 1 alone. Notebook 4: person 1 left it earlier, the others go on.
insert into auth.users (id, email, email_confirmed_at)
select pg_temp.person(member), 'diary-deletion-test-' || member || '@example.invalid', now() - interval '3 days'
from generate_series(1, 5) as fixtures(member);
insert into public.profiles (id, display_name)
select pg_temp.person(member), 'Person ' || member from generate_series(1, 5) as fixtures(member);
insert into public.diary_groups (id, name, created_by)
select pg_temp.notebook(number), 'Deletion notebook ' || number, pg_temp.person(case when number in (2, 4) then 2 else 1 end)
from generate_series(1, 4) as fixtures(number);
insert into public.group_members (id, group_id, user_id, turn_position, joined_at, left_at)
select pg_temp.seat(number, member), pg_temp.notebook(number), pg_temp.person(member), turn_position,
  now() - interval '2 days', case when ended then now() - interval '1 hour' end
from (values
  (1, 1, 1, false), (1, 2, 2, false), (1, 3, 3, false), (1, 4, 4, false),
  (2, 1, 2, false), (2, 2, 1, false), (2, 3, 3, false),
  (3, 1, 1, false),
  (4, 1, 1, true), (4, 2, 1, false), (4, 3, 2, false), (4, 4, 3, false)
) as members(number, member, turn_position, ended);
update public.diary_groups set current_member_id = case id
  when pg_temp.notebook(1) then pg_temp.seat(1, 1)
  when pg_temp.notebook(2) then pg_temp.seat(2, 3)
  else pg_temp.seat(4, 2) end
where id <> pg_temp.notebook(3);
insert into public.diary_entries (id, group_id, author_member_id, body, created_at, shared_at)
select pg_temp.diary(m.number, m.member), pg_temp.notebook(m.number), pg_temp.seat(m.number, m.member),
  format('Notebook %s, person %s', m.number, m.member), now() - interval '1 day', now() - interval '6 hours'
from (values (1, 1), (1, 2), (1, 3), (2, 1), (2, 2), (4, 1), (4, 2)) as m(number, member);
insert into public.diary_entries (id, group_id, author_member_id, body)
values (pg_temp.diary(1, 91), pg_temp.notebook(1), pg_temp.seat(1, 1), 'Unshared draft');
insert into public.diary_reactions (entry_id, user_id, kind, member_id) values
  (pg_temp.diary(1, 1), pg_temp.person(2), 'heart', pg_temp.seat(1, 2)),
  (pg_temp.diary(1, 2), pg_temp.person(1), 'smile', pg_temp.seat(1, 1)),
  (pg_temp.diary(1, 2), pg_temp.person(3), 'support', pg_temp.seat(1, 3)),
  (pg_temp.diary(4, 2), pg_temp.person(1), 'heart', pg_temp.seat(4, 1));

select ok(
  not has_function_privilege('anon', 'public.delete_diary_entry(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.delete_diary_account()', 'execute')
  and not has_function_privilege('anon', 'public.read_shared_diary_entries(uuid, uuid)', 'execute'),
  'Anonymous callers cannot delete anything or read shared entries'
);

set local role authenticated;
set local "request.jwt.claims" = '{}';
set local "request.jwt.claim.sub" = '';
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 1), true)$$,
  '42501', null, 'Deleting a diary requires a user identity');
select throws_ok($$select public.delete_diary_account()$$,
  '42501', null, 'Deleting an account requires a user identity');

-- One diary.
select pg_temp.act_as(2);
select ok((
  select array_agg(author_name order by author_name) = array['Person 1', 'Person 2', 'Person 3']
    and array_agg(author_name) filter (where is_mine) = array['Person 2']
  from public.read_shared_diary_entries(pg_temp.notebook(1))
), 'The list marks only the reader’s own entries');
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 3), true)$$,
  'P0002', null, 'A member cannot delete someone else’s diary');
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 91), false)$$,
  'P0002', null, 'A member cannot delete someone else’s draft');
select pg_temp.act_as(5);
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 3), true)$$,
  'P0002', null, 'A stranger cannot delete a diary by its ID');
select pg_temp.act_as(1);
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 3), true)$$,
  'P0002', null, 'The manager cannot delete someone else’s diary either');
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 91), true)$$,
  'P0002', null, 'Asking to delete a shared diary leaves a draft alone');

select pg_temp.act_as(2);
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 2), false)$$,
  'P0002', null, 'A screen left open on a draft cannot delete the diary once it is shared');
select public.delete_diary_entry(pg_temp.diary(1, 2), true);
select ok(not exists (
  select 1 from public.read_shared_diary_entries(pg_temp.notebook(1), pg_temp.diary(1, 2))
), 'An author can delete their own shared diary');
select throws_ok($$select public.delete_diary_entry(pg_temp.diary(1, 2), true)$$,
  'P0002', null, 'A deleted diary cannot be deleted twice');
select pg_temp.act_as(3);
select ok((
  select array_agg(author_name order by author_name) = array['Person 1', 'Person 3']
  from public.read_shared_diary_entries(pg_temp.notebook(1))
) and (
  select writer_name = 'Person 1' from public.read_diary_turn(pg_temp.notebook(1))
), 'It disappears for the other members while the turn stays');
reset role;
select ok(
  not exists (select 1 from public.diary_entries where id = pg_temp.diary(1, 2))
  and not exists (select 1 from public.diary_reactions where entry_id = pg_temp.diary(1, 2)),
  'The text and its reactions are gone from the database'
);

set local role authenticated;
select pg_temp.act_as(1);
select public.delete_diary_entry(pg_temp.diary(1, 91), false);
select ok(not exists (
  select 1 from public.diary_entries where id = pg_temp.diary(1, 91)
) and (
  select is_my_turn from public.read_diary_turn(pg_temp.notebook(1))
), 'A writer can delete their draft and keeps the turn');
select ok(
  public.save_diary_draft(pg_temp.notebook(1), 'Another draft') <> pg_temp.diary(1, 91),
  'The writer can start a new draft afterwards'
);
select public.delete_diary_entry(pg_temp.diary(4, 1), true);
reset role;
select ok(not exists (
  select 1 from public.diary_entries where id = pg_temp.diary(4, 1)
), 'A diary can still be deleted by its author after leaving the notebook');

-- The whole account. Give person 1 every kind of related row first.
set local role authenticated;
select pg_temp.act_as(1);
select public.set_turn_email_preference(true);
do $$
begin
  perform set_config('test.deletion_open_link', public.create_diary_invite(pg_temp.notebook(1)), true);
end;
$$;
reset role;
insert into diary_private.diary_invites (token_hash, group_id, expires_at, accepted_by)
values (sha256('used by person 1'), pg_temp.notebook(2), now() + interval '1 day', pg_temp.person(1));
insert into diary_private.turn_email_jobs (entry_id, recipient_member_id)
values (pg_temp.diary(1, 3), pg_temp.seat(1, 1));

set local role authenticated;
select public.delete_diary_account();
reset role;
select ok(
  not exists (select 1 from auth.users where id = pg_temp.person(1))
  and not exists (select 1 from public.profiles where id = pg_temp.person(1))
  and not exists (select 1 from public.group_members where user_id = pg_temp.person(1))
  and not exists (select 1 from public.diary_reactions where user_id = pg_temp.person(1))
  and not exists (select 1 from diary_private.diary_invites where accepted_by = pg_temp.person(1))
  and not exists (select 1 from diary_private.turn_email_preferences where user_id = pg_temp.person(1))
  and not exists (select 1 from diary_private.turn_email_jobs where recipient_member_id = pg_temp.seat(1, 1))
  and not exists (select 1 from public.diary_groups where created_by = pg_temp.person(1)),
  'Nothing that points to the account remains'
);
select ok((
  select array_agg(body order by body) = array['Notebook 1, person 3', 'Notebook 2, person 2', 'Notebook 4, person 2']
  from public.diary_entries where id::text like 'b3000000-%' or group_id::text like 'b0000000-%'
), 'Every diary and draft of the account is gone and nobody else’s is');
select ok(
  not exists (select 1 from public.diary_groups where id = pg_temp.notebook(3))
  and (select count(*) = 3 from public.diary_groups where id::text like 'b0000000-%'),
  'Only the notebook that nobody belongs to any more is removed'
);
select ok((
  select count(*) = 4 from auth.users where id::text like 'b1000000-%'
) and (
  select count(*) = 4 from public.profiles where id::text like 'b1000000-%'
), 'The other accounts are untouched');

-- The notebooks go on for the others.
set local role authenticated;
select pg_temp.act_as(2);
select ok((
  select array_agg(display_name order by turn_position) = array['Person 2', 'Person 3', 'Person 4']
    and array_agg(turn_position::integer order by turn_position) = array[1, 2, 3]
    and array_agg(display_name) filter (where is_writer) = array['Person 2']
    and array_agg(display_name) filter (where is_manager) = array['Person 2']
  from public.read_diary_members(pg_temp.notebook(1))
), 'The turn and the invitation role pass to the next member');
select ok((
  select count(*) = 1 and bool_and(author_name = 'Person 3')
  from public.read_shared_diary_entries(pg_temp.notebook(1))
), 'The remaining members keep reading each other’s entries');
do $$
begin
  perform public.publish_diary_draft(pg_temp.notebook(1), public.save_diary_draft(pg_temp.notebook(1), 'Going on'), 'Going on');
end;
$$;
select ok((
  select writer_name = 'Person 3' from public.read_diary_turn(pg_temp.notebook(1))
), 'The next writer can share a diary and pass it on');
select ok((
  select count(*) = 2 and not bool_or(is_writer)
  from public.read_diary_members(pg_temp.notebook(2))
), 'A notebook left with two members waits for a third');
select ok((
  select count(*) = 3 and array_agg(display_name) filter (where is_writer) = array['Person 2']
  from public.read_diary_members(pg_temp.notebook(4))
), 'A notebook the account had already left does not change');
select pg_temp.act_as(5);
select throws_ok($$
  select public.accept_diary_invite(current_setting('test.deletion_open_link'), null)
$$, 'P0002', null, 'An unused link issued by the deleted account stops working');

-- The access token stays valid until it expires, but it opens nothing.
select pg_temp.act_as(1);
select ok(
  not exists (select 1 from public.read_my_diary_groups())
  and not exists (select 1 from public.read_diary_members(pg_temp.notebook(1)))
  and not exists (select 1 from public.read_shared_diary_entries(pg_temp.notebook(1))),
  'The deleted account’s token reads nothing'
);
select throws_ok($$select public.create_diary_group('Ghost notebook', 'Ghost')$$,
  '23503', null, 'The deleted account’s token cannot create a group');
select throws_ok($$select public.set_turn_email_preference(false)$$,
  '23503', null, 'The deleted account’s token cannot store a setting');
select public.delete_diary_account();
reset role;
select ok((
  select count(*) = 3 from public.diary_groups where id::text like 'b0000000-%'
) and (
  select count(*) = 4 from auth.users where id::text like 'b1000000-%'
), 'Repeating the deletion is harmless');

-- The last two people leave as well.
set local role authenticated;
select pg_temp.act_as(5);
select public.delete_diary_account();
reset role;
select ok((
  select count(*) = 3 from auth.users where id::text like 'b1000000-%'
), 'An account that never joined a notebook can be deleted');
set local role authenticated;
do $$
begin
  for member in 2..4 loop
    perform pg_temp.act_as(member);
    perform public.delete_diary_account();
  end loop;
end;
$$;
reset role;
select ok(not exists (select 1 from auth.users where id::text like 'b1000000-%'),
  'Everyone can delete their account one after another');
select ok(not exists (select 1 from public.group_members where group_id::text like 'b0000000-%'),
  'No memberships are left behind');
select ok(not exists (select 1 from public.diary_entries where group_id::text like 'b0000000-%'),
  'No diaries are left behind');
select ok(not exists (select 1 from public.diary_groups where id::text like 'b0000000-%')
  and not exists (select 1 from diary_private.diary_invites i where not exists (
    select 1 from public.diary_groups g where g.id = i.group_id)),
  'The emptied notebooks and their links are removed too');

select * from finish();
rollback;
