begin;

create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(21);

create function pg_temp.writer(member integer) returns uuid
language sql immutable as $$
  select ('81000000-0000-0000-0000-00000000000' || member)::uuid;
$$;
create function pg_temp.act_as(member integer) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.writer(member)::text, true);
$$;
create function pg_temp.share_diary(target_group uuid, diary_body text) returns uuid
language plpgsql as $$
begin
  return public.publish_diary_draft(target_group, public.save_diary_draft(target_group, diary_body), diary_body);
end;
$$;

insert into auth.users (id, email)
select pg_temp.writer(member), 'writing-rule-test-' || member || '@example.invalid'
from generate_series(1, 5) as fixtures(member);
insert into public.profiles (id, display_name)
select pg_temp.writer(member), 'Rule writer ' || member from generate_series(1, 5) as fixtures(member);

-- Member 1 belongs to both groups. Member 4 joins the first group later.
set local "test.rule_group" = '80000000-0000-0000-0000-000000000001';
set local "test.rule_other_group" = '80000000-0000-0000-0000-000000000002';
insert into public.diary_groups (id, name, created_by) values
  (current_setting('test.rule_group')::uuid, 'Rule notebook', pg_temp.writer(1)),
  (current_setting('test.rule_other_group')::uuid, 'Other rule notebook', pg_temp.writer(5));
insert into public.group_members (id, group_id, user_id, turn_position, joined_at) values
  ('82000000-0000-0000-0000-000000000101', current_setting('test.rule_group')::uuid, pg_temp.writer(1), 1, now() - interval '2 days'),
  ('82000000-0000-0000-0000-000000000102', current_setting('test.rule_group')::uuid, pg_temp.writer(2), 2, now() - interval '2 days'),
  ('82000000-0000-0000-0000-000000000103', current_setting('test.rule_group')::uuid, pg_temp.writer(3), 3, now() - interval '2 days'),
  ('82000000-0000-0000-0000-000000000201', current_setting('test.rule_other_group')::uuid, pg_temp.writer(5), 1, now() - interval '2 days'),
  ('82000000-0000-0000-0000-000000000202', current_setting('test.rule_other_group')::uuid, pg_temp.writer(1), 2, now() - interval '2 days'),
  ('82000000-0000-0000-0000-000000000203', current_setting('test.rule_other_group')::uuid, pg_temp.writer(2), 3, now() - interval '2 days');
update public.diary_groups set current_member_id = '82000000-0000-0000-0000-000000000101'
where id = current_setting('test.rule_group')::uuid;
update public.diary_groups set current_member_id = '82000000-0000-0000-0000-000000000201'
where id = current_setting('test.rule_other_group')::uuid;

set local role authenticated;
set local "request.jwt.claims" = '{}';

-- Only the current writer can start a draft.
select pg_temp.act_as(2);
select throws_ok($$
  select public.save_diary_draft(current_setting('test.rule_group')::uuid, 'Not my turn yet')
$$, '42501', null, 'A member cannot save a draft before their turn');
select pg_temp.act_as(4);
select throws_ok($$
  select public.save_diary_draft(current_setting('test.rule_group')::uuid, 'Not a member')
$$, '42501', null, 'Someone outside the group cannot save a draft');

-- Saving again replaces the text of the same draft, and that text is what gets shared.
select pg_temp.act_as(1);
do $$
begin
  perform set_config('test.rule_draft',
    public.save_diary_draft(current_setting('test.rule_group')::uuid, 'First version')::text, true);
end;
$$;
select ok(
  public.save_diary_draft(current_setting('test.rule_group')::uuid, 'Second version')
    = current_setting('test.rule_draft')::uuid,
  'Saving again keeps the same draft'
);
select ok((
  select count(*) = 1 and bool_and(body = 'Second version')
  from public.diary_entries where group_id = current_setting('test.rule_group')::uuid
), 'The latest saved text replaces the earlier one');
select throws_ok($$
  select public.publish_diary_draft(current_setting('test.rule_group')::uuid,
    current_setting('test.rule_draft')::uuid, 'First version')
$$, '40001', null, 'The earlier text can no longer be shared');
select ok(
  public.publish_diary_draft(current_setting('test.rule_group')::uuid,
    current_setting('test.rule_draft')::uuid, 'Second version') = current_setting('test.rule_draft')::uuid,
  'The latest saved text can be shared'
);

select pg_temp.act_as(2);
select ok((
  select body = 'Second version' from public.read_shared_diary_entries(
    current_setting('test.rule_group')::uuid, current_setting('test.rule_draft')::uuid)
), 'Other members read the latest saved text');

-- A shared entry stays shared once, even when the turn comes back to its author.
select pg_temp.act_as(5);
do $$
begin
  perform pg_temp.share_diary(current_setting('test.rule_other_group')::uuid, 'Other notebook diary');
