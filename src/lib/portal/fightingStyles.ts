// Fighting Styles as skills. Listed styles (the Index's Moveset and Flow pages) fill in their moves and
// stay locked; custom styles are written by the player and approved with the sheet. Moves gain Mastery
// like power skills: Practiced at 5 uses, Mastered at 15, then one Mastery Perk.
import data from '../../data/portal/fighting-styles.json' with { type: 'json' };

export type StyleClass = '' | 'moveset' | 'flow';
export type WeaponType = '' | 'blunt' | 'sharp' | 'ranged';
/** passive: always on (a Flow style's mechanics too) · move: a base move · ultimate: an Ultimate Mode move. */
export type MoveKind = 'passive' | 'move' | 'ultimate';

export interface StyleMove {
	name: string;
	kind: MoveKind;
	/** Power, Speed or other boost, or Counter / Debuff. */
	boost: string;
	cooldown: string;
	/** A cost to use it, e.g. Hamon Points. */
	cost: string;
	/** What it adds towards the Ultimate: UGP, or a requirement to land. */
	gauge: string;
	effect: string;
	/** Counted uses (at most 3 per session), for Mastery. */
	uses: number;
	/** The Mastery Perk picked at Mastered. */
	perk: string;
	/** What a Signature perk does. */
	perkNote: string;
}

export interface StylePassive {
	name: string;
	effect: string;
}

export interface StyleUltimate {
	name: string;
	/** How the Ultimate is gained. */
	gain: string;
	lasts: string;
	/** Anything after it ends, e.g. a hangover. */
	note: string;
	passives: StylePassive[];
}

export interface FightingStyle {
	name: string;
	rollProof: string;
	/** The listed style it is (its moves are synced from the Index and locked); '' for a custom style. */
	styleId: string;
	class: StyleClass;
	weapon: WeaponType;
	requirements: string;
	/** What the style is; for a custom Flow style, how it works. */
	about: string;
	moves: StyleMove[];
	ultimate: StyleUltimate | null;
	/** A style a family teaches: its moves come from the family's perk and stay locked. */
	familyLink?: StyleFamilyLink;
}

export interface StyleFamilyLink {
	perkId: string;
	familyId: string;
	/** The perk's name when it was linked. */
	title: string;
}

interface CatalogMove {
	kind: string;
	name: string;
	effect: string;
	boost: string;
	cooldown: string;
	cost: string;
	gauge: string;
}
export interface CatalogStyle {
	id: string;
	name: string;
	class: 'moveset' | 'flow';
	summary: string;
	fightWith: string;
	requirements: string;
	weapon: string;
	aliases?: string[];
	ultimate: { name: string; gain: string; lasts: string; note: string; intro?: string; passives: StylePassive[] } | null;
	moves: CatalogMove[];
}

export const STYLE_CATALOG = data.styles as CatalogStyle[];
export const styleById = new Map(STYLE_CATALOG.map((s) => [s.id, s]));
export const WEAPONS = data.weapons as Record<Exclude<WeaponType, ''>, { name: string; passive: string; about: string; effect: string }>;
export const WEAPON_TYPES = Object.keys(WEAPONS) as Exclude<WeaponType, ''>[];

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const byName = new Map<string, CatalogStyle>();
for (const s of STYLE_CATALOG) for (const n of [s.name, s.id, ...(s.aliases ?? [])]) byName.set(key(n), s);
/** The listed style a name refers to, if any. */
export const listedStyle = (name: string) => byName.get(key(name ?? ''));

/** Custom Moveset styles have exactly this many base moves, and this many Ultimate moves when they have an Ultimate. */
export const MOVESET_MOVES = 4;
export const PRACTICED = 5;
export const MASTERED = 15;

export const hasMastery = (m: Pick<StyleMove, 'kind'>) => m.kind !== 'passive';
export type MasteryRank = 'Untrained' | 'Practiced' | 'Mastered';
export function mastery(uses: number): { rank: MasteryRank; label: string } {
	const n = Math.max(0, Math.floor(Number(uses) || 0));
	if (n >= MASTERED) return { rank: 'Mastered', label: 'Mastered' };
	if (n >= PRACTICED) return { rank: 'Practiced', label: `Practiced (${n}/${MASTERED})` };
	return { rank: 'Untrained', label: `Untrained (${n}/${PRACTICED})` };
}

