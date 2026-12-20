import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkStyle, emptyMove, familyDesignProblems, mastery, newCustomStyle, newUltimate, normalizeStyle, perksFor, sameDesign, styleFromFamily, STYLE_CATALOG, styleNamed, WEAPONS, type FightingStyle } from './fightingStyles.ts';
import { checkSheet } from './rules.ts';
import { normalizeSheet } from './sheet.ts';
import { sheetChanges } from './diff.ts';

const issues = (s: FightingStyle, opts: Parameters<typeof checkStyle>[2] = { isNew: true }) => {
	const out: [string, string][] = [];
	checkStyle(s, (level, message) => out.push([level, message]), opts);
	return out;
};
const levels = (s: FightingStyle, level: string, opts?: Parameters<typeof checkStyle>[2]) => issues(s, opts).filter(([l]) => l === level).map(([, m]) => m);

test('the catalog has the Index’s five Moveset and five Flow styles', () => {
	assert.deepEqual(STYLE_CATALOG.filter((s) => s.class === 'moveset').map((s) => s.name), ['Brawler', "Speed O' Sound", 'Hamon Style: Bubble', 'Drunken Fist', 'Gunslinger']);
	assert.deepEqual(STYLE_CATALOG.filter((s) => s.class === 'flow').map((s) => s.name), ['Tai Chi', 'Judo', 'Shaolin Kung Fu', 'Capoeira', 'Muay Thai']);
	for (const s of STYLE_CATALOG.filter((x) => x.ultimate)) {
		assert.equal(s.moves.filter((m) => m.kind === 'move').length, 4, s.name);
		assert.equal(s.moves.filter((m) => m.kind === 'ultimate').length, 4, s.name);
		assert.ok(s.moves.filter((m) => m.kind === 'move').every((m) => m.cooldown && m.gauge), s.name);
	}
	assert.deepEqual(Object.keys(WEAPONS), ['blunt', 'sharp', 'ranged']);
});

test('a style saved as just a name becomes the listed style, with its moves', () => {
	const s = normalizeStyle({ name: 'brawler', rollProof: 'https://x' });
	assert.equal(s.styleId, 'brawler');
	assert.equal(s.name, 'Brawler');
	assert.equal(s.rollProof, 'https://x');
	assert.equal(s.ultimate?.name, 'Tank');
	assert.deepEqual(s.moves.slice(0, 2).map((m) => [m.kind, m.name, m.cooldown]), [['passive', 'Adrenaline Rush', ''], ['move', 'Fists of Fury', '6 turns']]);
	assert.equal(normalizeStyle({ name: 'Hamon Bubble', rollProof: '' }).styleId, 'hamon-bubble');
	assert.equal(normalizeStyle({ name: 'Speed O Sound', rollProof: '' }).weapon, 'sharp');
	// A name nobody lists stays custom, with no class until the player picks one.
	const c = normalizeStyle({ name: 'River Fist', rollProof: '' });
	assert.deepEqual([c.styleId, c.class, c.moves], ['', '', []]);
	assert.deepEqual(styleNamed('Judo').moves.map((m) => m.name), ['Stance']);
});

test('listed styles stay as the Index has them, keeping only the player’s Mastery', () => {
	const s = normalizeStyle({ name: 'Gunslinger', rollProof: '' });
	const edited = { ...s, about: 'mine', moves: s.moves.map((m) => (m.name === 'Trick Shot' ? { ...m, effect: 'one-shot', boost: '+99 Power', uses: 16, perk: 'Honed' } : m)) };
	const back = normalizeStyle(JSON.parse(JSON.stringify(edited)));
	const t = back.moves.find((m) => m.name === 'Trick Shot')!;
	assert.deepEqual([t.boost, t.uses, t.perk], ['+10 Power', 16, 'Honed']);
	assert.notEqual(t.effect, 'one-shot');
	assert.equal(back.about, normalizeStyle({ name: 'Gunslinger' }).about);
	// The weapon is fixed by the style.
	assert.equal(normalizeStyle({ ...s, weapon: 'blunt' }).weapon, 'ranged');
	// A style with no fixed weapon can take one.
	assert.equal(normalizeStyle({ ...normalizeStyle({ name: 'Brawler' }), weapon: 'blunt' }).weapon, 'blunt');
});

test('Mastery: Practiced at 5 uses, Mastered at 15', () => {
	assert.equal(mastery(0).label, 'Untrained (0/5)');
	assert.equal(mastery(5).label, 'Practiced (5/15)');
	assert.equal(mastery(14).rank, 'Practiced');
	assert.equal(mastery(15).label, 'Mastered');
});

