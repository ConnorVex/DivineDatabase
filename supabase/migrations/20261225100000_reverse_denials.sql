-- Reversing denials: Tatsuya and Minako can reopen anything that was denied or declined. It goes
-- back to waiting, as if it was never decided, and is then approved (or denied again) the normal
-- way, so everything approving does still happens.
--
--   * Kinds: characters, evolutions, families, family perks, equipment, tryouts, sealed-family
--     access and M:AFO requests. (Declined join requests are deleted, so there's nothing to reopen.)
--   * Evolutions: denying one throws its changes away. From now on the changes are kept on the
--     request, so a reopen puts them back and the evolution waits for review again. Evolutions
--     denied before this have no copy: reopening sends them back to the player to make again.
--   * The player hears about it in their inbox and is pinged in the public Discord channel, with
--     the note Tatsuya or Minako wrote (an evolution sent back to be redone gets the usual "needs a
--     few changes" ping instead). A reopened tryout is also back on the family owner's to-dos.
--   * Every reversal is logged in public.denial_reversals.

-- ───────────────────────────── Who ─────────────────────────────

create or replace function public.can_reverse_denials()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
	select public.can_set_pillars();
$$;

-- ───────────────────────────── Log ─────────────────────────────

create table if not exists public.denial_reversals (
	id bigint generated always as identity primary key,
	kind text not null,
	ref text not null,
	title text not null default '',
	note text not null default '',
	reversed_by uuid references public.profiles (id) on delete set null,
	reversed_at timestamptz not null default now()
);
alter table public.denial_reversals enable row level security;
revoke all on public.denial_reversals from anon, authenticated;

-- ───────────────────────────── Evolutions keep their changes ─────────────────────────────

alter table public.evolution_requests add column if not exists denied_sheet jsonb;
alter table public.evolution_requests add column if not exists denied_name text;

-- As before; a denial now keeps the changes it throws away on the request.
create or replace function public.review_evolution(p_request uuid, p_outcome public.evolution_status, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
	r public.evolution_requests;
	c public.characters;
	entry jsonb;
begin
	perform public.require_admin();
	if p_outcome is null or p_outcome = 'pending' then
		raise exception 'The decision must be approved, needs_correction or denied.';
	end if;
	perform public.ensure_profile();

	select * into r from public.evolution_requests where id = p_request for update;
	if r.id is null or r.status not in ('pending', 'needs_correction') then
		raise exception 'That evolution isn’t waiting for a decision.';
	end if;
	select * into c from public.characters where id = r.character_id for update;

	if p_outcome = 'approved' then
		-- Add the entry to the evolution log, then approve: the changes become the approved sheet.
		entry := jsonb_build_object(
			'date', to_char(now() at time zone 'utc', 'YYYY-MM-DD'),
			'summary', r.summary,
			'earned', r.earned,
			'link', r.links,
			'request', r.id
		);
		update public.characters
		set sheet = jsonb_set(sheet, '{evolutions}', coalesce(sheet -> 'evolutions', '[]'::jsonb) || jsonb_build_array(entry))
		where id = c.id;
		perform public.review_character(c.id, 'approved', p_note);
	elsif p_outcome = 'needs_correction' then
		perform public.review_character(c.id, 'needs_correction', p_note);
	else
		-- Keep the changes (so the denial can be reversed), then throw them away: back to the last
		-- approved version, still approved.
		update public.evolution_requests set denied_sheet = c.sheet, denied_name = c.name where id = r.id;
		perform set_config('portal.evolution_denied', 'on', true);
		update public.characters set sheet = approved_sheet, name = coalesce(approved_name, name), status = 'approved' where id = c.id;
		perform set_config('portal.evolution_denied', 'off', true);
		insert into public.review_notes (character_id, author_id, outcome, body)
		values (c.id, auth.uid(), null, 'Evolution denied' || case when coalesce(p_note, '') <> '' then ': ' || p_note else '.' end);
	end if;

	update public.evolution_requests
	set status = p_outcome, review_note = coalesce(p_note, ''), reviewed_at = now(), reviewed_by = auth.uid()
	where id = r.id;
end;
$$;

-- ───────────────────────────── Listing ─────────────────────────────

-- Everything denied or declined, newest first: { kind, id, title, subtitle, player, reason,
-- decided_at, note } where note says what a reopen will do when it isn't the plain "back to review".
create or replace function public.denials_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
	if not public.can_reverse_denials() then
		raise exception 'Only Tatsuya or Minako can reverse denials.' using errcode = '42501';
	end if;
	return coalesce((
		select jsonb_agg(to_jsonb(d) order by d.decided_at desc nulls last)
		from (
			select 'character' as kind, c.id::text as id, c.name as title,
				case when c.kind = 'canon' then 'Canon tryout' else 'OC' end as subtitle,
				p.display_name as player,
				coalesce((select n.body from public.review_notes n where n.character_id = c.id and n.outcome = 'denied' order by n.created_at desc limit 1), '') as reason,
				c.reviewed_at as decided_at, '' as note
			from public.characters c left join public.profiles p on p.id = c.owner_id
			where c.status = 'denied'
			union all
			select 'evolution', e.id::text, coalesce(c.approved_name, c.name), left(e.summary, 200), p.display_name, e.review_note, e.reviewed_at,
				case when e.denied_sheet is null then 'Denied before changes were kept: reopening sends it back to the player to make the changes again.' else '' end
			from public.evolution_requests e join public.characters c on c.id = e.character_id left join public.profiles p on p.id = e.owner_id
			where e.status = 'denied'
			union all
			select 'family', f.id::text, f.name, 'New family', p.display_name, f.review_note, f.reviewed_at, ''
			from public.families f left join public.profiles p on p.id = f.owner_id
			where f.status = 'denied'
			union all
			select 'perk', k.id::text, k.title, 'Perk for ' || f.name, p.display_name, k.review_note, coalesce(k.reviewed_at, r.decided_at), ''
			from public.family_perks k join public.families f on f.id = k.family_id
				left join public.family_perk_requests r on r.id = k.request_id
				left join public.profiles p on p.id = coalesce(r.sent_by, f.owner_id)
			where k.status = 'denied'
			union all
			select 'equipment', q.id::text, q.name, 'Equipment for ' || coalesce(c.approved_name, c.name), p.display_name, q.review_note, q.reviewed_at, ''
			from public.equipment_requests q left join public.characters c on c.id = q.character_id left join public.profiles p on p.id = q.owner_id
			where q.status = 'denied'
			union all
			select 'tryout', t.id::text, t.character_name, 'Tryout for ' || f.name, p.display_name, t.owner_note, t.reviewed_at,
				'Goes back to the family owner to decide.'
			from public.family_tryouts t join public.families f on f.id = t.family_id left join public.profiles p on p.id = t.player_id
			where t.status = 'declined'
			union all
			select 'sealed_access', a.family_id::text || ':' || a.player_id::text, f.name, 'See the Inheritance', p.display_name, '', a.decided_at,
				'Goes back to the family owner to decide.'
			from public.family_inheritance_access a join public.families f on f.id = a.family_id left join public.profiles p on p.id = a.player_id
			where a.status = 'declined'
			union all
			select 'mafo', m.id::text, coalesce(h.approved_name, h.name),
				case when m.action = 'steal' then 'Steal from ' || coalesce((select coalesce(approved_name, name) from public.characters where id = m.victim_character), 'a character')
					else 'Give ' || coalesce((select name from public.mafo_items where id = m.item_id), 'a power') || ' to '
						|| coalesce((select coalesce(approved_name, name) from public.characters where id = m.target_character), 'a character') end,
				p.display_name, m.reason, m.decided_at, ''
			from public.mafo_requests m join public.characters h on h.id = m.holder_character left join public.profiles p on p.id = m.requested_by
			where m.status = 'denied'
		) d
	), '[]'::jsonb);
end;
$$;

-- ───────────────────────────── Reversing ─────────────────────────────

-- Reopens one denial. p_kind and p_id come from denials_list(). Tells the player (inbox and a
-- Discord ping) with p_note. Returns what it did, in a few words.
create or replace function public.reverse_denial(p_kind text, p_id text, p_note text default '')
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
	note text := left(btrim(coalesce(p_note, '')), 1000);
	recipient uuid;
	inbox_kind text := p_kind;
	title text;
	what text;
	link text;
	ref text;
	done text := 'Reopened: it''s waiting for a decision again.';
	c public.characters;
	e public.evolution_requests;
	f public.families;
	k public.family_perks;
	q public.equipment_requests;
	t public.family_tryouts;
	a public.family_inheritance_access;
	m public.mafo_requests;
	fam_id uuid;
	player uuid;
	ping text;
	note_id text;
begin
	if not public.can_reverse_denials() then
		raise exception 'Only Tatsuya or Minako can reverse denials.' using errcode = '42501';
	end if;
	perform public.ensure_profile();

	begin
		if p_kind = 'character' then
			select * into c from public.characters where id = p_id::uuid for update;
			if c.id is null or c.status <> 'denied' then
				raise exception 'That character isn''t denied any more.' using errcode = 'P0001';
			end if;
			update public.characters set status = 'pending' where id = c.id;
			insert into public.review_notes (character_id, author_id, outcome, body)
			values (c.id, auth.uid(), null, 'Denial reversed: back in review' || case when note <> '' then ': ' || note else '.' end)
			returning id into note_id;
			recipient := c.owner_id; title := c.name; what := 'your character'; link := 'character/?id=' || c.id; ref := 'characters:' || c.id;

		elsif p_kind = 'evolution' then
			select * into e from public.evolution_requests where id = p_id::uuid for update;
			if e.id is null or e.status <> 'denied' then
				raise exception 'That evolution isn''t denied any more.' using errcode = 'P0001';
			end if;
			select * into c from public.characters where id = e.character_id for update;
			if c.status <> 'approved' then
				raise exception '% has another evolution open. Decide that one first.', coalesce(c.approved_name, c.name) using errcode = 'P0001';
			end if;
			if e.denied_sheet is not null then
				-- Put the changes back and send it for review again.
				perform set_config('portal.evolution_submit', 'on', true);
				update public.characters set sheet = e.denied_sheet, name = coalesce(nullif(e.denied_name, ''), name), status = 'pending' where id = c.id;
				perform set_config('portal.evolution_submit', 'off', true);
				update public.evolution_requests set status = 'pending', submitted_at = now(), reviewed_at = null, reviewed_by = null, denied_sheet = null, denied_name = null where id = e.id;
			else
				-- The changes are gone: the player makes them again and resends.
				update public.characters set status = 'needs_correction' where id = c.id;
				update public.evolution_requests set status = 'needs_correction',
					review_note = 'Denial reversed. Make your changes again and resend.' || case when note <> '' then ' ' || note else '' end
				where id = e.id;
				done := 'Reopened: sent back to the player to make the changes again (they were denied before changes were kept).';
			end if;
			insert into public.review_notes (character_id, author_id, outcome, body)
			values (c.id, auth.uid(), null, 'Evolution denial reversed' || case when note <> '' then ': ' || note else '.' end)
			returning id into note_id;
			recipient := e.owner_id; title := coalesce(c.approved_name, c.name); what := 'the evolution of your character';
			link := case when e.denied_sheet is null then 'evolve/?id=' else 'character/?id=' end || c.id; ref := 'evolution_requests:' || e.id;

		elsif p_kind = 'family' then
			select * into f from public.families where id = p_id::uuid for update;
			if f.id is null or f.status <> 'denied' then
				raise exception 'That family isn''t denied any more.' using errcode = 'P0001';
			end if;
			update public.families set status = 'pending', submitted_at = now(), reviewed_at = null, reviewed_by = null where id = f.id;
			recipient := f.owner_id; title := f.name; what := 'your family'; link := 'families/view/?f=' || f.slug; ref := 'families:' || f.id;

		elsif p_kind = 'perk' then
			select * into k from public.family_perks where id = p_id::uuid for update;
			if k.id is null or k.status <> 'denied' then
				raise exception 'That perk isn''t denied any more.' using errcode = 'P0001';
			end if;
			select * into f from public.families where id = k.family_id;
			if k.request_id is null then
				insert into public.family_perk_requests (family_id, sent_by) values (f.id, f.owner_id) returning id into k.request_id;
			end if;
			update public.family_perks set status = 'pending', reviewed_at = null, reviewed_by = null, request_id = k.request_id where id = k.id;
			update public.family_perk_requests set decided_at = null where id = k.request_id;
			select coalesce(sent_by, f.owner_id) into recipient from public.family_perk_requests where id = k.request_id;
			inbox_kind := 'perks'; title := k.title; what := 'the perk sent for ' || f.name || ','; link := 'families/view/?f=' || f.slug; ref := 'family_perks:' || k.id;

		elsif p_kind = 'equipment' then
			select * into q from public.equipment_requests where id = p_id::uuid for update;
			if q.id is null or q.status <> 'denied' then
				raise exception 'That equipment isn''t denied any more.' using errcode = 'P0001';
			end if;
			update public.equipment_requests set status = 'pending', reviewed_at = null, reviewed_by = null, updated_at = now() where id = q.id;
			recipient := q.owner_id; title := q.name; what := 'your equipment'; link := 'equipment/'; ref := 'equipment_requests:' || q.id;

		elsif p_kind = 'tryout' then
			select * into t from public.family_tryouts where id = p_id::uuid for update;
			if t.id is null or t.status <> 'declined' then
				raise exception 'That tryout isn''t declined any more.' using errcode = 'P0001';
			end if;
			select * into f from public.families where id = t.family_id;
			update public.family_tryouts set status = 'pending', reviewed_at = null where id = t.id;
			perform public.inbox_add(f.owner_id, 'todo_tryout', 'todo', t.character_name, 'Tryout for ' || f.name || ' (reopened by staff)', note,
				'families/view/?f=' || f.slug, 'family_tryouts:' || t.id);
			recipient := t.player_id; title := t.character_name; what := 'your tryout for ' || f.name || ','; link := 'families/view/?f=' || f.slug; ref := 'family_tryouts:' || t.id;

		elsif p_kind = 'sealed_access' then
			fam_id := split_part(p_id, ':', 1)::uuid;
			player := split_part(p_id, ':', 2)::uuid;
			select * into a from public.family_inheritance_access where family_id = fam_id and player_id = player for update;
			if a.family_id is null or a.status <> 'declined' then
				raise exception 'That request isn''t declined any more.' using errcode = 'P0001';
			end if;
			select * into f from public.families where id = a.family_id;
			update public.family_inheritance_access set status = 'pending', decided_at = null, decided_by = null where family_id = a.family_id and player_id = a.player_id;
			recipient := a.player_id; title := f.name; what := 'your request to see the Inheritance of'; link := 'families/view/?f=' || f.slug;
			ref := 'family_inheritance_access:' || a.family_id || ':' || a.player_id;

		elsif p_kind = 'mafo' then
			select * into m from public.mafo_requests where id = p_id::bigint for update;
			if m.id is null or m.status <> 'denied' then
				raise exception 'That M:AFO request isn''t denied any more.' using errcode = 'P0001';
			end if;
			update public.mafo_requests set status = 'pending', reason = '', decided_by = null, decided_at = null where id = m.id;
			select coalesce(approved_name, name) into title from public.characters where id = m.holder_character;
			recipient := m.requested_by; what := 'the M:AFO request of'; link := 'character/?id=' || m.holder_character; ref := 'mafo_requests:' || m.id;

		else
			raise exception 'Unknown kind of denial.' using errcode = '22023';
		end if;
	exception
		when unique_violation then
			raise exception 'It can''t be reopened: the player already has another one like it waiting (or a newer family). Decide or remove that one first.' using errcode = 'P0001';
		when invalid_text_representation then
			raise exception 'That denial wasn''t found.' using errcode = 'P0002';
	end;

	insert into public.denial_reversals (kind, ref, title, note, reversed_by) values (p_kind, ref, coalesce(title, ''), note, auth.uid());
	-- The history note on the character stays, but the player gets one message (below), not two.
	if note_id is not null then
		delete from public.inbox i where i.ref = 'review_notes:' || note_id;
	end if;

	-- Tell the player: inbox, then a ping in the public channel.
	perform public.inbox_add(recipient, inbox_kind, 'info', coalesce(title, ''),
		case when done like 'Reopened: sent back%' then 'Denial reversed: make the changes again and resend' else 'Denial reversed: back in review' end,
		note, link, ref);
	-- An evolution sent back already pings the player ("needs a few changes"), so only ping here
	-- when it went back to review.
	if done like 'Reopened: sent back%' then
		return done;
	end if;
	select p.discord_id into ping from public.profiles p where p.id = recipient;
	perform public.discord_post('discord_public_webhook', jsonb_build_object(
		'content', coalesce('<@' || ping || '>', 'A player') || ', the denial of ' || what || ' **' || public.discord_escape(coalesce(title, '')) || '** was reversed. It''s back in review.'
			|| case when note <> '' then E'\n> ' || public.discord_escape(replace(note, E'\n', ' ')) else '' end,
		'allowed_mentions', case when ping is not null
			then jsonb_build_object('users', jsonb_build_array(ping))
			else jsonb_build_object('parse', '[]'::jsonb) end
	));
	return done;
end;
$$;

-- ───────────────────────────── Grants ─────────────────────────────

revoke execute on function public.can_reverse_denials() from public;
revoke execute on function public.denials_list() from public, anon;
revoke execute on function public.reverse_denial(text, text, text) from public, anon;
grant execute on function public.can_reverse_denials() to anon, authenticated;
grant execute on function public.denials_list() to authenticated;
grant execute on function public.reverse_denial(text, text, text) to authenticated;