/** Mastery Perks a move can take: the Skill System's, with Swift and Efficient adapted to moves (no Stamina cost). */
export const MOVE_PERKS: { id: string; effect: string; costOnly?: boolean; cooldownOnly?: boolean; permission?: boolean }[] = [
	{ id: 'Honed', effect: '+2 Power for this move' },
	{ id: 'Swift', effect: 'Its cooldown drops by 1 turn', cooldownOnly: true },
	{ id: 'Reach', effect: 'One Range step further for this move' },
	{ id: 'Efficient', effect: 'Its cost drops (e.g. fewer Hamon Points)', costOnly: true },
	{ id: 'Signature', effect: 'Something unique to the move. Permission Based', permission: true },
];
/** Whether a move has a cooldown in turns that Swift can lower (not Single use). */
export const hasTurnCooldown = (m: Pick<StyleMove, 'cooldown'>) => /\d+\s*turns?/i.test(m.cooldown ?? '');
export const perksFor = (m: Pick<StyleMove, 'cost' | 'cooldown'>) =>
	MOVE_PERKS.filter((p) => (!p.costOnly || Boolean(m.cost?.trim())) && (!p.cooldownOnly || hasTurnCooldown(m)));

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const KINDS: MoveKind[] = ['passive', 'move', 'ultimate'];

export const emptyMove = (kind: MoveKind = 'move'): StyleMove => ({ name: '', kind, boost: '', cooldown: '', cost: '', gauge: '', effect: '', uses: 0, perk: '', perkNote: '' });

function normalizeMove(raw: unknown): StyleMove {
	const m = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof StyleMove, unknown>>;
	const kind = KINDS.includes(m.kind as MoveKind) ? (m.kind as MoveKind) : 'move';
	return {
		name: str(m.name),
		kind,
		boost: str(m.boost),
		cooldown: str(m.cooldown),
		cost: str(m.cost),
		gauge: str(m.gauge),
		effect: str(m.effect),
		uses: Math.max(0, Math.floor(Number(m.uses) || 0)),
		perk: str(m.perk),
		perkNote: str(m.perkNote),
	};
}

/** A listed style as the Index has it, keeping the player's own Mastery from `old`. */
export function fromCatalog(c: CatalogStyle, old?: Partial<FightingStyle>): FightingStyle {
	const mine = new Map((old?.moves ?? []).map((m) => [key(m.name), m]));
	const weapon = (c.weapon || (old?.weapon ?? '')) as WeaponType;
	return {
		name: c.name,
		rollProof: str(old?.rollProof),
		styleId: c.id,
		class: c.class,
		weapon: WEAPON_TYPES.includes(weapon as never) ? weapon : '',
		requirements: c.requirements,
		about: c.summary,
		moves: c.moves.map((m) => {
			const own = mine.get(key(m.name));
			return { ...normalizeMove(m), uses: own ? normalizeMove(own).uses : 0, perk: str(own?.perk), perkNote: str(own?.perkNote) };
		}),
		ultimate: c.ultimate ? { name: c.ultimate.name, gain: c.ultimate.gain, lasts: c.ultimate.lasts, note: c.ultimate.note, passives: c.ultimate.passives.map((p) => ({ ...p })) } : null,
	};
}

/** A new custom style: a Moveset starts with its 4 moves to fill in. */
export function newCustomStyle(cls: 'moveset' | 'flow', name = ''): FightingStyle {
	return {
		name,
		rollProof: '',
		styleId: '',
		class: cls,
		weapon: '',
		requirements: '',
		about: '',
		moves: cls === 'moveset' ? Array.from({ length: MOVESET_MOVES }, () => emptyMove('move')) : [emptyMove('passive')],
		ultimate: null,
	};
}

export const newUltimate = (): StyleUltimate => ({ name: '', gain: '', lasts: '', note: '', passives: [] });

