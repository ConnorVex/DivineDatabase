// Maximum All For One (M:AFO): a custom Quirk that steals Quirks, Abilities and Conduits, stores them
// and gives them to others. All For One (AFO) is the original: it steals only regular Quirks, 30 slots, no MQP. The database does the moving (see the maximum_all_for_one migration);
// this file is the card, the storage maths and the wording, with no database calls, so tests can use it.
import type { SystemEntry } from './sheet.ts';

export const MAFO_TREE = 'mha-mafo';
export type MafoKind = 'quirk' | 'ability' | 'conduit';
/** Which All For One: Maximum (M:AFO) or the original (AFO). They share the storage system. */
export type MafoLine = 'mafo' | 'afo';
export const LINE_SHORT: Record<MafoLine, string> = { mafo: 'M:AFO', afo: 'AFO' };
export const MAFO_KINDS: { id: MafoKind; label: string; plural: string }[] = [
	{ id: 'quirk', label: 'Quirk', plural: 'Quirks' },
	{ id: 'ability', label: 'Ability', plural: 'Abilities' },
	{ id: 'conduit', label: 'Conduit', plural: 'Conduits' },
];

export interface MafoCapacity {
	quirk: number;
	ability: number;
	conduit: number;
	/** Infinite Capacity: no storage limits. */
	unlimited: boolean;
	/** RP a decaying power (M:AFO: an Ability, AFO: an unstable Quirk) lasts before it's gone. Staff count the RP down. */
	decayRp: number;
	/** When Ability Stabilization was bought (Abilities stop decaying from then). */
	stableSince: string | null;
	conduitTransfer: boolean;
}

export interface MafoItem {
	id: number;
	kind: MafoKind;
	tier: string;
	slots: number;
	mqp: number;
	name: string;
	source_name: string;
	status: 'stored' | 'transferred';
	stolen_at: string;
	transferred_at: string | null;
	transferred_to: string | null;
	decayed: boolean;
	decayed_at: string | null;
	/** Whether it decays: always for an M:AFO Ability; for an AFO Quirk, when it was unstable (staff can change it). */
	decays: boolean;
	/** RP staff have counted against this Ability so far. */
	rp_used: number;
	/** RP left before it decays: null when it doesn't decay (doesn't decay, given away, decayed or stabilised). */
	rp_left: number | null;
	card: SystemEntry;
}

export interface MafoRequest {
	id: number;
	action: 'steal' | 'transfer';
	status: 'pending' | 'approved' | 'denied';
	note: string;
	reason: string;
	requested_at: string;
	victim_name: string | null;
	card_name: string | null;
	item_name: string | null;
	target_name: string | null;
}

export interface MafoState {
	card_key: string;
	line: MafoLine;
	weaker: boolean;
	/** The viewer is staff: they count decay and edit storage directly. */
	staff: boolean;
	/** Only for the owner and admins. */
	free_actions: boolean | null;
	capacity: MafoCapacity;
	items: MafoItem[];
	/** Only for the owner and admins (null otherwise). */
	requests: MafoRequest[] | null;
}

/** A card M:AFO could take, and what it's worth (or why it can't). */
export interface MafoTargetCard {
	key: string;
	system: string;
	kind?: MafoKind;
	tier?: string;
	slots?: number;
	mqp?: number;
	name?: string;
	error?: string;
	/** AFO: this Quirk is unstable right now, so it would decay in storage. */
	unstable?: boolean;
}

export interface MafoTarget {
	id: string;
	name: string;
	owner: string | null;
	cards: MafoTargetCard[];
}

export interface MafoQueueItem {
	id: number;
	action: 'steal' | 'transfer';
	note: string;
	requested_at: string;
	holder_id: string;
	holder_name: string;
	line: MafoLine;
	weaker: boolean;
	victim_name: string | null;
	card: (MafoTargetCard & { system: string }) | null;
	item: { name: string; kind: MafoKind; tier: string; slots: number } | null;
	target_name: string | null;
}

export interface MafoHolder {
	character_id: string;
	card_key: string;
	line: MafoLine;
	weaker: boolean;
	free_actions: boolean;
	name: string;
	granted_at: string;
}

const ABOUT_FULL = `A Maximum Variant Quirk: every upgrade on its tree can be unlocked, and it never goes through Instability. It takes Quirks, Abilities and Conduits from others, stores them, and can give them to someone else.

**Storage:** 100 Quirk slots (Regular 1, Plus 2, Maximum 3, Infinite 50), 50 Ability slots (1 each) and 86 Conduit slots (Elemental 1, Energy 4, Psychic 8, Meta 40, Quantum 73). Upgrades on the M:AFO skill tree add more.

**Meta Quirk Points (MQP):** every steal gives MQP, which traits don't change. Quirks: Regular 1, Plus 2, Maximum 4, Infinite 10. Abilities: Production 3, Controller 6, Accumulation 8, Transformation 15. Conduits: Elemental 5, Energy 10, Psychic 20, Meta 30, Quantum 50. Spend them on the M:AFO skill tree.`;

