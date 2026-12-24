-- Safe to run again. Run the whole file in Supabase SQL Editor (Dashboard -> SQL Editor -> New query)

-- 1. A public profile row for every signed-up user
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  name text,
  email text,
  created_at timestamp with time zone default now()
);

alter table public.profiles enable row level security;

drop policy if exists "Profiles are viewable by everyone" on public.profiles;
create policy "Profiles are viewable by everyone"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  using (auth.uid() = id);

-- 2. Automatically create a profile row whenever someone signs up
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, name, email)
  values (new.id, new.raw_user_meta_data->>'name', new.email);
  return new;
end;
$$ language plpgsql security definer set search_path = '';

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 3. People who signed up before this script get a profile too
insert into public.profiles (id, name, email)
select id, raw_user_meta_data->>'name', email from auth.users
on conflict (id) do nothing;

-- 4. Keep emails private: the app can read only id and name
revoke select on public.profiles from anon, authenticated;
grant select (id, name, created_at) on public.profiles to authenticated;

-- 5. Messages
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamp with time zone not null default now()
);
create index if not exists messages_pair_idx on public.messages (sender_id, receiver_id, created_at desc);

alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select, insert on public.messages to authenticated;

drop policy if exists "Read own conversations" on public.messages;
create policy "Read own conversations" on public.messages for select to authenticated
  using (auth.uid() in (sender_id, receiver_id));

drop policy if exists "Send as yourself" on public.messages;
create policy "Send as yourself" on public.messages for insert to authenticated
  with check (auth.uid() = sender_id);

-- 6. Real-time delivery
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

-- 7. Last seen (online status)
alter table public.profiles add column if not exists last_seen timestamptz;
grant select (last_seen) on public.profiles to authenticated;
grant update (last_seen) on public.profiles to authenticated;

create or replace function public.ping()
returns void language sql security invoker set search_path = '' as $$
  update public.profiles set last_seen = now() where id = auth.uid();
$$;

-- 8. Unread messages (old messages are marked as read the first time)
do $$ begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'messages' and column_name = 'read_at') then
    alter table public.messages add column read_at timestamptz;
    update public.messages set read_at = created_at;
  end if;
end $$;
grant update (read_at) on public.messages to authenticated;
drop policy if exists "Mark received as read" on public.messages;
create policy "Mark received as read" on public.messages for update to authenticated
  using (auth.uid() = receiver_id) with check (auth.uid() = receiver_id);

-- 9. Photos
alter table public.messages add column if not exists image_path text;
-- (the rule for empty messages is set in section 11)
-- a message can only point to a photo of this same conversation
alter table public.messages drop constraint if exists messages_image_check;
alter table public.messages add constraint messages_image_check check (
  image_path is null or image_path like sender_id::text || '/' || receiver_id::text || '/%');

-- private bucket, file path: sender_id/receiver_id/file.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-images', 'chat-images', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "Upload own chat images" on storage.objects;
create policy "Upload own chat images" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "View own chat images" on storage.objects;
create policy "View own chat images" on storage.objects for select to authenticated
  using (bucket_id = 'chat-images' and auth.uid()::text in
         ((storage.foldername(name))[1], (storage.foldername(name))[2]));

-- 10. Delete for everyone
alter table public.messages add column if not exists deleted boolean not null default false;