/** A style by name: the listed style when the name is one, otherwise a custom style with no class yet. */
export function styleNamed(name: string): FightingStyle {
	const c = listedStyle(name);
	return c ? fromCatalog(c) : { ...newCustomStyle('moveset', name), class: '', moves: [] };
}

/**
 * Fills in an older or partial style. A style saved before the rework (just a name) becomes the listed
 * style it names; listed styles are re-synced from the Index so they always match it.
 */
export function normalizeStyle(raw: unknown): FightingStyle {
	const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<FightingStyle>;
	const legacy = s.styleId === undefined;
	const c = s.styleId ? styleById.get(s.styleId) : legacy ? listedStyle(str(s.name)) : undefined;
	const link = linkOf(s.familyLink);
	if (c) return withLink(fromCatalog(c, { ...s, moves: Array.isArray(s.moves) ? s.moves : [] }), link);
	const u = s.ultimate && typeof s.ultimate === 'object' ? (s.ultimate as Partial<StyleUltimate>) : null;
	const weapon = str(s.weapon) as WeaponType;
	return withLink({
		name: str(s.name),
		rollProof: str(s.rollProof),
		styleId: '',
		class: s.class === 'moveset' || s.class === 'flow' ? s.class : '',
		weapon: WEAPON_TYPES.includes(weapon as never) ? weapon : '',
		requirements: str(s.requirements),
		about: str(s.about),
		moves: Array.isArray(s.moves) ? s.moves.map(normalizeMove) : [],
		ultimate: u
			? {
					name: str(u.name),
					gain: str(u.gain),
					lasts: str(u.lasts),
					note: str(u.note),
					passives: Array.isArray(u.passives) ? u.passives.map((p) => ({ name: str(p?.name), effect: str(p?.effect) })) : [],
				}
			: null,
	}, link);
}

const linkOf = (raw: unknown): StyleFamilyLink | undefined => {
	const l = raw && typeof raw === 'object' ? (raw as Partial<StyleFamilyLink>) : null;
	return l?.perkId ? { perkId: str(l.perkId), familyId: str(l.familyId), title: str(l.title) } : undefined;
};
const withLink = (s: FightingStyle, link: StyleFamilyLink | undefined): FightingStyle => (link ? { ...s, familyLink: link } : s);

/** What a family perk says about its style: the full design, or (older perks) a class, passive and activation. */
export interface FamilyStyleRules {
	styleClass?: string;
	passive?: string;
	activation?: string;
	design?: unknown;
}

/** The style a family's perk designs, before any member's own Mastery. */
export function familyDesign(title: string, rules: FamilyStyleRules | undefined): FightingStyle {
	if (rules?.design && typeof rules.design === 'object') {
		const d = normalizeStyle({ ...(rules.design as object), rollProof: '' });
		const plain = { ...d, rollProof: '', moves: d.moves.map((m) => ({ ...m, uses: 0, perk: '', perkNote: '' })) };
		delete plain.familyLink;
		return isListed(plain) ? plain : { ...plain, name: title.trim() || plain.name };
	}
	// Older perks: just a class, a passive and how it's switched on.
	const listed = listedStyle(title);
	if (listed) return fromCatalog(listed);
	const cls = (rules?.styleClass ?? '').trim().toLowerCase();
	return {
		...newCustomStyle(cls === 'flow' ? 'flow' : 'moveset', title.trim()),
		class: cls === 'flow' ? 'flow' : cls === 'moveset' ? 'moveset' : '',
		about: str(rules?.activation).trim() ? `How it’s switched on: ${str(rules?.activation).trim()}` : '',
		moves: str(rules?.passive).trim() ? [{ ...emptyMove('passive'), name: 'Passive', effect: str(rules?.passive).trim() }] : [],
	};
}