test('custom Moveset styles need 4 moves with cooldowns, and a full Ultimate if they have one', () => {
	const s = newCustomStyle('moveset', 'Storm Fist');
	assert.ok(levels(s, 'error').some((m) => m.includes('needs a cooldown')));
	s.moves = s.moves.map((m, i) => ({ ...m, name: `Move ${i}`, cooldown: '5 turns', effect: 'hits' }));
	assert.deepEqual(levels(s, 'error'), []);
	s.moves.push({ ...emptyMove('move'), name: 'Fifth', cooldown: '1 turn', effect: 'x' });
	assert.ok(levels(s, 'error').some((m) => m.includes('exactly 4 moves (it has 5)')));
	s.moves.pop();
	s.moves.push({ ...emptyMove('passive'), name: 'Storm Skin', effect: 'immune to rain' });
	assert.deepEqual(levels(s, 'permission'), ['Storm Fist: passive “Storm Skin”: “immune to rain”']);
	s.ultimate = { ...newUltimate(), name: 'Eye of the Storm' };
	const errs = levels(s, 'error');
	assert.ok(errs.some((m) => m.includes('how Eye of the Storm is gained')));
	assert.ok(errs.some((m) => m.includes('exactly 4 Ultimate moves (it has 0)')));
	s.ultimate.gain = '20 UGP per hit';
	for (let i = 0; i < 4; i++) s.moves.push({ ...emptyMove('ultimate'), name: `Ult ${i}`, cooldown: 'Single use', effect: 'big' });
	assert.deepEqual(levels(s, 'error'), []);
});

test('custom Flow styles need requirements and an explanation; one special move with permission', () => {
	const s = newCustomStyle('flow', 'Still Water');
	s.moves[0] = { ...s.moves[0], name: 'Calm', effect: 'reads the flow' };
	assert.deepEqual(levels(s, 'error'), ['Still Water: a custom Flow style needs special requirements.', 'Still Water: explain how the Flow style works.']);
	s.requirements = 'Meditate daily';
	s.about = 'Redirect force.';
	s.moves.push({ ...emptyMove('move'), name: 'Ripple', effect: 'counter' });
	assert.deepEqual(levels(s, 'error'), []);
	assert.deepEqual(levels(s, 'permission'), ['Still Water: special move “Ripple”: “counter”']);
	s.moves.push({ ...emptyMove('move'), name: 'Wave', effect: 'push' });
	assert.ok(levels(s, 'error').some((m) => m.includes('one special move at most')));
});

test('old name-only custom styles get a warning, not an error', () => {
	assert.deepEqual(issues(normalizeStyle({ name: 'River Fist', rollProof: '' })), [['warning', 'River Fist: pick Moveset or Flow and write out its moves, so it has real skills.']]);
});

test('uses are earned after approval and checked by staff; perks need Mastered', () => {
	const s = normalizeStyle({ name: 'Brawler' });
	const fury = (x: FightingStyle) => x.moves.find((m) => m.name === 'Fists of Fury')!;
	fury(s).uses = 3;
	assert.ok(levels(s, 'error')[0].includes('uses are counted in RP after approval'));
	const before = normalizeStyle({ name: 'Brawler' });
	fury(before).uses = 3;
	fury(s).uses = 6;
	assert.deepEqual(levels(s, 'permission', { isNew: false, before }), ['Brawler: Fists of Fury +3 uses (Practiced (6/15)); staff check the sessions (3 per session at most).']);
	fury(s).perk = 'Honed';
	assert.ok(levels(s, 'error', { isNew: false, before }).some((m) => m.includes('needs 15 uses')));
	fury(s).uses = 15;
	assert.deepEqual(levels(s, 'error', { isNew: false, before }), []);
	fury(s).perk = 'Swift';
	assert.deepEqual(levels(s, 'error', { isNew: false, before }), []);
	const slam = s.moves.find((m) => m.name === 'Tank Slam')!;
	assert.ok(!perksFor(slam).some((p) => p.id === 'Swift'));
	slam.uses = 15;
	slam.perk = 'Swift';
	assert.ok(levels(s, 'error', { isNew: false, before }).some((m) => m.includes('Tank Slam has no cooldown in turns for Swift')));
	slam.perk = '';
	fury(s).perk = 'Efficient';
	assert.ok(levels(s, 'error', { isNew: false, before }).some((m) => m.includes('no cost for Efficient')));
	fury(s).perk = 'Signature';
	fury(s).perkNote = 'Every 3rd punch stuns';
	assert.ok(levels(s, 'permission', { isNew: false, before }).includes('Brawler: Fists of Fury Signature perk: “Every 3rd punch stuns”'));
	// No Mastery on passives, and listed moves aren't flagged as changed.
	assert.ok(!issues(s, { isNew: false, before }).some(([, m]) => m.includes('Adrenaline Rush') || m.includes('moveset')));
});

