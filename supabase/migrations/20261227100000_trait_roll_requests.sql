-- Trait roll requests: a player asks for a trait roll from their character's sheet, staff roll it in
-- the Weighted Roller desktop app, and the result comes back to the sheet and the player's Inbox.
--
--   * trait_roll_requests: one row per request. Players read their own, admins read all. Nobody
--     writes directly: only the functions below change it, and none of the player functions takes
--     a result, so a player can never set one.
--   * Open requests ('pending', or 'claimed' while an admin is rolling it) are one per character.
--   * The app signs in as the admin (Discord, like the site) with the public anon key, and calls
--     admin_trait_roll_queue / admin_claim_trait_roll / admin_record_trait_roll /
--     admin_decline_trait_roll. Each starts with require_admin().
--   * The roll's odds and the roller list it came from go in trait_roll_details, which only admins
--     can read, so the private weights can't be worked out from the site. Players see trait names.
--   * Results are recorded, not written into the sheet: the player adds them on the Traits step, so
--     slot limits and combo checks still apply.
--   * An account roll lock (roll_locks) blocks new requests. Everything is logged in roll_events,
--     and the player gets an Inbox message when a request is rolled or declined.
--
-- Run once in the SQL Editor after 20261226100000_all_for_one.sql.

-- ───────────────────────────── Tables ─────────────────────────────

create table if not exists public.trait_roll_requests (
	id uuid primary key default gen_random_uuid(),
	character_id uuid not null references public.characters (id) on delete cascade,
	owner_id uuid not null references public.profiles (id) on delete cascade,
	-- Why the player is asking (e.g. "Extra trait slot from the winter event").
	note text not null default '' check (char_length(note) <= 1000),
	status text not null default 'pending' check (status in ('pending', 'claimed', 'rolled', 'declined', 'cancelled')),
	claimed_by uuid references public.profiles (id) on delete set null,
	claimed_at timestamptz,
	-- What the player sees: [{"name": "Body Of Adaptation"}, ...]
	results jsonb not null default '[]'::jsonb check (jsonb_typeof(results) = 'array'),
	-- Staff's message to the player: shown with the result, or the reason for a decline.
	staff_note text not null default '' check (char_length(staff_note) <= 1000),
	decided_by uuid references public.profiles (id) on delete set null,
	decided_at timestamptz,
	created_at timestamptz not null default now()
);

create unique index if not exists trait_roll_requests_one_open
	on public.trait_roll_requests (character_id) where status in ('pending', 'claimed');
create index if not exists trait_roll_requests_owner_idx on public.trait_roll_requests (owner_id, created_at desc);
create index if not exists trait_roll_requests_character_idx on public.trait_roll_requests (character_id, created_at desc);

-- Admin-only: how each result was rolled (roller list, odds at the time, staff edits).
create table if not exists public.trait_roll_details (
	request_id uuid primary key references public.trait_roll_requests (id) on delete cascade,
	list_name text not null default '' check (char_length(list_name) <= 200),
	-- [{"name": "...", "probability": 4.2, "edited": false}, ...] as the app sent it.
	detail jsonb not null default '[]'::jsonb check (jsonb_typeof(detail) = 'array'),
	recorded_by uuid references public.profiles (id) on delete set null,
	recorded_at timestamptz not null default now()
);

alter table public.trait_roll_requests enable row level security;
alter table public.trait_roll_details enable row level security;

