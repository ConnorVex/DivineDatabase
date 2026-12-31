-- Optional / mandatory Family Potential: the family's Trait rules can put Potentials within reach
-- (potentialMode 'normal' | 'optional' | 'mandatory' next to traitRules.potentials). Whichever
-- side a member lands on is the one they keep:
--
--   sheet.inheritance.potential   the family's side: the Potential the member took
--   player_rolls (kind potential) the roll side: the row made when the member rolled
--   sheet.potential.grade         what the character has, supplied by whichever side was taken
--
-- * inherited_potential() only honours a family pick while the choice is still open: no roll row
--   for the character yet. Once the member rolls, the roll is their Potential.
-- * perform_roll() refuses to roll for a member of a family that hands out their Potential
--   ('mandatory'), and for anyone who already took the family's ('optional' or 'mandatory').
-- * Admin-set Potentials and a family owner's Unparalleled Potential are player_rolls rows like
--   any other roll, so they close the choice the same way and win over a family pick.

-- The Potential the sheet took from the family, when an inherited Trait rules perk offers it and
-- the member hasn't rolled for their own: null otherwise (the roll wins).
create or replace function public.inherited_potential(p_sheet jsonb, p_character uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
	select p_sheet #>> '{inheritance,potential}'
	where coalesce(p_sheet #>> '{inheritance,potential}', '') <> ''
		-- The choice is still open: no Potential roll row for this character.
		and not exists (
			select 1 from public.player_rolls r
			where r.character_id = p_character and r.kind = 'potential' and r.status <> 'void'
		)
		-- The pick is one an inherited Trait rules perk hands out ('normal' hands out none; a rule
		-- from before the setting existed goes on offering the ones it lists).
		and exists (
			select 1 from public.family_perks p
			where p.kind = 'trait_slots'
				and coalesce(nullif(p.details #>> '{traitRules,potentialMode}', ''), 'optional') <> 'normal'
				and coalesce(p.details #> '{traitRules,potentials}', '[]'::jsonb) ? (p_sheet #>> '{inheritance,potential}')
				and public.inherits_perk(p_sheet, p_character, p)
		);
$$;

-- As before (rolls always win), plus: a family's Potential is written onto the sheet only while
-- the member's choice is still the family's side. When it isn't (a roll landed), the family's pick
-- comes off the sheet too, so the choice is spent either way.
create or replace function public.apply_rolls(sheet jsonb, char_id uuid, blank_missing boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
	pot jsonb;
	ce jsonb;
	fam_pot text;
	fam_ce jsonb;
	systems jsonb;
begin
	-- Admin characters are set by hand: their Potential and Cursed Energy are whatever the admin typed.
	if exists (select 1 from public.characters where id = char_id and admin_character) then
		return sheet;
	end if;

	select result into pot from public.player_rolls
	where character_id = char_id and kind = 'potential' and status <> 'void'
	order by created_at desc limit 1;
	select result into ce from public.player_rolls
	where character_id = char_id and kind = 'cursed_energy' and status <> 'void'
	order by created_at desc limit 1;

	if jsonb_typeof(sheet) <> 'object' then sheet := '{}'::jsonb; end if;

	if jsonb_typeof(sheet -> 'inheritance') = 'object' then
		fam_pot := public.inherited_potential(sheet, char_id);
		fam_ce := public.inherited_ce(sheet, char_id);
		-- The member rolled (or the family no longer hands out that pick): the family's side of the
		-- choice is spent, and its pick comes back off the sheet.
		if fam_pot is null and coalesce(sheet #>> '{inheritance,potential}', '') <> '' then
			sheet := jsonb_set(sheet, '{inheritance,potential}', '""'::jsonb);
		end if;
	end if;

	if fam_pot is not null then
		sheet := jsonb_set(
			sheet, '{potential}',
			coalesce(case when jsonb_typeof(sheet -> 'potential') = 'object' then sheet -> 'potential' end, '{}'::jsonb)
				|| jsonb_build_object('grade', fam_pot, 'roll', null)
		);
	elsif pot is not null or blank_missing then
		sheet := jsonb_set(
			sheet, '{potential}',
			coalesce(case when jsonb_typeof(sheet -> 'potential') = 'object' then sheet -> 'potential' end, '{}'::jsonb)
				|| jsonb_build_object('grade', coalesce(pot ->> 'grade', ''), 'roll', pot -> 'roll')
		);
	end if;

	if jsonb_typeof(sheet -> 'systems') = 'array' and (ce is not null or fam_ce is not null or blank_missing) then
		select coalesce(jsonb_agg(
			case when e ->> 'system' = 'jujutsu-kaisen' then
				e || jsonb_build_object('fields',
					coalesce(case when jsonb_typeof(e -> 'fields') = 'object' then e -> 'fields' end, '{}'::jsonb)
						|| case when fam_ce is not null
							then jsonb_build_object('ceClass', fam_ce ->> 'class', 'ceAmount', null, 'ceLevel', fam_ce ->> 'detail')
							else jsonb_build_object('ceClass', coalesce(ce ->> 'class', ''), 'ceAmount', ce -> 'cep', 'ceLevel', ce -> 'level') end)
			else e end
			order by ord), '[]'::jsonb)
		into systems
		from jsonb_array_elements(sheet -> 'systems') with ordinality as x (e, ord);
		sheet := jsonb_set(sheet, '{systems}', systems);
	end if;

	return sheet;
end;
$$;

revoke execute on function public.apply_rolls(jsonb, uuid, boolean) from public, anon, authenticated;

-- As before, plus the family's Potential locks rolling: a member whose family hands out their
-- Potential ('mandatory') can never roll one, and a member who already took the family's can't
-- roll one either. The family pick is honoured only while the choice is still open, so a roll and
-- a family pick can never both land on one character.
create or replace function public.perform_roll(p_user uuid, p_kind public.roll_kind, p_character uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
	c public.characters;
	r public.player_rolls;
	bound public.characters;
	label text := case when p_kind = 'potential' then 'Potential' else 'Cursed Energy' end;
	res jsonb;
	fam_pot text;
begin
	select * into c from public.characters where id = p_character for update;
	if c.id is null or c.owner_id is distinct from p_user then
		raise exception 'Character not found.' using errcode = '42501';
	end if;
	if c.kind <> 'oc' then
		raise exception 'Canon tryouts don''t roll.';
	end if;
	if c.status = 'denied' then
		raise exception 'This character was denied and is locked.';
	end if;
	if p_kind = 'cursed_energy' and not exists (
		select 1 from jsonb_array_elements(case when jsonb_typeof(c.sheet -> 'systems') = 'array' then c.sheet -> 'systems' else '[]'::jsonb end) e
		where e ->> 'system' = 'jujutsu-kaisen'
	) then
		raise exception 'Add the Jujutsu Kaisen system to this character (and save) before rolling Cursed Energy.';
	end if;

	-- This character already has its roll: just return it.
	select * into r from public.player_rolls
	where character_id = c.id and kind = p_kind and status <> 'void'
	order by created_at desc limit 1;
	if r.id is not null then
		update public.characters set sheet = public.apply_rolls(sheet, id, false) where id = c.id;
		return r.result || jsonb_build_object('existing', true);
	end if;

	-- The family's Potential locks rolling: a family that hands out members' Potentials ('mandatory')
	-- rules out a roll, and so does one the member already took ('optional' lets them pick either).
	if p_kind = 'potential' then
		fam_pot := public.inherited_potential(c.sheet, c.id);
		if fam_pot is not null then
			raise exception 'You took % Potential from your family instead of rolling. That choice is locked in.', fam_pot;
		end if;
		if exists (
			select 1 from public.family_perks p
			where p.kind = 'trait_slots'
				and coalesce(p.details #>> '{traitRules,potentialMode}', '') = 'mandatory'
				and jsonb_array_length(coalesce(p.details #> '{traitRules,potentials}', '[]'::jsonb)) > 0
				and public.inherits_perk(c.sheet, c.id, p)
		) then
			raise exception 'Your family hands out its members'' Potential: take it on the character sheet instead of rolling.';
		end if;
	end if;

	-- An unsettled roll from another character follows the player.
	select * into r from public.player_rolls where owner_id = p_user and kind = p_kind and status = 'active' for update;
	if r.id is not null then
		select * into bound from public.characters where id = r.character_id;
		if bound.id is not null and bound.status <> 'denied' then
			raise exception 'Your % roll is locked to "%". Get that character approved first, or ask an admin for an override code.', label, bound.name;
		end if;
		update public.player_rolls set character_id = c.id where id = r.id;
		insert into public.roll_events (owner_id, actor_id, action, detail)
		values (p_user, p_user, 'moved', jsonb_build_object('kind', p_kind, 'roll', r.id, 'to', c.id, 'from', r.character_id));
		update public.characters set sheet = public.apply_rolls(sheet, id, false) where id = c.id;
		return r.result || jsonb_build_object('existing', true, 'carried', true);
	end if;

	if exists (select 1 from public.roll_locks where owner_id = p_user) then
		raise exception 'An admin has locked rolling on your account. Ask an admin if you think this is a mistake.';
	end if;

	if p_kind = 'potential' then
		res := jsonb_build_object('roll', public.roll_die(500));
		res := res || jsonb_build_object('grade', public.potential_for((res ->> 'roll')::int));
	else
		res := public.ce_result(public.roll_die(1260), 1);
		res := public.ce_result(
			(res ->> 'classRoll')::int,
			public.roll_die(jsonb_array_length(public.ce_levels() -> (res ->> 'class')))
		);
	end if;

	insert into public.player_rolls (owner_id, kind, result, character_id) values (p_user, p_kind, res, c.id) returning * into r;
	insert into public.roll_events (owner_id, actor_id, action, detail)
	values (p_user, p_user, 'rolled', jsonb_build_object('kind', p_kind, 'roll', r.id, 'character', c.id, 'result', res));
	update public.characters set sheet = public.apply_rolls(sheet, id, false) where id = c.id;
	return res;
end;
$$;

revoke execute on function public.perform_roll(uuid, public.roll_kind, uuid) from public, anon, authenticated;
grant execute on function public.perform_roll(uuid, public.roll_kind, uuid) to service_role;