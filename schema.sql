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