drop policy if exists "own or admin reads trait roll requests" on public.trait_roll_requests;
create policy "own or admin reads trait roll requests" on public.trait_roll_requests
	for select to authenticated using (owner_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists "admins read trait roll details" on public.trait_roll_details;
create policy "admins read trait roll details" on public.trait_roll_details
	for select to authenticated using ((select public.is_admin()));

revoke all on public.trait_roll_requests, public.trait_roll_details from anon;
revoke insert, update, delete, truncate on public.trait_roll_requests, public.trait_roll_details from authenticated;
grant select on public.trait_roll_requests, public.trait_roll_details to authenticated;


-- ───────────────────────────── Players ─────────────────────────────

-- Asks staff for a trait roll for one of the player's own characters.
create or replace function public.request_trait_roll(p_character uuid, p_note text default '')
returns public.trait_roll_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
	uid uuid := auth.uid();
	c public.characters;
	r public.trait_roll_requests;
begin
	if uid is null then
		raise exception 'Log in first.' using errcode = '42501';
	end if;
	select * into c from public.characters where id = p_character;
	if c.id is null or c.owner_id is distinct from uid then
		raise exception 'Character not found.' using errcode = '42501';
	end if;
	if c.status = 'denied' then
		raise exception 'This character was denied and is locked.';
	end if;
	if exists (select 1 from public.roll_locks where owner_id = uid) then
		raise exception 'An admin has locked rolling on your account. Ask an admin if you think this is a mistake.';
	end if;
	if exists (select 1 from public.trait_roll_requests where character_id = c.id and status in ('pending', 'claimed')) then
		raise exception 'This character already has a trait roll waiting for staff.';
	end if;

	insert into public.trait_roll_requests (character_id, owner_id, note)
	values (c.id, uid, left(btrim(coalesce(p_note, '')), 1000))
	returning * into r;
	perform public.log_roll_event(uid, 'trait_requested', jsonb_build_object('request', r.id, 'character', c.id));
	return r;
end;
$$;

-- Withdraws a request staff haven't started rolling yet.
create or replace function public.cancel_trait_roll_request(p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
	uid uuid := auth.uid();
	r public.trait_roll_requests;
begin
	select * into r from public.trait_roll_requests where id = p_request for update;
	if r.id is null or r.owner_id is distinct from uid then
		raise exception 'Request not found.' using errcode = '42501';
	end if;
	if r.status = 'claimed' then
		raise exception 'Staff are rolling this one right now, so it can''t be cancelled.';
	end if;
	if r.status <> 'pending' then
		raise exception 'This request is already finished.';
	end if;
	update public.trait_roll_requests set status = 'cancelled', decided_at = now() where id = r.id;
	perform public.log_roll_event(uid, 'trait_cancelled', jsonb_build_object('request', r.id));
end;
$$;


-- ───────────────────────────── Admins (the Weighted Roller app and the admin panel) ─────────────────────────────

-- A claim older than this can be taken over by another admin (e.g. the app was closed mid-roll).
create or replace function public.trait_roll_claim_timeout()
returns interval
language sql
immutable
set search_path = ''
as $$
	select interval '30 minutes';
$$;

-- Open requests, oldest first, with what staff need to roll them.
create or replace function public.admin_trait_roll_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	perform public.require_admin();
	return coalesce((
		select jsonb_agg(jsonb_build_object(
			'id', r.id,
			'status', r.status,
			'note', r.note,
			'createdAt', r.created_at,
			'claimedAt', r.claimed_at,
			'claimedBy', cp.display_name,
			'claimedByMe', coalesce(r.claimed_by = auth.uid(), false),
			'characterId', c.id,
			'characterName', c.name,
			'characterStatus', c.status,
			'characterKind', c.kind,
			'ownerId', r.owner_id,
			'ownerName', p.display_name,
			'traits', coalesce((
				select jsonb_agg(t ->> 'name')
				from jsonb_array_elements(case when jsonb_typeof(c.sheet -> 'traits') = 'array' then c.sheet -> 'traits' else '[]'::jsonb end) t
			), '[]'::jsonb)
		) order by r.created_at)
		from public.trait_roll_requests r
		join public.characters c on c.id = r.character_id
		left join public.profiles p on p.id = r.owner_id
		left join public.profiles cp on cp.id = r.claimed_by
		where r.status in ('pending', 'claimed')
	), '[]'::jsonb);
end;
$$;

-- Marks a request as being rolled by this admin, so two admins don't roll the same one.
create or replace function public.admin_claim_trait_roll(p_request uuid)
returns public.trait_roll_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
	r public.trait_roll_requests;
	who text;
begin
	perform public.require_admin();
	perform public.ensure_profile();
	select * into r from public.trait_roll_requests where id = p_request for update;
	if r.id is null then
		raise exception 'Request not found.';
	end if;
	if r.status not in ('pending', 'claimed') then
		raise exception 'This request is already finished.';
	end if;
	if r.status = 'claimed' and r.claimed_by is distinct from auth.uid()
		and r.claimed_at > now() - public.trait_roll_claim_timeout() then
		select display_name into who from public.profiles where id = r.claimed_by;
		raise exception '% is rolling this one right now.', coalesce(who, 'Another admin');
	end if;
	update public.trait_roll_requests set status = 'claimed', claimed_by = auth.uid(), claimed_at = now()
	where id = r.id returning * into r;
	return r;
end;
$$;

-- Puts a claimed request back in the queue without a result.
create or replace function public.admin_release_trait_roll(p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
	perform public.require_admin();
	update public.trait_roll_requests set status = 'pending', claimed_by = null, claimed_at = null
	where id = p_request and status = 'claimed';
end;
$$;

-- Records the result. p_results is the list the player sees: [{"name": "..."}] or ["..."], 1 to 20
-- names. p_detail (admin-only) can hold the odds per result as rolled; p_list names the roller list.
create or replace function public.admin_record_trait_roll(
	p_request uuid,
	p_results jsonb,
	p_note text default '',
	p_detail jsonb default '[]'::jsonb,
	p_list text default ''
)
returns public.trait_roll_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
	r public.trait_roll_requests;
	clean jsonb;
	who text;
begin
	perform public.require_admin();
	perform public.ensure_profile();
	select * into r from public.trait_roll_requests where id = p_request for update;
	if r.id is null then
		raise exception 'Request not found.';
	end if;
	if r.status not in ('pending', 'claimed') then
		raise exception 'This request is already finished.';
	end if;
	if r.status = 'claimed' and r.claimed_by is distinct from auth.uid()
		and r.claimed_at > now() - public.trait_roll_claim_timeout() then
		select display_name into who from public.profiles where id = r.claimed_by;
		raise exception '% is rolling this one right now.', coalesce(who, 'Another admin');
	end if;

	if jsonb_typeof(p_results) is distinct from 'array' then
		raise exception 'The result must be a list of traits.';
	end if;
	select coalesce(jsonb_agg(jsonb_build_object('name', n) order by ord), '[]'::jsonb) into clean
	from (
		select btrim(case when jsonb_typeof(e) = 'string' then e #>> '{}' else e ->> 'name' end) as n, ord
		from jsonb_array_elements(p_results) with ordinality as x (e, ord)
	) names
	where coalesce(n, '') <> '';
	if jsonb_array_length(clean) = 0 then
		raise exception 'Roll at least one trait before sending.';
	end if;
	if jsonb_array_length(clean) > 20 then
		raise exception 'A trait roll can send at most 20 traits.';
	end if;
	if exists (select 1 from jsonb_array_elements(clean) e where char_length(e ->> 'name') > 120) then
		raise exception 'Trait names can be at most 120 characters.';
	end if;

	update public.trait_roll_requests set
		status = 'rolled',
		results = clean,
		staff_note = left(btrim(coalesce(p_note, '')), 1000),
		claimed_by = coalesce(claimed_by, auth.uid()),
		claimed_at = coalesce(claimed_at, now()),
		decided_by = auth.uid(),
		decided_at = now()
	where id = r.id returning * into r;

	insert into public.trait_roll_details (request_id, list_name, detail, recorded_by)
	values (r.id, left(coalesce(p_list, ''), 200), case when jsonb_typeof(p_detail) = 'array' then p_detail else '[]'::jsonb end, auth.uid())
	on conflict (request_id) do update set list_name = excluded.list_name, detail = excluded.detail,
		recorded_by = excluded.recorded_by, recorded_at = now();

	perform public.log_roll_event(r.owner_id, 'trait_rolled',
		jsonb_build_object('request', r.id, 'character', r.character_id, 'results', clean, 'list', p_list));
	return r;
end;
$$;

-- Declines a request with a reason the player sees.
create or replace function public.admin_decline_trait_roll(p_request uuid, p_reason text default '')
returns public.trait_roll_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
	r public.trait_roll_requests;
begin
	perform public.require_admin();
	perform public.ensure_profile();
	update public.trait_roll_requests set
		status = 'declined',
		staff_note = left(btrim(coalesce(p_reason, '')), 1000),
		decided_by = auth.uid(),
		decided_at = now()
	where id = p_request and status in ('pending', 'claimed')
	returning * into r;
	if r.id is null then
		raise exception 'Request not found, or already finished.';
	end if;
	perform public.log_roll_event(r.owner_id, 'trait_declined', jsonb_build_object('request', r.id, 'reason', r.staff_note));
	return r;
end;
$$;


-- ───────────────────────────── Inbox ─────────────────────────────

alter table public.inbox drop constraint if exists inbox_kind_check;
alter table public.inbox add constraint inbox_kind_check check (kind in (
	'character', 'evolution', 'equipment', 'family', 'perks', 'join', 'tryout', 'inheritance',
	'sealed_access', 'mafo', 'encryption', 'override', 'note', 'removed', 'roll_lock', 'grant', 'points',
	'todo_join', 'todo_tryout', 'todo_pick', 'trait_roll'));

create or replace function public.inbox_trait_roll()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
	c public.characters;
begin
	if new.status is not distinct from old.status or new.status not in ('rolled', 'declined') then
		return null;
	end if;
	select * into c from public.characters where id = new.character_id;
	perform public.inbox_add(
		new.owner_id, 'trait_roll',
		case when new.status = 'rolled' then 'approved' else 'denied' end,
		coalesce(nullif(c.name, ''), 'Your character'),
		case when new.status = 'rolled'
			then 'Rolled: ' || (select string_agg(e ->> 'name', ', ' order by ord) from jsonb_array_elements(new.results) with ordinality as x (e, ord))
			else 'Trait roll declined' end,
		new.staff_note,
		-- The sheet's Traits step, where the player adds what they rolled (approved characters too).
		'submit/?id=' || new.character_id,
		'trait_roll_requests:' || new.id);
	return null;
end;
$$;

drop trigger if exists inbox_trait_roll on public.trait_roll_requests;
create trigger inbox_trait_roll after update on public.trait_roll_requests
	for each row execute function public.inbox_trait_roll();


-- ───────────────────────────── Permissions ─────────────────────────────

revoke execute on function public.request_trait_roll(uuid, text) from public, anon;
revoke execute on function public.cancel_trait_roll_request(uuid) from public, anon;
revoke execute on function public.trait_roll_claim_timeout() from public, anon, authenticated;
revoke execute on function public.admin_trait_roll_queue() from public, anon;
revoke execute on function public.admin_claim_trait_roll(uuid) from public, anon;
revoke execute on function public.admin_release_trait_roll(uuid) from public, anon;
revoke execute on function public.admin_record_trait_roll(uuid, jsonb, text, jsonb, text) from public, anon;
revoke execute on function public.admin_decline_trait_roll(uuid, text) from public, anon;
revoke execute on function public.inbox_trait_roll() from public, anon, authenticated;

grant execute on function public.request_trait_roll(uuid, text) to authenticated;
grant execute on function public.cancel_trait_roll_request(uuid) to authenticated;
grant execute on function public.admin_trait_roll_queue() to authenticated;
grant execute on function public.admin_claim_trait_roll(uuid) to authenticated;
grant execute on function public.admin_release_trait_roll(uuid) to authenticated;
grant execute on function public.admin_record_trait_roll(uuid, jsonb, text, jsonb, text) to authenticated;
grant execute on function public.admin_decline_trait_roll(uuid, text) to authenticated;