const DRAWBACKS_FULL = `A stolen Ability decays after 3 RP in storage (staff count them), unless upgrades preserve or stabilise it.

Conduits can't be given to others without Conduit Transference.

God class Abilities, Biologically Enhanced Conduits, Adolla Bursts, Graces, Blessings and Limited Abilities can't be taken.

**Singularity:** storing more than M:AFO can hold maxes every stat except Intelligence, and the user dies in 4 turns.`;

const ABOUT_WEAKER = `A weaker Maximum All For One, still a Maximum Variant that never goes through Instability. It takes Quirks, Abilities and Conduits from others, stores them, and can give them to someone else, with half the storage: 50 Quirk slots, 25 Ability slots and 43 Conduit slots.`;

const DRAWBACKS_WEAKER = `No upgrades and no Meta Quirk Points.

Only 2 Weaker M:AFOs can exist at a time.

A stolen Ability decays after 3 RP in storage (staff count them). Conduits can't be given to others.

God class Abilities, Biologically Enhanced Conduits, Adolla Bursts, Graces, Blessings and Limited Abilities can't be taken.

**Singularity:** storing more than it can hold maxes every stat except Intelligence, and the user dies in 4 turns.`;

/** Fields the holder still fills in on their M:AFO card. */
const OWN_FIELDS = ['subclass', 'power', 'range', 'factor', 'upgradePoints', 'awakenings', 'awakeningLog', 'variantCapabilities'];

export const MAFO_TITLE = 'Maximum: All For One';
export const mafoTitle = (weaker: boolean) => (weaker ? 'Weaker Maximum: All For One' : MAFO_TITLE);

/** The M:AFO Quirk card Tatsuya's grant adds to a sheet. It's locked like a granted power and sits on top of the card limit. */
export function mafoCard(weaker: boolean, key = Math.random().toString(36).slice(2, 10)): SystemEntry {
	return {
		key,
		system: 'quirk',
		fields: { name: mafoTitle(weaker), type: 'Emitter', subclass: 'None', power: 'No Power', range: 'Physical', variant: 'Maximum', mafo: weaker ? 'Weaker' : 'Full' },
		description: '',
		skills: [],
		rollProofs: {},
		powerLink: {
			powerId: 'mafo',
			grantId: null,
			title: mafoTitle(weaker),
			own: OWN_FIELDS,
			ownSkills: true,
			about: weaker ? ABOUT_WEAKER : ABOUT_FULL,
			drawbacks: weaker ? DRAWBACKS_WEAKER : DRAWBACKS_FULL,
		},
	};
}

export const isMafoCard = (e: Pick<SystemEntry, 'fields'>) => e.fields.mafo === 'Full' || e.fields.mafo === 'Weaker';

const ABOUT_AFO = `The original All For One, the version that survived the Singularity first. On physical contact it steals a Quirk; the target is in a Steal State and can't fight back. It stores what it takes, can give any number of them to one person, and can merge Quirks into Hybrids with no recoil.

**Storage:** 30 Quirk slots, 1 slot per Quirk. Only Quirks: no Abilities or Conduits.

**Steal times:** Emitter 1 turn, Transformation 2 turns, Mutation 3 turns, Accumulation 4 turns.

**Vestige:** previous users live on in a Vestige Realm, and one with a stronger will can take over the holder's body.`;

const DRAWBACKS_AFO = `It can't take evolved Quirks (Plus, Maximum or Infinite variants).

An unstable Quirk lasts about 3 RP in storage before it self-destructs (staff count them), and may take other Quirks with it.

A stolen Quirk with a damaged Quirk Factor comes with that damage. A Quirk can revolt against AFO (roll 1d20 for how many Quirks are lost), though this is virtually unheard of.

**Singularity:** storing more than 30 maxes every stat except Intelligence, and the user dies in 4 turns.`;

const ABOUT_AFO_WEAKER = `A weaker All For One granted by an AFO holder. It steals Quirks on physical contact, stores them and gives them away, with half the storage: 15 Quirk slots.`;

const DRAWBACKS_AFO_WEAKER = `No upgrades, and it can't be passed on.

Only 2 Weaker AFOs can exist at a time.

It can't take evolved Quirks (Plus, Maximum or Infinite variants). An unstable Quirk self-destructs after about 3 RP in storage.

**Singularity:** storing more than 15 maxes every stat except Intelligence, and the user dies in 4 turns.`;

