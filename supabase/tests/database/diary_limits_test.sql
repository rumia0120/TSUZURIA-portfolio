begin;

create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(32);

create function pg_temp.person(member integer) returns uuid
language sql immutable as $$
  select ('a1000000-0000-0000-0000-00000000000' || member)::uuid;
$$;
create function pg_temp.act_as(member integer) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.person(member)::text, true);
$$;

insert into auth.users (id, email)
select pg_temp.person(member), 'diary-limit-test-' || member || '@example.invalid'
from generate_series(1, 6) as fixtures(member);
insert into public.profiles (id, display_name)
select pg_temp.person(member), 'Limit writer ' || member from generate_series(1, 4) as fixtures(member);

set local "test.limit_group" = 'a0000000-0000-0000-0000-000000000001';
insert into public.diary_groups (id, name, created_by)
values (current_setting('test.limit_group')::uuid, 'Limit test notebook', pg_temp.person(1));
insert into public.group_members (id, group_id, user_id, turn_position)
select ('a2000000-0000-0000-0000-00000000000' || member)::uuid, current_setting('test.limit_group')::uuid,
  pg_temp.person(member), member
from generate_series(1, 3) as fixtures(member);
update public.diary_groups set current_member_id = 'a2000000-0000-0000-0000-000000000001'
where id = current_setting('test.limit_group')::uuid;

