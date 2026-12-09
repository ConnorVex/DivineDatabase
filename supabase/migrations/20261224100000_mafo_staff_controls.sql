-- M:AFO staff controls.
--
-- 1. Ability decay is counted in RP by staff instead of by the clock. Every stored Ability has an
--    "RP used" counter. Staff take off one RP (for one Ability, or for all of a holder's Abilities at
--    once), and when the counter reaches the holder's decay limit (3, +2 per Ability Preservation
--    upgrade) the Ability decays. A step back undoes it. With Ability Stabilization nothing decays
--    any more, and Abilities that already decayed stay decayed.
-- 2. Staff (admins) can edit storage directly: add a power by hand, fix a stored power's name, tier,
--    slots, MQP or source, and remove one. The holder's MQP follows: adding gives the MQP, editing
--    the MQP gives or takes the difference, and removing can take it back.
--
-- Existing stored Abilities: ones the old clock had already decayed stay decayed; the rest start
-- with 0 RP used.

-- ───────────────────────────── Columns ─────────────────────────────

alter table public.mafo_items add column if not exists rp_used int not null default 0;
alter table public.mafo_items add column if not exists decayed_at timestamptz;
alter table public.mafo_items drop constraint if exists mafo_items_rp_used_check;
alter table public.mafo_items add constraint mafo_items_rp_used_check check (rp_used >= 0);

-- Carry over what the old clock decided (this still uses the old mafo_decayed, replaced below).
update public.mafo_items i
set decayed_at = i.stolen_at + make_interval(days => coalesce((public.mafo_capacity(i.holder_character, i.holder_card) ->> 'decayRp')::int, 3)),
	rp_used = coalesce((public.mafo_capacity(i.holder_character, i.holder_card) ->> 'decayRp')::int, 3)
where i.kind = 'ability' and i.status = 'stored' and i.decayed_at is null
	and public.mafo_decayed(i, public.mafo_capacity(i.holder_character, i.holder_card));

-- ───────────────────────────── Decay ─────────────────────────────