/** A member's copy of a family's style: the family's design, with the member's roll proof and Mastery kept. */
export function styleFromFamily(perk: { id: string; family_id: string; title: string; details?: { style?: FamilyStyleRules } | null }, old?: FightingStyle): FightingStyle {
	const design = familyDesign(perk.title, perk.details?.style);
	const mine = new Map((old?.moves ?? []).map((m) => [key(m.name), m]));
	return {
		...design,
		rollProof: old?.rollProof ?? '',
		// A family style with no fixed weapon lets the member keep theirs.
		weapon: design.weapon || old?.weapon || '',
		moves: design.moves.map((m) => {
			const own = mine.get(key(m.name));
			return own ? { ...m, uses: own.uses, perk: own.perk, perkNote: own.perkNote } : m;
		}),
		familyLink: { perkId: perk.id, familyId: perk.family_id, title: perk.title },
	};
}

/** Problems with a family's own style design, for the family editor and staff review. */
export function familyDesignProblems(title: string, rules: FamilyStyleRules | undefined): string[] {
	if (!rules?.design) return [];
	const d = familyDesign(title, rules);
	if (isListed(d)) return [];
	const out: string[] = [];
	checkStyle({ ...d, name: d.name || 'The style' }, (level, message) => level === 'error' && out.push(message), { isNew: true });
	if (!d.class) out.push(`${d.name || 'The style'}: pick Moveset or Flow.`);
	return out;
}

/** Whether a member's copy still matches the family's design (ignoring the member's Mastery and roll proof). */
export const sameDesign = (a: FightingStyle, b: FightingStyle) => styleText(a) === styleText(b) && a.styleId === b.styleId;

export const isListed = (s: FightingStyle) => Boolean(s.styleId && styleById.has(s.styleId));
export const kindLabel = (s: Pick<FightingStyle, 'class'>, m: Pick<StyleMove, 'kind'>) =>
	m.kind === 'ultimate' ? 'Ultimate' : m.kind === 'passive' ? (s.class === 'flow' ? 'Mechanic' : 'Passive') : s.class === 'flow' ? 'Special move' : 'Move';
export const classLabel = (c: StyleClass) => (c === 'moveset' ? 'Moveset' : c === 'flow' ? 'Flow' : 'Unsorted');

type Add = (level: 'error' | 'warning' | 'permission', message: string) => void;

/**
 * The rule checks for one style. `before` is the approved version (in an evolution), so new uses and
 * changes can be flagged for staff; `isNew` is a sheet that hasn't been approved yet.
 */