-- 11. Groups
create table if not exists public.groups (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 1 and 50),
  created_at timestamptz not null default now()
);
create table if not exists public.group_members (
  group_id bigint not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- security definer so that the policies below do not call each other forever
create or replace function public.is_member(gid bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid());
$$;

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
revoke all on public.groups, public.group_members from anon, authenticated;
grant select on public.groups, public.group_members to authenticated;
grant update (last_read_at) on public.group_members to authenticated;
grant delete on public.group_members to authenticated;

drop policy if exists "Members see group" on public.groups;
create policy "Members see group" on public.groups for select to authenticated using (public.is_member(id));
drop policy if exists "Members see members" on public.group_members;
create policy "Members see members" on public.group_members for select to authenticated using (public.is_member(group_id));
drop policy if exists "Mark group read" on public.group_members;
create policy "Mark group read" on public.group_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "Leave group" on public.group_members;
create policy "Leave group" on public.group_members for delete to authenticated using (user_id = auth.uid());

create or replace function public.create_group(group_name text, member_ids uuid[])
returns bigint language plpgsql security definer set search_path = '' as $$
declare gid bigint;
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  insert into public.groups (name) values (trim(group_name)) returning id into gid;
  insert into public.group_members (group_id, user_id)
  select gid, p.id from public.profiles p where p.id = auth.uid() or p.id = any(member_ids);
  return gid;
end $$;

-- A message goes to one person OR one group
alter table public.messages alter column receiver_id drop not null;
alter table public.messages add column if not exists group_id bigint references public.groups(id) on delete cascade;
alter table public.messages drop constraint if exists messages_target_check;
alter table public.messages add constraint messages_target_check check ((receiver_id is null) <> (group_id is null));
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check check (
  char_length(body) <= 2000 and (char_length(body) > 0 or image_path is not null or deleted));
alter table public.messages drop constraint if exists messages_image_check;
alter table public.messages add constraint messages_image_check check (
  image_path is null or image_path like sender_id::text || '/' || coalesce(receiver_id::text, 'g-' || group_id::text) || '/%');

drop policy if exists "Read own conversations" on public.messages;
create policy "Read own conversations" on public.messages for select to authenticated
  using (auth.uid() in (sender_id, receiver_id) or public.is_member(group_id));
drop policy if exists "Send as yourself" on public.messages;
create policy "Send as yourself" on public.messages for insert to authenticated
  with check (auth.uid() = sender_id and (group_id is null or public.is_member(group_id)));

create or replace function public.delete_message(mid bigint)
returns void language sql security definer set search_path = '' as $$
  update public.messages set deleted = true, body = '', image_path = null
  where id = mid and sender_id = auth.uid();
$$;

drop policy if exists "View own chat images" on storage.objects;
create policy "View own chat images" on storage.objects for select to authenticated
  using (bucket_id = 'chat-images' and (
    auth.uid()::text in ((storage.foldername(name))[1], (storage.foldername(name))[2])
    or case when (storage.foldername(name))[2] ~ '^g-[0-9]+$'
            then public.is_member(substr((storage.foldername(name))[2], 3)::bigint) else false end));
drop policy if exists "Delete own chat images" on storage.objects;
create policy "Delete own chat images" on storage.objects for delete to authenticated
  using (bucket_id = 'chat-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- 12. Typing indicator ("to_key" is the other person's id, or g-<group id>)
create table if not exists public.typing (
  user_id uuid not null references public.profiles(id) on delete cascade,
  to_key text not null,
  at timestamptz not null default now(),
  primary key (user_id, to_key)
);
alter table public.typing enable row level security;
revoke all on public.typing from anon, authenticated;
grant select, insert, update on public.typing to authenticated;
drop policy if exists "See typing meant for me" on public.typing;
create policy "See typing meant for me" on public.typing for select to authenticated
  using (user_id = auth.uid() or to_key = auth.uid()::text
         or case when to_key ~ '^g-[0-9]+$' then public.is_member(substr(to_key, 3)::bigint) else false end);
drop policy if exists "Add my typing" on public.typing;
create policy "Add my typing" on public.typing for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "Update my typing" on public.typing;
create policy "Update my typing" on public.typing for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
do $$ begin
  alter publication supabase_realtime add table public.typing;
exception when duplicate_object then null;
end $$;

-- 13. Push notification addresses (one per browser)
create table if not exists public.push_subscriptions (
  endpoint text primary key check (endpoint like 'https://%'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null,
  auth text not null
);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;
grant select on public.messages, public.group_members, public.groups, public.profiles to service_role;
drop policy if exists "My subscriptions" on public.push_subscriptions;
create policy "My subscriptions" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
drop policy if exists "Remove my subscriptions" on public.push_subscriptions;
create policy "Remove my subscriptions" on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

-- a browser that logs into another account moves to that account
create or replace function public.save_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language sql security definer set search_path = '' as $$
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
$$;

-- 14. Profile pictures (public bucket: anyone who has the link can see the picture)
alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles drop constraint if exists profiles_avatar_check;
alter table public.profiles add constraint profiles_avatar_check check (avatar_path is null or avatar_path like id::text || '/%');
grant select (avatar_path) on public.profiles to authenticated;
grant update (avatar_path) on public.profiles to authenticated;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg']) on conflict (id) do nothing;
drop policy if exists "Upload own avatar" on storage.objects;
create policy "Upload own avatar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- 15. Voice messages use the same private bucket as photos
update storage.buckets set allowed_mime_types = array['image/jpeg','audio/webm','audio/mp4','audio/ogg'] where id = 'chat-images';

-- 16. Reply
alter table public.messages add column if not exists reply_to bigint references public.messages(id) on delete set null;

-- 17. Reactions (empty emoji = removed)
create table if not exists public.reactions (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) <= 8),
  primary key (message_id, user_id)
);
alter table public.reactions enable row level security;
revoke all on public.reactions from anon, authenticated;
grant select, insert, update on public.reactions to authenticated;
drop policy if exists "See reactions" on public.reactions;
create policy "See reactions" on public.reactions for select to authenticated
  using (exists (select 1 from public.messages m where m.id = message_id));
