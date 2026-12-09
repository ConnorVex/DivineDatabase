// Run with: node --test src/lib/portal/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterDenials, denialLabel, type Denial } from './denialCards.ts';

test('Denials: filter by kind and by name, player or reason', () => {
	const d = (kind: Denial['kind'], title: string, extra: Partial<Denial> = {}): Denial => ({ kind, id: title, title, subtitle: '', player: 'Kai', reason: '', decided_at: null, note: '', ...extra });
	const all = [d('character', 'Denied Dan', { reason: 'Too strong' }), d('family', 'House No', { player: 'Mira' }), d('mafo', 'Holder', { subtitle: 'Steal from Dan' })];
	assert.deepEqual(filterDenials(all, '', '').map((x) => x.title), ['Denied Dan', 'House No', 'Holder']);
	assert.deepEqual(filterDenials(all, 'family', '').map((x) => x.title), ['House No']);
	assert.deepEqual(filterDenials(all, '', 'dan').map((x) => x.title), ['Denied Dan', 'Holder']);
	assert.deepEqual(filterDenials(all, '', 'MIRA').map((x) => x.title), ['House No']);
	assert.deepEqual(filterDenials(all, '', 'strong').map((x) => x.title), ['Denied Dan']);
	assert.equal(denialLabel('sealed_access'), 'Sealed family');
});