test('a changed approved custom style is reviewed again', () => {
	const before = { ...newCustomStyle('flow', 'Still Water'), requirements: 'r', about: 'a' };
	before.moves[0] = { ...before.moves[0], name: 'Calm', effect: 'e' };
	const now = structuredClone(before);
	assert.deepEqual(issues(now, { isNew: false, before }), []);
	now.about = 'b';
	assert.deepEqual(levels(now, 'permission', { isNew: false, before }), ['Still Water: the style’s moves changed; staff review the new moveset.']);
});

test('the sheet check runs the style rules and catches a style listed twice', () => {
	const sheet = normalizeSheet({ combat: { info: '', styles: [{ name: 'Judo', rollProof: '' }, { name: 'judo', rollProof: '' }] } });
	const out = checkSheet(sheet, { kind: 'oc', name: 'K' }).filter((i) => i.section === 'Combat');
	assert.deepEqual(out.map((i) => i.message), ['“Judo” is listed twice.']);
});

test('evolution changes name the style and the move', () => {
	const before = normalizeSheet({ combat: { info: '', styles: [{ name: 'Brawler', rollProof: '' }] } });
	const after = normalizeSheet(structuredClone(before));
	after.combat.styles[0].moves[1].uses = 4;
	assert.deepEqual(sheetChanges(before, after), [{ where: 'Combat › Brawler › Fists of Fury › Uses', before: '0', after: '4' }]);
});

const famPerk = (style: object, extra: object = {}) => ({ id: 'p1', family_id: 'fam', title: 'River Fist', details: { style: { styleClass: '', passive: '', activation: '', ...style } }, ...extra });

test('a family’s own style is copied to members locked, keeping their Mastery', () => {
	const design = { ...newCustomStyle('moveset', 'ignored'), about: 'Flowing strikes.' };
	design.moves = design.moves.map((m, i) => ({ ...m, name: `Wave ${i}`, cooldown: '4 turns', effect: 'hits' }));
	const perk = famPerk({ design });
	const mine = styleFromFamily(perk);
	assert.deepEqual([mine.name, mine.class, mine.moves.length, mine.familyLink], ['River Fist', 'moveset', 4, { perkId: 'p1', familyId: 'fam', title: 'River Fist' }]);
	mine.moves[0].uses = 9;
	mine.rollProof = 'https://taught';
	// The family edits a move: the member's copy updates, keeping the uses.
	design.moves[0].effect = 'hits harder';
	const next = styleFromFamily(famPerk({ design }), normalizeStyle(JSON.parse(JSON.stringify(mine))));
	assert.deepEqual([next.moves[0].effect, next.moves[0].uses, next.rollProof], ['hits harder', 9, 'https://taught']);
	assert.ok(!sameDesign(mine, next));
	// Members aren't held to the custom style rules (staff approved the family's design), but Mastery still counts.
	const out = issues({ ...next, moves: next.moves.slice(0, 2) }, { isNew: false });
	assert.deepEqual(out.map(([l]) => l), ['permission']);
});

test('a family can teach a listed style, and older style perks still work', () => {
	assert.equal(styleFromFamily(famPerk({ design: normalizeStyle({ name: 'Judo' }) })).styleId, 'judo');
	const old = styleFromFamily(famPerk({ styleClass: 'Flow', passive: 'Calm mind', activation: 'Dodge 3 times' }));
	assert.deepEqual([old.class, old.about, old.moves.map((m) => [m.kind, m.effect])], ['flow', 'How it’s switched on: Dodge 3 times', [['passive', 'Calm mind']]]);
});

test('family style designs are checked like custom styles', () => {
	const design = newCustomStyle('moveset', '');
	assert.ok(familyDesignProblems('River Fist', { design }).some((m) => m.includes('needs a cooldown')));
	assert.deepEqual(familyDesignProblems('Judo', { design: normalizeStyle({ name: 'Judo' }) }), []);
	assert.deepEqual(familyDesignProblems('Old', { styleClass: 'Flow', passive: '', activation: '' }), []);
});

test('the sheet check flags family styles from a family the character left', () => {
	const sheet = normalizeSheet({ combat: { info: '', styles: [styleFromFamily(famPerk({ styleClass: 'Flow' }))] } });
	const out = checkSheet(sheet, { kind: 'oc', name: 'K' }).map((i) => i.message);
	assert.ok(out.includes('River Fist is a family’s fighting style, but this character isn’t in that family. Remove it.'));
});
