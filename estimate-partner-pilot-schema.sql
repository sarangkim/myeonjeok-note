create table if not exists public.estimate_partner_inquiries (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.user_profiles(user_id),
  partner_slug text not null,
  name text not null,
  phone text not null,
  address text not null,
  memo text not null default '',
  created_at timestamptz not null default now()
);

alter table public.estimate_partner_inquiries enable row level security;

revoke all on table public.estimate_partner_inquiries from public, anon, authenticated;
grant select, insert on table public.estimate_partner_inquiries to service_role;

create index if not exists estimate_partner_inquiries_owner_idx
on public.estimate_partner_inquiries (owner_user_id, partner_slug, created_at desc);