export function checkStyle(style: FightingStyle, add: Add, opts: { before?: FightingStyle | null; isNew: boolean; progressed?: boolean }) {
	const where = style.name.trim() || 'A Fighting Style';
	if (!style.name.trim()) add('error', 'A Fighting Style is missing its name.');
	const listed = isListed(style);
	if (!listed && !style.familyLink) {
		if (!style.class) add('warning', `${where}: pick Moveset or Flow and write out its moves, so it has real skills.`);
		const moves = style.moves.filter((m) => m.kind === 'move');
		const passives = style.moves.filter((m) => m.kind === 'passive');
		if (style.class === 'moveset') {
			if (moves.length !== MOVESET_MOVES) add('error', `${where}: a custom Moveset style has exactly ${MOVESET_MOVES} moves (it has ${moves.length}).`);
			for (const [i, m] of moves.entries()) {
				const which = m.name.trim() || `Move ${i + 1}`;
				if (!m.name.trim()) add('error', `${where}: move ${i + 1} needs a name.`);
				if (!m.cooldown.trim()) add('error', `${where}: ${which} needs a cooldown.`);
				if (!m.effect.trim()) add('error', `${where}: say what ${which} does.`);
			}
			for (const p of passives)
				if (!p.name.trim() || !p.effect.trim()) add('error', `${where}: every passive needs a name and what it does.`);
				else add('permission', `${where}: passive “${p.name.trim()}”: “${p.effect.trim()}”`);
			const ult = style.moves.filter((m) => m.kind === 'ultimate');
			if (style.ultimate) {
				const u = style.ultimate;
				const uName = u.name.trim() || 'its Ultimate';
				if (!u.name.trim()) add('error', `${where}: name the Ultimate.`);
				if (!u.gain.trim()) add('error', `${where}: say how ${uName} is gained.`);
				if (ult.length !== MOVESET_MOVES) add('error', `${where}: ${uName} has exactly ${MOVESET_MOVES} Ultimate moves (it has ${ult.length}).`);
				for (const [i, m] of ult.entries()) {
					const which = m.name.trim() || `Ultimate move ${i + 1}`;
					if (!m.name.trim()) add('error', `${where}: Ultimate move ${i + 1} needs a name.`);
					if (!m.cooldown.trim()) add('error', `${where}: ${which} needs a cooldown.`);
					if (!m.effect.trim()) add('error', `${where}: say what ${which} does.`);
				}
				for (const p of u.passives)
					if (!p.name.trim() || !p.effect.trim()) add('error', `${where}: every Ultimate passive needs a name and what it does.`);
					else add('permission', `${where}: Ultimate passive “${p.name.trim()}”: “${p.effect.trim()}”`);
			} else if (ult.length) add('error', `${where}: add the Ultimate (its name and how it’s gained) for its Ultimate moves.`);
		}
		if (style.class === 'flow') {
			if (!style.requirements.trim()) add('error', `${where}: a custom Flow style needs special requirements.`);
			if (!style.about.trim()) add('error', `${where}: explain how the Flow style works.`);
			if (style.moves.some((m) => m.kind === 'ultimate') || style.ultimate) add('error', `${where}: Flow styles have no Ultimate.`);
			if (moves.length > 1) add('error', `${where}: a Flow style can have one special move at most (it has ${moves.length}).`);
			for (const m of moves)
				if (!m.name.trim() || !m.effect.trim()) add('error', `${where}: the special move needs a name and what it does.`);
				else add('permission', `${where}: special move “${m.name.trim()}”: “${m.effect.trim()}”`);
			for (const p of passives) if (!p.name.trim() || !p.effect.trim()) add('error', `${where}: every mechanic needs a name and how it works.`);
		}
		const names = new Set<string>();
		for (const m of style.moves) {
			const n = key(m.name);
			if (n && names.has(n)) add('error', `${where}: two moves are called “${m.name.trim()}”.`);
			if (n) names.add(n);
		}
		// A change to an approved custom style is reviewed like a new one.
		if (opts.before && !isListed(opts.before) && styleText(opts.before) !== styleText(style)) add('permission', `${where}: the style’s moves changed; staff review the new moveset.`);
	}

	// Mastery.
	const was = new Map((opts.before?.moves ?? []).map((m) => [key(m.name), m]));
	for (const m of style.moves) {
		if (!hasMastery(m)) continue;
		const name = m.name.trim() || 'a move';
		const prev = was.get(key(m.name));
		if (opts.isNew && !opts.progressed && m.uses > 0) add('error', `${where}: ${name} has uses already; uses are counted in RP after approval.`);
		else if (!opts.isNew && m.uses > (prev?.uses ?? 0)) add('permission', `${where}: ${name} +${m.uses - (prev?.uses ?? 0)} uses (${mastery(m.uses).label}); staff check the sessions (3 per session at most).`);
		if (m.perk) {
			const perk = MOVE_PERKS.find((p) => p.id === m.perk);
			if (!perk) add('error', `${where}: ${name} has an unknown Mastery Perk “${m.perk}”.`);
			else if (mastery(m.uses).rank !== 'Mastered') add('error', `${where}: ${name} needs ${MASTERED} uses (Mastered) before it takes a Mastery Perk.`);
			else if (perk.costOnly && !m.cost.trim()) add('error', `${where}: ${name} has no cost for Efficient to lower.`);
			else if (perk.cooldownOnly && !hasTurnCooldown(m)) add('error', `${where}: ${name} has no cooldown in turns for Swift to lower.`);
			else if (perk.permission && m.perk !== prev?.perk) {
				if (!m.perkNote.trim()) add('error', `${where}: say what ${name}’s Signature perk does.`);
				else add('permission', `${where}: ${name} Signature perk: “${m.perkNote.trim()}”`);
			}
		}
	}
}

/** The parts of a style a player writes, to see whether an approved custom style changed. */
const styleText = (s: FightingStyle) =>
	JSON.stringify([s.name, s.class, s.weapon, s.requirements, s.about, s.ultimate, s.moves.map((m) => [m.name, m.kind, m.boost, m.cooldown, m.cost, m.gauge, m.effect])]);
