// Permission Based power cards (Speed Force, the Chronon System, …). Their rules stay out of this
// public code: each card's definition is a row in locked_cards, which only players staff granted the
// system (and admins) can read. After login they're added to the list of systems like any other.
//
// Everyone else still sees the system's name (locked_systems is public), so a character's card shows
// as "Chronon" with nothing inside it, and can't be added.
import { supabase } from '../supabase.ts';
import { TRACKED_FIELDS } from './points.ts';
import { systemById, systems, type DefaultMove, type Field, type Fields, type SystemDef } from './systems.ts';

interface Condition {
	key: string;
	in: string[];
}

/** A locked card as stored in the database: a SystemDef without functions. */
export interface LockedDef {
	id: string;
	label: string;
	tile?: SystemDef['tile'];
	fields: Field[];
	groups?: { label: string; keys: string[] }[];
	notes?: string[];
	/** Moves the system always gives; `when` lists field values that must all match. */
	defaultMoves?: (DefaultMove & { when?: Condition[] })[];
}

const matches = (f: Fields, when: Condition[] = []) => when.every((c) => c.in.includes(String(f[c.key] ?? '')));

function add(def: SystemDef) {
	const at = systems.findIndex((s) => s.id === def.id);
	if (at >= 0) systems[at] = def;
	else systems.push(def);
	systemById.set(def.id, def);
}

function fromDb(d: LockedDef): SystemDef {
	const moves = d.defaultMoves;
	return {
		id: d.id,
		label: d.label,
		locked: true,
		tile: d.tile,
		fields: Array.isArray(d.fields) ? d.fields : [],
		groups: d.groups,
		notes: d.notes,
		defaultMoves: moves?.length ? (f) => moves.filter((m) => matches(f, m.when)).map(({ when: _when, ...m }) => m) : undefined,
	};
}

/** Adds full locked cards to the list of systems (from the database, or a dev preview). */
export function registerLockedCards(defs: LockedDef[]) {
	for (const d of defs) {
		if (!d?.id) continue;
		const def = fromDb(d);
		add(def);
		TRACKED_FIELDS[def.id] = def.fields.filter((f) => f.tracked).map((f) => f.key);
	}
}

let ready: Promise<void> | null = null;

/** Adds the locked systems to the list: full cards for the ones this player may use, empty named
 * ones for the rest. Safe to call often; it only loads once per page. */
export function lockedCardsReady(): Promise<void> {
	ready ??= (async () => {
		if (!supabase) return;
		const names = await supabase.from('locked_systems').select('slug, name');
		for (const s of names.data ?? []) if (!systemById.has(s.slug)) add({ id: s.slug, label: s.name.replace(/ System$/, ''), locked: true, stub: true, fields: [] });
		const { data: session } = await supabase.auth.getSession();
		if (!session.session) return;
		const cards = await supabase.from('locked_cards').select('def');
		registerLockedCards((cards.data ?? []).map((row) => row.def as LockedDef));
	})().catch((err) => console.warn('Locked systems did not load:', err));
	return ready;
}
