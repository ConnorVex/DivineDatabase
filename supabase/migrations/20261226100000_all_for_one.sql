-- All For One (AFO): the original, lesser All For One. It works like Maximum All For One (same
-- storage, steal and give requests, approval queue and staff controls) with its own rules:
--
--   * Only Tatsuya grants it, to any character: Full, or a Weaker one (half the storage, at most 2
--     Weaker AFOs at a time, counted apart from Weaker M:AFOs). A character has at most one of
--     M:AFO or AFO.
--   * Quirks only: 30 Quirk slots (15 for a Weaker AFO), 1 slot each. No Abilities or Conduits.
--   * It can't take evolved Quirks (Plus, Maximum or Infinite), M:AFO or another AFO.
--   * No skill tree and no MQP.
--   * Unstable Quirks (the card's last Instability roll was Unstable and it hasn't evolved since)
--     decay after 3 RP in storage: staff count the RP like M:AFO's Abilities. Staff can also mark
--     any stored power as decaying or not.
--   * AFO isn't a Maximum Variant, so its own card can roll Instability like any Quirk.
--
-- Its card has the field "afo" (Full or Weaker) where M:AFO's has "mafo"; the M:AFO skill tree and
-- MQP only show for "mafo", so AFO gets neither.

-- ───────────────────────────── Columns ─────────────────────────────

alter table public.mafo_holders add column if not exists line text not null default 'mafo';
alter table public.mafo_holders drop constraint if exists mafo_holders_line_check;
alter table public.mafo_holders add constraint mafo_holders_line_check check (line in ('mafo', 'afo'));

-- Whether a stored power decays (staff count its RP). M:AFO's Abilities always do.
alter table public.mafo_items add column if not exists decays boolean not null default false;
update public.mafo_items set decays = true where kind = 'ability' and not decays;

-- ───────────────────────────── Rules ─────────────────────────────