-- Whether a stored Ability has decayed: staff counted its RP down to the limit.
create or replace function public.mafo_decayed(i public.mafo_items, cap jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
	select i.kind = 'ability' and i.status = 'stored' and i.decayed_at is not null;
$$;

-- Staff: an RP went by (p_change 1) or undo one (p_change -1). p_item null means every stored
-- Ability of this holder that hasn't decayed (or, for an undo, every stored Ability). Returns how
-- many Abilities changed and how many decayed because of it.
create or replace function public.mafo_staff_tick(p_holder uuid, p_card text, p_item bigint, p_change int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	cap jsonb;
	lim int;
	i public.mafo_items;
	n int := 0;
	gone int := 0;
	used int;
begin
	if not public.is_admin() then
		raise exception 'Only staff can count decay.' using errcode = '42501';
	end if;
	if p_change not in (1, -1) then
		raise exception 'Count one RP at a time.' using errcode = '22023';
	end if;
	cap := public.mafo_capacity(p_holder, p_card);
	if cap is null then
		raise exception 'That card isn''t an M:AFO.' using errcode = 'P0001';
	end if;
	if p_change > 0 and cap ->> 'stableSince' is not null then
		raise exception 'Ability Stabilization: stored Abilities don''t decay any more.' using errcode = 'P0001';
	end if;
	lim := coalesce((cap ->> 'decayRp')::int, 3);
	if p_item is not null and not exists (
		select 1 from public.mafo_items where id = p_item and holder_character = p_holder and holder_card = p_card and kind = 'ability' and status = 'stored'
	) then
		raise exception 'That isn''t a stored Ability on this M:AFO.' using errcode = 'P0001';
	end if;

	for i in
		select * from public.mafo_items
		where holder_character = p_holder and holder_card = p_card and kind = 'ability' and status = 'stored'
			and (p_item is null or id = p_item)
			and (p_change < 0 or decayed_at is null)
		order by id
		for update
	loop
		used := least(greatest(i.rp_used + p_change, 0), lim);
		if used = i.rp_used and (p_change > 0 or i.decayed_at is null) then
			continue;
		end if;
		update public.mafo_items
		set rp_used = used,
			decayed_at = case when used >= lim then coalesce(decayed_at, now()) else null end
		where id = i.id;
		n := n + 1;
		if used >= lim and i.decayed_at is null then
			gone := gone + 1;
		end if;
	end loop;
	return jsonb_build_object('changed', n, 'decayed', gone);
end;
$$;

-- ───────────────────────────── Staff: edit storage ─────────────────────────────

-- Takes back up to p_amount MQP, never more than the holder has left (spent MQP stays spent).
create or replace function public.mafo_take_mqp(p_character uuid, p_card text, p_amount int, p_reason text)
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	have int;
	take int;
begin
	select balance into have from public.character_points where character_id = p_character and card_key = p_card and currency = 'MQP';
	take := least(coalesce(p_amount, 0), coalesce(have, 0));
	if take > 0 then
		perform public.points_add(p_character, p_card, 'MQP', -take, 'mafo',
			case when take < p_amount then format('%s (%s of %s MQP: the rest was already spent)', p_reason, take, p_amount) else p_reason end, auth.uid()::text);
	end if;
	return take;
end;
$$;

-- The card a power added by hand carries, so it can be given to someone later like a stolen one.
create or replace function public.mafo_manual_card(p_kind text, p_tier text, p_name text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
	select jsonb_build_object(
		'key', substr(md5(random()::text || clock_timestamp()::text), 1, 8),
		'system', case p_kind when 'quirk' then 'quirk' when 'ability' then 'abilities' else 'infamous' end,
		'fields', case p_kind
			when 'quirk' then jsonb_build_object('name', p_name, 'variant', case when p_tier in ('Plus', 'Maximum', 'Infinite') then p_tier else 'None' end)
			when 'ability' then jsonb_build_object('name', p_name, 'classes', case p_tier when 'Transformation' then '["Transformation"]'::jsonb when 'Controller' then '["Manipulation"]'::jsonb else '[]'::jsonb end)
			else jsonb_build_object('name', p_name, 'class', p_tier)
		end,
		'description', '',
		'skills', '[]'::jsonb,
		'rollProofs', '{}'::jsonb
	);
$$;

-- Staff: put a power into storage by hand. Gives its MQP (Full M:AFO only). Returns the new item's id.
create or replace function public.mafo_staff_add(p_holder uuid, p_card text, p_kind text, p_tier text, p_name text,
	p_source text, p_slots int, p_mqp int)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	h public.mafo_holders;
	nm text := left(btrim(coalesce(p_name, '')), 120);
	tr text := btrim(coalesce(p_tier, ''));
	new_id bigint;
begin
	if not public.is_admin() then
		raise exception 'Only staff can edit M:AFO storage.' using errcode = '42501';
	end if;
	select * into h from public.mafo_holders where character_id = p_holder and card_key = p_card;
	if h.character_id is null then
		raise exception 'That card isn''t an M:AFO.' using errcode = 'P0001';
	end if;
	if p_kind not in ('quirk', 'ability', 'conduit') then
		raise exception 'Pick Quirk, Ability or Conduit.' using errcode = '22023';
	end if;
	if (p_kind = 'quirk' and tr not in ('Regular', 'Plus', 'Maximum', 'Infinite'))
		or (p_kind = 'ability' and tr not in ('Production', 'Controller', 'Accumulation', 'Transformation'))
		or (p_kind = 'conduit' and tr not in ('Elemental', 'Energy', 'Psychic', 'Meta', 'Quantum')) then
		raise exception 'Pick a tier for that kind of power.' using errcode = '22023';
	end if;
	if nm = '' then
		raise exception 'Give the power a name.' using errcode = '22023';
	end if;
	if coalesce(p_slots, -1) < 0 or coalesce(p_mqp, -1) < 0 then
		raise exception 'Slots and MQP can''t be negative.' using errcode = '22023';
	end if;
	insert into public.mafo_items (holder_character, holder_card, kind, tier, slots, mqp, name, source_name, card)
	values (p_holder, p_card, p_kind, tr, p_slots, p_mqp, nm, left(btrim(coalesce(p_source, '')), 120), public.mafo_manual_card(p_kind, tr, nm))
	returning id into new_id;
	if not h.weaker and p_mqp > 0 then
		perform public.points_add(p_holder, p_card, 'MQP', p_mqp, 'mafo', format('Staff added %s (%s %s) to storage', nm, tr, p_kind), auth.uid()::text);
	end if;
	return new_id;
end;
$$;

-- Staff: fix a stored power. A change to its MQP gives or takes back the difference (Full M:AFO only).
create or replace function public.mafo_staff_edit(p_item bigint, p_name text, p_tier text, p_source text, p_slots int, p_mqp int)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	i public.mafo_items;
	h public.mafo_holders;
	nm text := left(btrim(coalesce(p_name, '')), 120);
	tr text := btrim(coalesce(p_tier, ''));
begin
	if not public.is_admin() then
		raise exception 'Only staff can edit M:AFO storage.' using errcode = '42501';
	end if;
	select * into i from public.mafo_items where id = p_item for update;
	if i.id is null or i.status <> 'stored' then
		raise exception 'That power isn''t in storage any more.' using errcode = 'P0001';
	end if;
	select * into h from public.mafo_holders where character_id = i.holder_character and card_key = i.holder_card;
	if (i.kind = 'quirk' and tr not in ('Regular', 'Plus', 'Maximum', 'Infinite'))
		or (i.kind = 'ability' and tr not in ('Production', 'Controller', 'Accumulation', 'Transformation'))
		or (i.kind = 'conduit' and tr not in ('Elemental', 'Energy', 'Psychic', 'Meta', 'Quantum')) then
		raise exception 'Pick a tier for that kind of power.' using errcode = '22023';
	end if;
	if nm = '' then
		raise exception 'Give the power a name.' using errcode = '22023';
	end if;
	if coalesce(p_slots, -1) < 0 or coalesce(p_mqp, -1) < 0 then
		raise exception 'Slots and MQP can''t be negative.' using errcode = '22023';
	end if;
	if not h.weaker and p_mqp > i.mqp then
		perform public.points_add(i.holder_character, i.holder_card, 'MQP', p_mqp - i.mqp, 'mafo',
			format('Staff changed %s from %s to %s MQP', nm, i.mqp, p_mqp), auth.uid()::text);
	elsif not h.weaker and p_mqp < i.mqp then
		perform public.mafo_take_mqp(i.holder_character, i.holder_card, i.mqp - p_mqp, format('Staff changed %s from %s to %s MQP', nm, i.mqp, p_mqp));
	end if;
	update public.mafo_items
	set name = nm, tier = tr, slots = p_slots, mqp = p_mqp, source_name = left(btrim(coalesce(p_source, '')), 120),
		card = case when jsonb_typeof(card -> 'fields') = 'object' then jsonb_set(card, '{fields,name}', to_jsonb(nm)) else card end
	where id = i.id;
end;
$$;

-- Staff: take a power out of storage (or a given-away one off the history). p_take_mqp takes back
-- the MQP it gave, for a stored power on a Full M:AFO. Waiting transfers of it go with it.
create or replace function public.mafo_staff_remove(p_item bigint, p_take_mqp boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	i public.mafo_items;
	h public.mafo_holders;
begin
	if not public.is_admin() then
		raise exception 'Only staff can edit M:AFO storage.' using errcode = '42501';
	end if;
	select * into i from public.mafo_items where id = p_item for update;
	if i.id is null then
		raise exception 'That power isn''t there any more.' using errcode = 'P0001';
	end if;
	select * into h from public.mafo_holders where character_id = i.holder_character and card_key = i.holder_card;
	if coalesce(p_take_mqp, false) and not h.weaker and i.mqp > 0 and i.status = 'stored' then
		perform public.mafo_take_mqp(i.holder_character, i.holder_card, i.mqp, format('Staff removed %s from storage', i.name));
	end if;
	delete from public.mafo_items where id = i.id;
end;
$$;

-- ───────────────────────────── Reading ─────────────────────────────

-- As before, with each Ability's RP counter instead of a date, and whether the viewer is staff.
create or replace function public.mafo_state(p_character uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
	page jsonb := public.character_page(p_character);
	mine boolean;
	staff boolean := public.is_admin();
begin
	if page is null or coalesce((page ->> 'allowed')::boolean, false) is not true then
		return '[]'::jsonb;
	end if;
	mine := staff or exists (select 1 from public.characters where id = p_character and owner_id = auth.uid());
	return coalesce((
		select jsonb_agg(jsonb_build_object(
			'card_key', h.card_key,
			'weaker', h.weaker,
			'staff', staff,
			'free_actions', case when mine then h.free_actions end,
			'capacity', cap.c,
			'items', coalesce((
				select jsonb_agg(jsonb_build_object(
					'id', i.id, 'kind', i.kind, 'tier', i.tier, 'slots', i.slots, 'mqp', i.mqp, 'name', i.name,
					'source_name', i.source_name, 'status', i.status, 'stolen_at', i.stolen_at, 'transferred_at', i.transferred_at,
					'transferred_to', (select coalesce(approved_name, name) from public.characters where id = i.transferred_to),
					'decayed', public.mafo_decayed(i, cap.c),
					'decayed_at', i.decayed_at,
					'rp_used', i.rp_used,
					'rp_left', case when i.kind = 'ability' and i.status = 'stored' and i.decayed_at is null and cap.c ->> 'stableSince' is null
						then greatest((cap.c ->> 'decayRp')::int - i.rp_used, 0) end,
					'card', i.card
				) order by i.stolen_at desc)
				from public.mafo_items i where i.holder_character = h.character_id and i.holder_card = h.card_key
			), '[]'),
			'requests', case when mine then coalesce((
				select jsonb_agg(jsonb_build_object(
					'id', r.id, 'action', r.action, 'status', r.status, 'note', r.note, 'reason', r.reason, 'requested_at', r.requested_at,
					'victim_name', (select coalesce(approved_name, name) from public.characters where id = r.victim_character),
					'card_name', (select public.mafo_classify(e) ->> 'name' from public.characters v, jsonb_array_elements(coalesce(v.approved_sheet -> 'systems', '[]')) e where v.id = r.victim_character and e ->> 'key' = r.victim_card),
					'item_name', (select name from public.mafo_items where id = r.item_id),
					'target_name', (select coalesce(approved_name, name) from public.characters where id = r.target_character)
				) order by r.requested_at desc)
				from public.mafo_requests r where r.holder_character = h.character_id and r.holder_card = h.card_key
					and (r.status = 'pending' or r.decided_at > now() - interval '14 days')
			), '[]') end
		))
		from public.mafo_holders h, lateral (select public.mafo_capacity(h.character_id, h.card_key) as c) cap
		where h.character_id = p_character
	), '[]'::jsonb);
end;
$$;

-- ───────────────────────────── Grants ─────────────────────────────

revoke execute on function public.mafo_manual_card(text, text, text) from public, anon, authenticated;
revoke execute on function public.mafo_take_mqp(uuid, text, int, text) from public, anon, authenticated;
revoke execute on function public.mafo_staff_tick(uuid, text, bigint, int) from public, anon;
revoke execute on function public.mafo_staff_add(uuid, text, text, text, text, text, int, int) from public, anon;
revoke execute on function public.mafo_staff_edit(bigint, text, text, text, int, int) from public, anon;
revoke execute on function public.mafo_staff_remove(bigint, boolean) from public, anon;
grant execute on function public.mafo_staff_tick(uuid, text, bigint, int) to authenticated;
grant execute on function public.mafo_staff_add(uuid, text, text, text, text, text, int, int) to authenticated;
grant execute on function public.mafo_staff_edit(bigint, text, text, text, int, int) to authenticated;
grant execute on function public.mafo_staff_remove(bigint, boolean) to authenticated;