end;
$$;
select pg_temp.act_as(1);
do $$
begin
  perform set_config('test.rule_invite', public.create_diary_invite(current_setting('test.rule_group')::uuid), true);
end;
$$;
select pg_temp.act_as(4);
do $$
begin
  perform public.accept_diary_invite(current_setting('test.rule_invite'), null);
end;
$$;
do $$
begin
  for member in 2..4 loop
    perform pg_temp.act_as(member);
    perform pg_temp.share_diary(current_setting('test.rule_group')::uuid, 'Diary from writer ' || member);
  end loop;
end;
$$;
select pg_temp.act_as(1);
select ok((
  select is_my_turn from public.read_diary_turn(current_setting('test.rule_group')::uuid)
), 'The turn returns to the first writer after a full round');
select throws_ok($$
  select public.publish_diary_draft(current_setting('test.rule_group')::uuid,
    current_setting('test.rule_draft')::uuid, 'Second version')
$$, 'P0002', null, 'A shared entry cannot be shared again on a later turn');
select ok((
  select is_my_turn from public.read_diary_turn(current_setting('test.rule_group')::uuid)
), 'The rejected request leaves the turn where it was');
select pg_temp.act_as(4);
select ok(not exists (
  select 1 from public.read_shared_diary_entries(
    current_setting('test.rule_group')::uuid, current_setting('test.rule_draft')::uuid)
), 'The member who joined later still cannot read the earlier entry');

-- A reader of two groups gets each group's entries separately.
select pg_temp.act_as(1);
select ok((
  select count(*) = 4 and bool_and(body <> 'Other notebook diary')
  from public.read_shared_diary_entries(current_setting('test.rule_group')::uuid)
) and (
  select count(*) = 1 and bool_and(body = 'Other notebook diary')
  from public.read_shared_diary_entries(current_setting('test.rule_other_group')::uuid)
), 'The lists of two groups with a common member never mix');
select ok(not exists (
  select 1 from public.read_shared_diary_entries(
    current_setting('test.rule_other_group')::uuid, current_setting('test.rule_draft')::uuid)
), 'An entry cannot be opened through another group of the same reader');

-- A draft belongs to the membership that wrote it.
do $$
begin
  perform set_config('test.rule_old_draft',
    public.save_diary_draft(current_setting('test.rule_group')::uuid, 'Draft before leaving')::text, true);
  perform public.leave_diary_group(current_setting('test.rule_group')::uuid, '82000000-0000-0000-0000-000000000101');
end;
$$;
select pg_temp.act_as(2);
do $$
begin
  perform set_config('test.rule_rejoin_invite', public.create_diary_invite(current_setting('test.rule_group')::uuid), true);
end;
$$;
select pg_temp.act_as(1);
do $$
begin
  perform public.accept_diary_invite(current_setting('test.rule_rejoin_invite'), null);
end;
$$;
do $$
begin
  for member in 2..4 loop
    perform pg_temp.act_as(member);
    perform pg_temp.share_diary(current_setting('test.rule_group')::uuid, 'Second diary from writer ' || member);
  end loop;
end;
$$;
select pg_temp.act_as(1);
select ok((
  select is_my_turn from public.read_diary_turn(current_setting('test.rule_group')::uuid)
), 'The rejoined member receives a turn');
select throws_ok($$
  select public.publish_diary_draft(current_setting('test.rule_group')::uuid,
    current_setting('test.rule_old_draft')::uuid, 'Draft before leaving')
$$, 'P0002', null, 'A draft written before leaving cannot be shared after rejoining');
select ok((
  select is_my_turn from public.read_diary_turn(current_setting('test.rule_group')::uuid)
), 'The rejected old draft does not pass the turn on');

-- Turns, entries and memberships change only through the checked functions.
select throws_ok($$
  update public.diary_groups set current_member_id = null where id = current_setting('test.rule_group')::uuid
$$, '42501', null, 'A member cannot rewrite the turn directly');
select throws_ok($$
  update public.diary_entries set body = 'Rewritten' where group_id = current_setting('test.rule_group')::uuid
$$, '42501', null, 'A member cannot rewrite an entry directly');
select throws_ok($$
  delete from public.diary_entries where group_id = current_setting('test.rule_group')::uuid
$$, '42501', null, 'A member cannot delete an entry directly');
select throws_ok($$
  update public.group_members set left_at = now() where group_id = current_setting('test.rule_group')::uuid
$$, '42501', null, 'A member cannot end a membership directly');
select throws_ok($$
  insert into public.group_members (group_id, user_id, turn_position)
  values (current_setting('test.rule_other_group')::uuid, pg_temp.writer(4), 4)
$$, '42501', null, 'A member cannot add a membership directly');

reset role;
select * from finish();
rollback;