-- What a card is worth to M:AFO ('mafo') or AFO ('afo'): { kind, tier, slots, mqp, name }, or { error }.
create or replace function public.mafo_classify(p_card jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
	f jsonb := coalesce(p_card -> 'fields', '{}');
	sys text := p_card ->> 'system';
	nm text := coalesce(nullif(btrim(p_card #>> '{powerLink,title}'), ''), nullif(btrim(f ->> 'name'), ''), '');
	v text;
	classes text[];
begin
	if sys = 'quirk' then
		if coalesce(f ->> 'mafo', '') <> '' or coalesce(f ->> 'afo', '') <> '' then
			return jsonb_build_object('error', 'All For One can''t take another All For One.');
		end if;
		v := coalesce(nullif(f ->> 'variant', ''), 'None');
		return case v
			when 'Plus' then jsonb_build_object('kind', 'quirk', 'tier', 'Plus', 'slots', 2, 'mqp', 2)
			when 'Maximum' then jsonb_build_object('kind', 'quirk', 'tier', 'Maximum', 'slots', 3, 'mqp', 4)
			when 'Infinite' then jsonb_build_object('kind', 'quirk', 'tier', 'Infinite', 'slots', 50, 'mqp', 10)
			else jsonb_build_object('kind', 'quirk', 'tier', 'Regular', 'slots', 1, 'mqp', 1)
		end || jsonb_build_object('name', coalesce(nullif(nm, ''), 'Quirk'));
	elsif sys = 'abilities' then
		classes := case when jsonb_typeof(f -> 'classes') = 'array' then array(select jsonb_array_elements_text(f -> 'classes')) else '{}' end;
		if 'God' = any (classes) then
			return jsonb_build_object('error', 'God class Abilities can''t be stolen.');
		end if;
		return case
			when 'Transformation' = any (classes) then jsonb_build_object('kind', 'ability', 'tier', 'Transformation', 'slots', 1, 'mqp', 15)
			when 'Manipulation' = any (classes) then jsonb_build_object('kind', 'ability', 'tier', 'Controller', 'slots', 1, 'mqp', 6)
			else jsonb_build_object('kind', 'ability', 'tier', 'Production', 'slots', 1, 'mqp', 3)
		end || jsonb_build_object('name', coalesce(nullif(nm, ''), 'Ability'));
	elsif sys = 'infamous' then
		v := coalesce(f ->> 'class', '');
		return case v
			when 'Elemental' then jsonb_build_object('kind', 'conduit', 'tier', 'Elemental', 'slots', 1, 'mqp', 5)
			when 'Energy' then jsonb_build_object('kind', 'conduit', 'tier', 'Energy', 'slots', 4, 'mqp', 10)
			when 'Psychic' then jsonb_build_object('kind', 'conduit', 'tier', 'Psychic', 'slots', 8, 'mqp', 20)
			when 'Meta' then jsonb_build_object('kind', 'conduit', 'tier', 'Meta', 'slots', 40, 'mqp', 30)
			when 'Quantum' then jsonb_build_object('kind', 'conduit', 'tier', 'Quantum', 'slots', 73, 'mqp', 50)
			when 'Biologically Enhanced' then jsonb_build_object('error', 'Biologically Enhanced Conduits can''t be stolen.')
			else jsonb_build_object('error', 'That Conduit has no class yet.')
		end || case when v in ('Elemental', 'Energy', 'Psychic', 'Meta', 'Quantum') then jsonb_build_object('name', coalesce(nullif(nm, ''), v || ' Conduit')) else '{}'::jsonb end;
	end if;
	return jsonb_build_object('error', 'M:AFO can only take Quirks, Abilities and Conduits.');
end;
$$;

-- The same for a holder's line: AFO takes only Quirks that haven't evolved, for 1 slot and no MQP.
create or replace function public.allforone_classify(p_line text, p_card jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
	info jsonb := public.mafo_classify(p_card);
begin
	if p_line is distinct from 'afo' or info ? 'error' then
		return info;
	end if;
	if info ->> 'kind' <> 'quirk' then
		return jsonb_build_object('error', 'All For One can only take Quirks.');
	end if;
	if info ->> 'tier' <> 'Regular' then
		return jsonb_build_object('error', 'All For One can''t take evolved Quirks (' || (info ->> 'tier') || ').');
	end if;
	return info || jsonb_build_object('slots', 1, 'mqp', 0);
end;
$$;

-- Whether a character's Quirk card is unstable right now: its last Instability roll was Unstable
-- and it hasn't rolled for evolution since.
create or replace function public.quirk_unstable(p_character uuid, p_card text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select coalesce((
		select r.result = 'unstable' and not exists (
			select 1 from public.evolution_rolls e
			where e.character_id = p_character and e.card_key = p_card and not e.void and e.kind = 'quirk_evolution' and e.id > r.id)
		from public.evolution_rolls r
		where r.character_id = p_character and r.card_key = p_card and not r.void and r.kind = 'quirk_instability'
		order by r.created_at desc, r.id desc limit 1
	), false);
$$;

-- Storage and what the tree gives. AFO: 30 Quirk slots (15 Weaker), nothing else, no tree.
create or replace function public.mafo_capacity(p_character uuid, p_card text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
	h public.mafo_holders;
	owned text[];
	n int;
	stab timestamptz;
begin
	select * into h from public.mafo_holders where character_id = p_character and card_key = p_card;
	if h.character_id is null then
		return null;
	end if;
	if h.line = 'afo' then
		return jsonb_build_object('quirk', case when h.weaker then 15 else 30 end, 'ability', 0, 'conduit', 0, 'unlimited', false,
			'decayRp', 3, 'stableSince', null, 'conduitTransfer', false);
	end if;
	if h.weaker then
		return jsonb_build_object('quirk', 50, 'ability', 25, 'conduit', 43, 'unlimited', false, 'decayRp', 3, 'stableSince', null, 'conduitTransfer', false);
	end if;
	select coalesce(array_agg(node_id), '{}') into owned from public.character_unlocks
	where character_id = p_character and card_key = p_card and tree_id = 'mha-mafo';
	select created_at into stab from public.character_unlocks
	where character_id = p_character and card_key = p_card and tree_id = 'mha-mafo' and node_id = 'ability-stabilization';
	n := (select count(*) from unnest(owned) x where x like 'ability-preservation-%');
	return jsonb_build_object(
		'quirk', 100 + 20 * (select count(*) from unnest(owned) x where x ~ '^quirk-storage-[0-9]$') + case when 'quirk-storage-max' = any (owned) then 50 else 0 end,
		'ability', 50 + 10 * (select count(*) from unnest(owned) x where x ~ '^ability-storage-[0-9]$') + case when 'ability-storage-max' = any (owned) then 40 else 0 end,
		'conduit', 86 + 5 * (select count(*) from unnest(owned) x where x ~ '^conduit-storage-[0-9]$') + case when 'conduit-storage-max' = any (owned) then 30 else 0 end,
		'unlimited', 'infinite-capacity' = any (owned),
		'decayRp', 3 + 2 * n,
		'stableSince', stab,
		'conduitTransfer', 'conduit-transference' = any (owned)
	);
end;
$$;

-- Whether a stored power has decayed: staff counted its RP down to the limit.
create or replace function public.mafo_decayed(i public.mafo_items, cap jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
	select i.decays and i.status = 'stored' and i.decayed_at is not null;
$$;

-- Only M:AFO is a Maximum Variant that never rolls Instability; AFO's card rolls like any Quirk.
create or replace function public.guard_mafo_rolls()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
	if new.kind in ('quirk_instability', 'quirk_evolution') and exists (
		select 1 from public.mafo_holders where character_id = new.character_id and card_key = new.card_key and line = 'mafo') then
		raise exception 'Maximum All For One is already the Maximum Variant. It can''t go through Instability.' using errcode = 'P0001';
	end if;
	return new;
end;
$$;

-- ───────────────────────────── Tatsuya: grant ─────────────────────────────

-- Gives a character M:AFO or AFO (p_line), Full or Weaker. p_card is the card the site builds; it
-- goes on the sheet (and the approved sheet) as an extra card. At most 2 Weaker of each.
create or replace function public.grant_all_for_one(p_character uuid, p_card jsonb, p_line text, p_weaker boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	ch public.characters;
	lbl text := case p_line when 'afo' then 'AFO' else 'M:AFO' end;
begin
	if not public.can_grant_mafo() then
		raise exception 'Only Tatsuya can grant All For One.' using errcode = '42501';
	end if;
	if p_line not in ('mafo', 'afo') then
		raise exception 'Pick M:AFO or AFO.' using errcode = '22023';
	end if;
	if jsonb_typeof(p_card) <> 'object' or p_card ->> 'system' <> 'quirk' or coalesce(p_card ->> 'key', '') = ''
		or p_card #>> array['fields', p_line] is distinct from (array['Full', 'Weaker'])[1 + coalesce(p_weaker, false)::int]
		or p_card #>> array['fields', case p_line when 'afo' then 'mafo' else 'afo' end] is not null then
		raise exception 'That isn''t an % card.', lbl using errcode = '22023';
	end if;
	if p_weaker and (select count(*) from public.mafo_holders where weaker and line = p_line) >= 2 then
		raise exception 'There can only be 2 Weaker %s at a time.', lbl using errcode = 'P0001';
	end if;
	select * into ch from public.characters where id = p_character for update;
	if ch.id is null then
		raise exception 'That character doesn''t exist.' using errcode = 'P0002';
	end if;
	if exists (select 1 from public.mafo_holders where character_id = ch.id) then
		raise exception 'That character already has All For One (M:AFO or AFO).' using errcode = 'P0001';
	end if;
	insert into public.mafo_holders (character_id, card_key, weaker, line, granted_by) values (ch.id, p_card ->> 'key', coalesce(p_weaker, false), p_line, auth.uid());
	update public.characters
	set sheet = public.sheet_with_card(sheet, p_card),
		approved_sheet = case when approved_sheet is null then null else public.sheet_with_card(approved_sheet, p_card) end
	where id = ch.id;
end;
$$;

-- The old M:AFO grant, kept for anything still calling it.
create or replace function public.grant_mafo(p_character uuid, p_card jsonb, p_weaker boolean)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
	select public.grant_all_for_one(p_character, p_card, 'mafo', p_weaker);
$$;

-- ───────────────────────────── Doing a steal or a transfer ─────────────────────────────

create or replace function public.mafo_do(r public.mafo_requests)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	h public.mafo_holders;
	victim public.characters;
	target public.characters;
	item public.mafo_items;
	card jsonb;
	info jsonb;
	holder_name text;
	cap jsonb;
	new_card jsonb;
	decays boolean;
begin
	select * into h from public.mafo_holders where character_id = r.holder_character and card_key = r.holder_card;
	select coalesce(approved_name, name) into holder_name from public.characters where id = r.holder_character;
	cap := public.mafo_capacity(r.holder_character, r.holder_card);
	-- Trusted like a review, so guard_character lets the approved sheets change.
	perform set_config('portal.family_review', 'on', true);

	if r.action = 'steal' then
		select * into victim from public.characters where id = r.victim_character for update;
		if victim.id is null or victim.approved_sheet is null then
			raise exception 'That character isn''t approved.' using errcode = 'P0001';
		end if;
		select e into card from jsonb_array_elements(victim.approved_sheet -> 'systems') e where e ->> 'key' = r.victim_card;
		if card is null then
			raise exception 'That card isn''t on % any more.', coalesce(victim.approved_name, victim.name) using errcode = 'P0001';
		end if;
		info := public.allforone_classify(h.line, card);
		if info ? 'error' then
			raise exception '%', info ->> 'error' using errcode = 'P0001';
		end if;
		-- M:AFO: stolen Abilities decay. AFO: unstable Quirks do.
		decays := case when h.line = 'afo' then public.quirk_unstable(victim.id, r.victim_card) else info ->> 'kind' = 'ability' end;
		insert into public.mafo_items (holder_character, holder_card, kind, tier, slots, mqp, name, source_character, source_name, card, decays)
		values (r.holder_character, r.holder_card, info ->> 'kind', info ->> 'tier', (info ->> 'slots')::int, (info ->> 'mqp')::int, info ->> 'name',
			victim.id, coalesce(victim.approved_name, victim.name), card, decays);
		update public.characters
		set sheet = public.sheet_without_key(sheet, r.victim_card),
			approved_sheet = public.sheet_without_key(approved_sheet, r.victim_card)
		where id = victim.id;
		-- MQP isn't changed by traits. Only a Full M:AFO has upgrades, so only it gets MQP.
		if h.line = 'mafo' and not h.weaker then
			perform public.points_add(r.holder_character, r.holder_card, 'MQP', (info ->> 'mqp')::int, 'mafo',
				format('Stole %s (%s %s) from %s', info ->> 'name', info ->> 'tier', info ->> 'kind', coalesce(victim.approved_name, victim.name)), auth.uid()::text);
		end if;
	else
		select * into item from public.mafo_items where id = r.item_id for update;
		if item.id is null or item.status <> 'stored' or item.holder_character <> r.holder_character or item.holder_card <> r.holder_card then
			raise exception 'That power isn''t in storage any more.' using errcode = 'P0001';
		end if;
		if public.mafo_decayed(item, cap) then
			raise exception '% has decayed.', item.name using errcode = 'P0001';
		end if;
		if item.kind = 'conduit' and not coalesce((cap ->> 'conduitTransfer')::boolean, false) then
			raise exception 'Giving Conduits needs Conduit Transference.' using errcode = 'P0001';
		end if;
		select * into target from public.characters where id = r.target_character for update;
		if target.id is null or target.approved_sheet is null then
			raise exception 'That character isn''t approved.' using errcode = 'P0001';
		end if;
		-- A new card, on top of their usual limits, saying where it came from.
		new_card := jsonb_set(item.card, '{key}', to_jsonb(substr(md5(random()::text || clock_timestamp()::text), 1, 8)))
			|| jsonb_build_object('mafoGift', jsonb_build_object('from', holder_name, 'at', now(), 'line', h.line));
		new_card := new_card - 'powerLink' - 'familyLink' - 'canonClaim';
		update public.characters
		set sheet = public.sheet_with_card(sheet, new_card),
			approved_sheet = public.sheet_with_card(approved_sheet, new_card)
		where id = target.id;
		update public.mafo_items set status = 'transferred', transferred_to = target.id, transferred_at = now() where id = item.id;
	end if;
	perform set_config('portal.family_review', '', true);
end;
$$;

-- The holder (or an admin) asks to steal a card or give a stored power. As before, with each
-- holder's own rules for what it can take.
create or replace function public.mafo_request(p_holder uuid, p_card text, p_action text, p_victim uuid, p_victim_card text, p_item bigint, p_target uuid, p_note text default '')
returns public.mafo_requests
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	h public.mafo_holders;
	ch public.characters;
	victim public.characters;
	card jsonb;
	info jsonb;
	item public.mafo_items;
	r public.mafo_requests;
	lbl text;
begin
	select * into h from public.mafo_holders where character_id = p_holder and card_key = p_card;
	select * into ch from public.characters where id = p_holder;
	if h.character_id is null or ch.id is null then
		raise exception 'That card isn''t an All For One.' using errcode = 'P0001';
	end if;
	lbl := case h.line when 'afo' then 'AFO' else 'M:AFO' end;
	if not (ch.owner_id = auth.uid() or public.is_admin()) then
		raise exception 'That isn''t your character.' using errcode = '42501';
	end if;
	if ch.approved_at is null then
		raise exception 'The % holder has to be approved first.', lbl using errcode = 'P0001';
	end if;
	if p_action = 'steal' then
		if p_victim = p_holder then
			raise exception '% can''t steal from its own holder.', lbl using errcode = 'P0001';
		end if;
		select * into victim from public.characters where id = p_victim;
		select e into card from jsonb_array_elements(coalesce(victim.approved_sheet -> 'systems', '[]')) e where e ->> 'key' = p_victim_card;
		if card is null then
			raise exception 'Pick one of that character''s approved cards.' using errcode = 'P0001';
		end if;
		info := public.allforone_classify(h.line, card);
		if info ? 'error' then
			raise exception '%', info ->> 'error' using errcode = 'P0001';
		end if;
		if exists (select 1 from public.mafo_requests where status = 'pending' and action = 'steal' and victim_character = p_victim and victim_card = p_victim_card) then
			raise exception 'That card already has a steal waiting.' using errcode = 'P0001';
		end if;
	elsif p_action = 'transfer' then
		select * into item from public.mafo_items where id = p_item and holder_character = p_holder and holder_card = p_card and status = 'stored';
		if item.id is null then
			raise exception 'That power isn''t in storage.' using errcode = 'P0001';
		end if;
		if public.mafo_decayed(item, public.mafo_capacity(p_holder, p_card)) then
			raise exception '% has decayed.', item.name using errcode = 'P0001';
		end if;
		if item.kind = 'conduit' and not coalesce((public.mafo_capacity(p_holder, p_card) ->> 'conduitTransfer')::boolean, false) then
			raise exception 'Giving Conduits needs Conduit Transference.' using errcode = 'P0001';
		end if;
		if p_target is null or not exists (select 1 from public.characters where id = p_target and approved_at is not null and status <> 'denied') then
			raise exception 'Pick an approved character to give it to.' using errcode = 'P0001';
		end if;
		if exists (select 1 from public.mafo_requests where status = 'pending' and item_id = p_item) then
			raise exception 'That power already has a transfer waiting.' using errcode = 'P0001';
		end if;
	else
		raise exception 'Steal or transfer.' using errcode = '22023';
	end if;

	insert into public.mafo_requests (holder_character, holder_card, action, victim_character, victim_card, item_id, target_character, note, requested_by)
	values (p_holder, p_card, p_action, case when p_action = 'steal' then p_victim end, case when p_action = 'steal' then p_victim_card end,
		case when p_action = 'transfer' then p_item end, case when p_action = 'transfer' then p_target end, left(btrim(coalesce(p_note, '')), 500), auth.uid())
	returning * into r;
	if h.free_actions then
		perform public.mafo_do(r);
		update public.mafo_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(), reason = 'No approval needed.' where id = r.id
		returning * into r;
	end if;
	return r;
end;
$$;

-- ───────────────────────────── Staff ─────────────────────────────

-- Staff: an RP went by (1) or undo one (-1), for every stored power that decays (p_item null) or one.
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
		raise exception 'That card isn''t an All For One.' using errcode = 'P0001';
	end if;
	if p_change > 0 and cap ->> 'stableSince' is not null then
		raise exception 'Ability Stabilization: stored powers don''t decay any more.' using errcode = 'P0001';
	end if;
	lim := coalesce((cap ->> 'decayRp')::int, 3);
	if p_item is not null and not exists (
		select 1 from public.mafo_items where id = p_item and holder_character = p_holder and holder_card = p_card and decays and status = 'stored'
	) then
		raise exception 'That isn''t a stored power that decays.' using errcode = 'P0001';
	end if;

	for i in
		select * from public.mafo_items
		where holder_character = p_holder and holder_card = p_card and decays and status = 'stored'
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

-- Staff: whether a stored power decays (e.g. an AFO Quirk that was unstable, or one that settled).
-- Turning it off also undoes a decay.
create or replace function public.mafo_staff_set_decays(p_item bigint, p_on boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
	if not public.is_admin() then
		raise exception 'Only staff can edit All For One storage.' using errcode = '42501';
	end if;
	update public.mafo_items
	set decays = coalesce(p_on, false),
		rp_used = case when coalesce(p_on, false) then rp_used else 0 end,
		decayed_at = case when coalesce(p_on, false) then decayed_at end
	where id = p_item and status = 'stored';
	if not found then
		raise exception 'That power isn''t in storage any more.' using errcode = 'P0001';
	end if;
end;
$$;

-- Staff adding by hand: an AFO Quirk is marked decaying when staff say so (mafo_staff_set_decays);
-- an M:AFO Ability always decays.
create or replace function public.mafo_items_default_decays()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
	if new.kind = 'ability' and exists (
		select 1 from public.mafo_holders h where h.character_id = new.holder_character and h.card_key = new.holder_card and h.line = 'mafo') then
		new.decays := true;
	end if;
	return new;
end;
$$;
drop trigger if exists mafo_items_default_decays on public.mafo_items;
create trigger mafo_items_default_decays before insert on public.mafo_items
	for each row execute function public.mafo_items_default_decays();

-- ───────────────────────────── Reading ─────────────────────────────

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
			'line', h.line,
			'weaker', h.weaker,
			'staff', staff,
			'free_actions', case when mine then h.free_actions end,
			'capacity', cap.c,
			'items', coalesce((
				select jsonb_agg(jsonb_build_object(
					'id', i.id, 'kind', i.kind, 'tier', i.tier, 'slots', i.slots, 'mqp', i.mqp, 'name', i.name,
					'source_name', i.source_name, 'status', i.status, 'stolen_at', i.stolen_at, 'transferred_at', i.transferred_at,
					'transferred_to', (select coalesce(approved_name, name) from public.characters where id = i.transferred_to),
					'decays', i.decays,
					'decayed', public.mafo_decayed(i, cap.c),
					'decayed_at', i.decayed_at,
					'rp_used', i.rp_used,
					'rp_left', case when i.decays and i.status = 'stored' and i.decayed_at is null and cap.c ->> 'stableSince' is null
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

-- Who a holder can steal from or give to, with what each card is worth to that kind of All For One
-- (p_line 'mafo' or 'afo'). An AFO Quirk that's unstable now says so.
create or replace function public.mafo_targets(p_line text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	if not (public.is_admin() or exists (select 1 from public.mafo_holders h join public.characters c on c.id = h.character_id where c.owner_id = auth.uid())) then
		raise exception 'Only All For One holders can see this.' using errcode = '42501';
	end if;
	return coalesce((
		select jsonb_agg(jsonb_build_object(
			'id', c.id,
			'name', coalesce(c.approved_name, c.name),
			'owner', p.display_name,
			'cards', coalesce((
				select jsonb_agg(jsonb_build_object('key', e ->> 'key', 'system', e ->> 'system') || public.allforone_classify(p_line, e)
					|| case when p_line = 'afo' and e ->> 'system' = 'quirk' and public.quirk_unstable(c.id, e ->> 'key') then '{"unstable": true}'::jsonb else '{}'::jsonb end)
				from jsonb_array_elements(coalesce(c.approved_sheet -> 'systems', '[]')) e
				where e ->> 'system' in ('quirk', 'abilities', 'infamous')
			), '[]')
		) order by coalesce(c.approved_name, c.name))
		from public.characters c
		left join public.profiles p on p.id = c.owner_id
		where c.approved_at is not null and c.status <> 'denied' and not c.hidden and not c.encrypted
	), '[]'::jsonb);
end;
$$;

-- Admins: every waiting steal and give, with which kind of All For One asked.
create or replace function public.mafo_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	if not public.is_admin() then
		raise exception 'Only admins can see All For One requests.' using errcode = '42501';
	end if;
	return coalesce((
		select jsonb_agg(jsonb_build_object(
			'id', r.id, 'action', r.action, 'note', r.note, 'requested_at', r.requested_at,
			'holder_id', r.holder_character,
			'holder_name', (select coalesce(approved_name, name) from public.characters where id = r.holder_character),
			'line', h.line,
			'weaker', h.weaker,
			'victim_name', (select coalesce(approved_name, name) from public.characters where id = r.victim_character),
			'card', (select jsonb_build_object('system', e ->> 'system') || public.allforone_classify(h.line, e) from public.characters v, jsonb_array_elements(coalesce(v.approved_sheet -> 'systems', '[]')) e where v.id = r.victim_character and e ->> 'key' = r.victim_card),
			'item', (select jsonb_build_object('name', i.name, 'kind', i.kind, 'tier', i.tier, 'slots', i.slots) from public.mafo_items i where i.id = r.item_id),
			'target_name', (select coalesce(approved_name, name) from public.characters where id = r.target_character)
		) order by r.requested_at)
		from public.mafo_requests r
		join public.mafo_holders h on h.character_id = r.holder_character and h.card_key = r.holder_card
		where r.status = 'pending'
	), '[]'::jsonb);
end;
$$;

-- Tatsuya: every holder, for the grant panel.
create or replace function public.mafo_holders_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	if not public.can_grant_mafo() then
		raise exception 'Only Tatsuya can see this.' using errcode = '42501';
	end if;
	return coalesce((
		select jsonb_agg(jsonb_build_object('character_id', h.character_id, 'card_key', h.card_key, 'line', h.line, 'weaker', h.weaker, 'free_actions', h.free_actions,
			'name', coalesce(c.approved_name, c.name), 'granted_at', h.granted_at) order by h.granted_at)
		from public.mafo_holders h join public.characters c on c.id = h.character_id
	), '[]'::jsonb);
end;
$$;

-- ───────────────────────────── Grants ─────────────────────────────

revoke execute on function public.allforone_classify(text, jsonb) from public, anon, authenticated;
revoke execute on function public.quirk_unstable(uuid, text) from public, anon, authenticated;
revoke execute on function public.mafo_items_default_decays() from public, anon, authenticated;
revoke execute on function public.grant_all_for_one(uuid, jsonb, text, boolean) from public, anon;
revoke execute on function public.mafo_staff_set_decays(bigint, boolean) from public, anon;
revoke execute on function public.mafo_targets(text) from public, anon;
grant execute on function public.grant_all_for_one(uuid, jsonb, text, boolean) to authenticated;
grant execute on function public.mafo_staff_set_decays(bigint, boolean) to authenticated;
grant execute on function public.mafo_targets(text) to authenticated;
