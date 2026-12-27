-- A name made only of characters that draw nothing looks blank to the other members.
create function diary_private.clean_display_name(raw_name text)
returns text
language plpgsql immutable security invoker set search_path = ''
as $$
declare
  clean_name text := regexp_replace(raw_name, '^[[:space:]　]+|[[:space:]　]+$', '', 'g');
  -- Spaces, controls, zero-width and direction marks, fillers, variation selectors and tags.
  undrawn constant text := '[[:space:][:cntrl:]\u0080-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5'
    '\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0'
    '\U000e0000-\U000e01ef]';
begin
  if clean_name is null or char_length(clean_name) not between 1 and 80
    or regexp_replace(clean_name, undrawn, '', 'g') = '' then
    raise exception using errcode = '22023', message = 'Enter a display name.';
  end if;
  return clean_name;
end;
$$;

-- Retain an existing display name, including when profile creation races.
create or replace function diary_private.ensure_diary_profile(user_id uuid, display_name text)
returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles p where p.id = user_id) then
    return;
  end if;
  insert into public.profiles (id, display_name)
  values (user_id, diary_private.clean_display_name(display_name))
  on conflict (id) do nothing;
end;
$$;

create function diary_private.update_display_name(new_name text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  reader_id uuid := auth.uid();
  clean_name text;
begin
  if reader_id is null then
    raise exception using errcode = '42501', message = 'Sign in to change your name.';
  end if;

  clean_name := diary_private.clean_display_name(new_name);
  update public.profiles set display_name = clean_name where id = reader_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Create or join a group first.';
  end if;
  return clean_name;
end;
$$;

create function public.update_display_name(new_name text)
returns text
language sql security invoker set search_path = ''
as $$
  select diary_private.update_display_name(new_name);
$$;

revoke all on function diary_private.clean_display_name(text) from public, anon, authenticated;
revoke all on function diary_private.update_display_name(text),
  public.update_display_name(text) from public, anon, authenticated;
grant execute on function diary_private.update_display_name(text),
  public.update_display_name(text) to authenticated;