/** Fields an AFO holder fills in: it's an ordinary Quirk otherwise, and can go through Instability. */
const AFO_OWN = ['type', 'subclass', 'power', 'range', 'factor', 'upgradePoints', 'awakenings', 'awakeningLog', 'variant', 'variantCapabilities'];

export const AFO_TITLE = 'All For One';
export const afoTitle = (weaker: boolean) => (weaker ? 'Weaker All For One' : AFO_TITLE);

/** The AFO Quirk card Tatsuya's grant adds to a sheet. Locked like a granted power, on top of the card limit. */
export function afoCard(weaker: boolean, key = Math.random().toString(36).slice(2, 10)): SystemEntry {
	return {
		key,
		system: 'quirk',
		fields: { name: afoTitle(weaker), type: 'Emitter', subclass: 'None', power: 'No Power', range: 'Physical', variant: 'None', afo: weaker ? 'Weaker' : 'Full' },
		description: '',
		skills: [],
		rollProofs: {},
		powerLink: {
			powerId: 'afo',
			grantId: null,
			title: afoTitle(weaker),
			own: AFO_OWN,
			ownSkills: true,
			about: weaker ? ABOUT_AFO_WEAKER : ABOUT_AFO,
			drawbacks: weaker ? DRAWBACKS_AFO_WEAKER : DRAWBACKS_AFO,
		},
	};
}

export const isAfoCard = (e: Pick<SystemEntry, 'fields'>) => e.fields.afo === 'Full' || e.fields.afo === 'Weaker';

/** "Weaker AFO", "Maximum: All For One"… for headings. */
export const lineTitle = (line: MafoLine, weaker: boolean) => (line === 'afo' ? afoTitle(weaker) : mafoTitle(weaker));

/** Slots used per kind by what's still stored (a decayed power no longer takes a slot). Kinds it can't hold (AFO: Abilities, Conduits) are left out unless something is in them. */
export function mafoUsage(state: Pick<MafoState, 'items' | 'capacity'>) {
	const holds = (k: MafoKind) => state.capacity.unlimited || state.capacity[k] > 0 || state.items.some((i) => i.kind === k && i.status === 'stored' && !i.decayed);
	return MAFO_KINDS.filter((k) => holds(k.id)).map((k) => {
		const used = state.items.filter((i) => i.kind === k.id && i.status === 'stored' && !i.decayed).reduce((n, i) => n + i.slots, 0);
		const cap = state.capacity[k.id];
		return { ...k, used, cap, over: !state.capacity.unlimited && used > cap };
	});
}

/** Over capacity in any storage: the holder is in Singularity. */
export const inSingularity = (state: Pick<MafoState, 'items' | 'capacity'>) => mafoUsage(state).some((u) => u.over);

/** "2 RP left", "1 RP left", or null when the item doesn't decay. */
export function decayLeft(item: Pick<MafoItem, 'decays' | 'status' | 'decayed' | 'rp_left'>): string | null {
	if (!item.decays || item.status !== 'stored' || item.decayed || item.rp_left == null) return null;
	return `${item.rp_left} RP left`;
}

/** The tiers of each kind, with the slots and MQP the M:AFO rules give them (what a hand-added power starts with). */
export const MAFO_TIERS: Record<MafoKind, { tier: string; slots: number; mqp: number }[]> = {
	quirk: [
		{ tier: 'Regular', slots: 1, mqp: 1 },
		{ tier: 'Plus', slots: 2, mqp: 2 },
		{ tier: 'Maximum', slots: 3, mqp: 4 },
		{ tier: 'Infinite', slots: 50, mqp: 10 },
	],
	ability: [
		{ tier: 'Production', slots: 1, mqp: 3 },
		{ tier: 'Controller', slots: 1, mqp: 6 },
		{ tier: 'Accumulation', slots: 1, mqp: 8 },
		{ tier: 'Transformation', slots: 1, mqp: 15 },
	],
	conduit: [
		{ tier: 'Elemental', slots: 1, mqp: 5 },
		{ tier: 'Energy', slots: 4, mqp: 10 },
		{ tier: 'Psychic', slots: 8, mqp: 20 },
		{ tier: 'Meta', slots: 40, mqp: 30 },
		{ tier: 'Quantum', slots: 73, mqp: 50 },
	],
};

/** What a stolen card is, in a few words: "Maximum Quirk · 3 slots · 4 MQP". */
export function worth(c: { kind?: MafoKind; tier?: string; slots?: number; mqp?: number }, withMqp = true): string {
	const kind = MAFO_KINDS.find((k) => k.id === c.kind)?.label ?? '';
	return [`${c.tier} ${kind}`.trim(), `${c.slots} slot${c.slots === 1 ? '' : 's'}`, withMqp ? `${c.mqp} MQP` : ''].filter(Boolean).join(' · ');
}