drop policy if exists "React" on public.reactions;
create policy "React" on public.reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.messages m where m.id = message_id));
drop policy if exists "Change reaction" on public.reactions;
create policy "Change reaction" on public.reactions for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from public.messages m where m.id = message_id));

-- 18. Add people to a group (any member can)
create or replace function public.add_members(gid bigint, member_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member(gid) then raise exception 'Not a member of this group'; end if;
  insert into public.group_members (group_id, user_id)
  select gid, p.id from public.profiles p where p.id = any(member_ids)
  on conflict do nothing;
end $$;

-- 19. Call setup messages between two phones
create table if not exists public.call_signals (
  id bigint generated always as identity primary key,
  call_id uuid not null,
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (type in ('offer','answer','ice','end')),
  data jsonb,
  created_at timestamptz not null default now()
);
alter table public.call_signals enable row level security;
revoke all on public.call_signals from anon, authenticated;
grant select, insert, delete on public.call_signals to authenticated;
grant select on public.call_signals to service_role;
drop policy if exists "See my calls" on public.call_signals;
create policy "See my calls" on public.call_signals for select to authenticated using (auth.uid() in (from_id, to_id));
drop policy if exists "Send call signal" on public.call_signals;
create policy "Send call signal" on public.call_signals for insert to authenticated with check (from_id = auth.uid());
drop policy if exists "Clean my signals" on public.call_signals;
create policy "Clean my signals" on public.call_signals for delete to authenticated using (from_id = auth.uid());

do $$ begin alter publication supabase_realtime add table public.reactions; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table public.call_signals; exception when duplicate_object then null; end $$;

-- 20. Delete a chat for myself only (the other side keeps it)
create table if not exists public.cleared_chats (
  user_id uuid not null references public.profiles(id) on delete cascade,
  chat_key text not null,
  cleared_at timestamptz not null default now(),
  primary key (user_id, chat_key)
);
alter table public.cleared_chats enable row level security;
revoke all on public.cleared_chats from anon, authenticated;
grant select on public.cleared_chats to authenticated;
drop policy if exists "My cleared chats" on public.cleared_chats;
create policy "My cleared chats" on public.cleared_chats for select to authenticated using (user_id = auth.uid());

create or replace function public.clear_chat(p_key text)
returns void language sql security definer set search_path = '' as $$
  insert into public.cleared_chats (user_id, chat_key) values (auth.uid(), p_key)
  on conflict (user_id, chat_key) do update set cleared_at = now();
$$;

-- 21. Delete my account. Everything linked to it is removed by "on delete cascade".
create or replace function public.delete_account()
returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;

drop policy if exists "See own avatar files" on storage.objects;
create policy "See own avatar files" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Delete own avatar" on storage.objects;
create policy "Delete own avatar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- 22. My settings for each chat: pin, archive, mute, mark unread, block
create table if not exists public.chat_settings (
  user_id uuid not null references public.profiles(id) on delete cascade,
  chat_key text not null,
  pinned boolean not null default false,
  archived_at timestamptz,
  muted boolean not null default false,
  marked_unread boolean not null default false,
  blocked boolean not null default false,
  primary key (user_id, chat_key)
);
alter table public.chat_settings enable row level security;
revoke all on public.chat_settings from anon, authenticated;
grant select, insert, update on public.chat_settings to authenticated;
grant select on public.chat_settings to service_role;
drop policy if exists "My chat settings" on public.chat_settings;
create policy "My chat settings" on public.chat_settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- true if either of us has blocked the other
create or replace function public.is_blocked(other uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_settings where blocked and
    ((user_id = auth.uid() and chat_key = other::text) or (user_id = other and chat_key = auth.uid()::text)));
$$;
drop policy if exists "Send as yourself" on public.messages;
create policy "Send as yourself" on public.messages for insert to authenticated with check (
  auth.uid() = sender_id and (group_id is null or public.is_member(group_id))
  and (receiver_id is null or not public.is_blocked(receiver_id)));
drop policy if exists "Send call signal" on public.call_signals;
create policy "Send call signal" on public.call_signals for insert to authenticated
  with check (from_id = auth.uid() and not public.is_blocked(to_id));
