-- Locked power panels: Permission Based systems (Speed Force, Chronon) get a power card on the
-- Divine Database, but their rules stay out of the public code. Each card's definition (fields,
-- groups, default moves) is a row in locked_cards, readable only by players granted the system
-- (and admins). The site adds them to its list of systems after login.
--
-- Their skill trees are ordinary skill_trees rows marked locked, so only the same players see them.
-- The definitions, trees and point currencies themselves are NOT in this file: they live in
-- supabase/private/ (gitignored) and are loaded by hand in the SQL Editor.
--
-- Run once in the SQL Editor after 20261222100000 (or any time after 20261111100000_locked_systems.sql).

create table if not exists public.locked_cards (
	system text primary key references public.locked_systems (slug) on delete cascade,
	-- A SystemDef as JSON: id, label, fields, groups, notes, defaultMoves (each with optional "when").
	def jsonb not null,
	updated_at timestamptz not null default now()
);

alter table public.locked_cards enable row level security;

drop policy if exists "granted players read locked cards" on public.locked_cards;
create policy "granted players read locked cards" on public.locked_cards
	for select to authenticated using (public.has_system_access(system));

revoke all on public.locked_cards from anon, authenticated;
grant select on public.locked_cards to authenticated;
grant all on public.locked_cards to service_role;


-- ───────────────────────────── Locked skill trees ─────────────────────────────

alter table public.skill_trees add column if not exists locked text references public.locked_systems (slug) on delete cascade;

-- Everyone reads the open trees; a locked tree only with access to its system.
drop policy if exists "Anyone reads trees" on public.skill_trees;
drop policy if exists "anyone reads open trees" on public.skill_trees;
drop policy if exists "granted players read locked trees" on public.skill_trees;
create policy "anyone reads open trees" on public.skill_trees
	for select to anon using (locked is null);
create policy "granted players read locked trees" on public.skill_trees
	for select to authenticated using (locked is null or public.has_system_access(locked));

drop policy if exists "Anyone reads tree nodes" on public.skill_tree_nodes;
drop policy if exists "anyone reads open tree nodes" on public.skill_tree_nodes;
drop policy if exists "granted players read locked tree nodes" on public.skill_tree_nodes;
create policy "anyone reads open tree nodes" on public.skill_tree_nodes
	for select to anon using (exists (select 1 from public.skill_trees t where t.id = tree_id and t.locked is null));
create policy "granted players read locked tree nodes" on public.skill_tree_nodes
	for select to authenticated using (exists (select 1 from public.skill_trees t
		where t.id = tree_id and (t.locked is null or public.has_system_access(t.locked))));