select ok(
  not has_function_privilege('anon', 'public.update_display_name(text)', 'execute')
  and not has_function_privilege('authenticated', 'diary_private.require_group_slot(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'diary_private.clean_display_name(text)', 'execute'),
  'Names change only through the checked function'
);

-- Diary length. Characters are counted, not bytes.
set local role authenticated;
set local "request.jwt.claims" = '{}';
select pg_temp.act_as(1);
do $$
begin
  perform set_config('test.limit_draft',
    public.save_diary_draft(current_setting('test.limit_group')::uuid, repeat('あ', 10000))::text, true);
end;
$$;
select ok((
  select char_length(body) = 10000 from public.diary_entries where id = current_setting('test.limit_draft')::uuid
), 'A diary can have 10,000 characters');
select throws_ok($$
  select public.save_diary_draft(current_setting('test.limit_group')::uuid, repeat('あ', 10001))
$$, '22001', null, 'A diary cannot have 10,001 characters');
select ok((
  select char_length(body) = 10000 from public.diary_entries where id = current_setting('test.limit_draft')::uuid
), 'The refused text leaves the saved draft as it was');
select throws_ok($$
  select public.save_diary_draft(current_setting('test.limit_group')::uuid, ' 　 ')
$$, '22023', null, 'A diary of only spaces is still refused');
reset role;
select throws_ok($$
  insert into public.diary_entries (group_id, author_member_id, body)
  values (current_setting('test.limit_group')::uuid, 'a2000000-0000-0000-0000-000000000002', repeat('a', 10001))
$$, '23514', null, 'The table itself also refuses a longer diary');

-- Unused links per group.
set local role authenticated;
do $$
begin
  for link in 1..10 loop
    perform set_config('test.limit_link_' || link, public.create_diary_invite(current_setting('test.limit_group')::uuid), true);
  end loop;
end;
$$;
select throws_ok($$
  select public.create_diary_invite(current_setting('test.limit_group')::uuid)
$$, '54000', null, 'A group can have ten unused links at a time');
reset role;
update diary_private.diary_invites set expires_at = now() - interval '1 minute'
where token_hash = sha256(convert_to(current_setting('test.limit_link_1'), 'UTF8'));
set local role authenticated;
select ok(
  public.create_diary_invite(current_setting('test.limit_group')::uuid) ~ '^[0-9a-f]{64}$',
  'An expired link does not count against the cap'
);
reset role;
select ok((
  select count(*) = 10 and bool_and(expires_at > clock_timestamp())
  from diary_private.diary_invites where group_id = current_setting('test.limit_group')::uuid
), 'Issuing a link clears the expired one away');

-- Groups per account. Person 4 creates nineteen and joins one.
set local role authenticated;
select pg_temp.act_as(4);
do $$
begin
  for group_number in 1..19 loop
    perform public.create_diary_group('Notebook ' || group_number, null,
      ('a3000000-0000-0000-0000-0000000000' || lpad(group_number::text, 2, '0'))::uuid);
  end loop;
end;
$$;
select ok(
  public.accept_diary_invite(current_setting('test.limit_link_2'), null) = current_setting('test.limit_group')::uuid,
  'An account can be in twenty groups'
);
select throws_ok($$
  select public.create_diary_group('One too many', null, 'a3000000-0000-0000-0000-000000000020')
$$, '54000', null, 'An account in twenty groups cannot create another');
select ok(
  public.create_diary_group('Notebook 19', null, 'a3000000-0000-0000-0000-000000000019')
    = 'a3000000-0000-0000-0000-000000000019'::uuid,
  'Repeating the request for an existing group still succeeds at the cap'
);
reset role;
select ok(not exists (
  select 1 from public.diary_groups where id = 'a3000000-0000-0000-0000-000000000020'
), 'The refused group leaves nothing behind');

-- A second notebook has a free seat, but person 4 has no free slot.
insert into public.diary_groups (id, name, created_by)
values ('a0000000-0000-0000-0000-000000000002', 'Second limit notebook', pg_temp.person(2));
insert into public.group_members (group_id, user_id, turn_position)
values ('a0000000-0000-0000-0000-000000000002', pg_temp.person(2), 1);
set local role authenticated;
select pg_temp.act_as(2);
do $$
begin
  perform set_config('test.limit_second_link', public.create_diary_invite('a0000000-0000-0000-0000-000000000002'), true);
  perform set_config('test.limit_third_link', public.create_diary_invite('a0000000-0000-0000-0000-000000000002'), true);
end;
$$;
select pg_temp.act_as(4);
select throws_ok($$
  select public.accept_diary_invite(current_setting('test.limit_second_link'), null)
$$, '54000', null, 'An account in twenty groups cannot join another');
do $$
begin
  perform public.leave_diary_group('a3000000-0000-0000-0000-000000000001', m.id)
  from public.group_members m where m.group_id = 'a3000000-0000-0000-0000-000000000001';
end;
$$;
select ok(
  public.accept_diary_invite(current_setting('test.limit_second_link'), null) = 'a0000000-0000-0000-0000-000000000002'::uuid,
  'Leaving a group frees a slot, and the refused attempt did not use up the link'
);

-- A notebook with enough members but no writer recovers with the next join.
reset role;
update public.diary_groups set current_member_id = null where id = current_setting('test.limit_group')::uuid;
set local role authenticated;
select pg_temp.act_as(5);
select public.accept_diary_invite(current_setting('test.limit_link_3'), ' はる ');
select ok((
  select writer_name = 'Limit writer 1' from public.read_diary_turn(current_setting('test.limit_group')::uuid)
), 'A join gives the turn to the first member when nobody has it');

-- Display names.
select ok((
  select display_name = 'はる' from public.profiles where id = auth.uid()
), 'Spaces around a new name are removed');
select ok(public.update_display_name('　はるか ') = 'はるか', 'A name can be corrected');
select pg_temp.act_as(2);
select ok(exists (
  select 1 from public.read_diary_members(current_setting('test.limit_group')::uuid) where display_name = 'はるか'
), 'Other members see the corrected name');
select pg_temp.act_as(5);
select throws_ok($$select public.update_display_name(null)$$, '22023', null, 'A name is required');
select throws_ok($$select public.update_display_name(' 　 ')$$, '22023', null, 'A name of only spaces is refused');
select throws_ok($$select public.update_display_name(repeat('あ', 81))$$, '22023', null, 'A name cannot have 81 characters');
select throws_ok(format('select public.update_display_name(%L)', U&'\200B\200D\2060\FEFF'),
  '22023', null, 'A name of only zero-width characters is refused');
select throws_ok(format('select public.update_display_name(%L)', U&'\3164\2800\00A0\00AD'),
  '22023', null, 'A name of only blank-looking characters is refused');
select throws_ok(format('select public.update_display_name(%L)', U&'\202E\FE0F\+0E0041'),
  '22023', null, 'A name of only direction marks, variation selectors and tags is refused');
select ok(
  public.update_display_name(U&'\2764\FE0F') = U&'\2764\FE0F'
  and public.update_display_name(U&'\+01F469\200D\+01F4BB') = U&'\+01F469\200D\+01F4BB',
  'Emoji that contain such characters are kept as typed'
);
select ok((
  select bool_and(public.update_display_name(candidate) = candidate)
  from unnest(array['a', '1', '々', '한', 'é', 'Å', 'ｱ', '-']) as names(candidate)
), 'Short visible names in any script are accepted');

select pg_temp.act_as(6);
select throws_ok($$select public.update_display_name('Nobody yet')$$,
  'P0002', null, 'Without a profile there is no name to correct');
select throws_ok(format('select public.create_diary_group(%L, %L)', 'Blank owner', U&'\200B'),
  '22023', null, 'A blank-looking name is refused when creating a group');
select throws_ok(format('select public.accept_diary_invite(%L, %L)', current_setting('test.limit_third_link'), U&'\3164'),
  '22023', null, 'A blank-looking name is refused when joining');
select ok(not exists (
  select 1 from public.profiles where id = auth.uid()
), 'The refused names leave no profile');
set local "request.jwt.claim.sub" = '';
select throws_ok($$select public.update_display_name('Nobody')$$,
  '42501', null, 'Changing a name requires a user identity');

reset role;
select * from finish();
rollback;
