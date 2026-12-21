// Trait roll requests (20261227100000_trait_roll_requests.sql): a player asks from the sheet's Traits
// step, staff roll it in the Weighted Roller app, and the traits come back here. Pure logic only;
// the database calls are in traitRolls.ts.

export type TraitRollStatus = 'pending' | 'claimed' | 'rolled' | 'declined' | 'cancelled';

export interface TraitRollRequest {
	id: string;
	character_id: string;
	note: string;
	status: TraitRollStatus;
	results: { name: string }[];
	staff_note: string;
	created_at: string;
	decided_at: string | null;
}

/** An open request in the admin queue (admin_trait_roll_queue). */
export interface TraitRollQueueItem {
	id: string;
	status: 'pending' | 'claimed';
	note: string;
	createdAt: string;
	claimedAt: string | null;
	claimedBy: string | null;
	claimedByMe: boolean;
	characterId: string;
	characterName: string;
	characterStatus: string;
	characterKind: string;
	ownerId: string;
	ownerName: string | null;
	traits: string[];
}

export const STATUS_TEXT: Record<TraitRollStatus, string> = {
	pending: 'Waiting for staff',
	claimed: 'Staff are rolling it',
	rolled: 'Rolled',
	declined: 'Declined',
	cancelled: 'Cancelled',
};

export const isOpen = (r: Pick<TraitRollRequest, 'status'>) => r.status === 'pending' || r.status === 'claimed';

/** The request still waiting for staff, if any (there's at most one per character). */
export function openRequest<T extends Pick<TraitRollRequest, 'status'>>(requests: T[]): T | undefined {
	return requests.find(isOpen);
}

/** Finished requests worth showing (rolled or declined), newest first. Cancelled ones are left out. */
export function finishedRequests<T extends Pick<TraitRollRequest, 'status' | 'created_at'>>(requests: T[]): T[] {
	return requests.filter((r) => r.status === 'rolled' || r.status === 'declined').sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export type RolledTraitState = 'picked' | 'addable' | 'no_room' | 'unknown';

export interface RolledTrait {
	name: string;
	/** How the trait is listed on the site ('' when the site doesn't know it). */
	listed: string;
	state: RolledTraitState;
	/** Slots it would take. */
	slots: number;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * What the player can do with each rolled trait: it's already on the sheet, it can be added, it
 * doesn't fit in the free slots, or the site doesn't list it (staff add those by hand). Names match
 * without regard to case or spacing, since the roller app's lists are typed by staff.
 */
export function rolledTraits(results: { name: string }[], picked: string[], known: Map<string, number>, slotsLeft: number): RolledTrait[] {
	const byNorm = new Map([...known.keys()].map((k) => [norm(k), k]));
	const have = new Set(picked.map(norm));
	return results.map(({ name }) => {
		const listed = byNorm.get(norm(name)) ?? '';
		const slots = listed ? known.get(listed) ?? 1 : 1;
		const state: RolledTraitState = have.has(norm(name)) ? 'picked' : !listed ? 'unknown' : slots > slotsLeft ? 'no_room' : 'addable';
		return { name, listed, state, slots };
	});
}

/** "2 hours ago", "3 days ago": how long a request has waited, for the admin queue. */
export function waited(iso: string, now = Date.now()): string {
	const h = (now - new Date(iso).getTime()) / 36e5;
	if (h < 1) return 'just now';
	if (h < 48) return `${Math.floor(h)}h ago`;
	return `${Math.floor(h / 24)} days ago`;
}
