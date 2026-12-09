// Reversing denials: the types, labels and filtering, with no database calls, so tests can use them.
export type DenialKind = 'character' | 'evolution' | 'family' | 'perk' | 'equipment' | 'tryout' | 'sealed_access' | 'mafo';

export interface Denial {
	kind: DenialKind;
	id: string;
	title: string;
	subtitle: string;
	player: string | null;
	reason: string;
	decided_at: string | null;
	/** What a reopen does when it isn't simply "back to review". */
	note: string;
}

export const DENIAL_KINDS: { id: DenialKind; label: string }[] = [
	{ id: 'character', label: 'Character' },
	{ id: 'evolution', label: 'Evolution' },
	{ id: 'family', label: 'Family' },
	{ id: 'perk', label: 'Family perk' },
	{ id: 'equipment', label: 'Equipment' },
	{ id: 'tryout', label: 'Tryout' },
	{ id: 'sealed_access', label: 'Sealed family' },
	{ id: 'mafo', label: 'All For One' },
];
export const denialLabel = (k: DenialKind) => DENIAL_KINDS.find((x) => x.id === k)?.label ?? k;

/** Denials matching a search (title, what it's about, player or reason) and a kind ('' for all). */
export function filterDenials(all: Denial[], kind: DenialKind | '', query: string): Denial[] {
	const q = query.trim().toLowerCase();
	return all.filter(
		(d) => (!kind || d.kind === kind) && (!q || [d.title, d.subtitle, d.player ?? '', d.reason].some((t) => t.toLowerCase().includes(q))),
	);
}
