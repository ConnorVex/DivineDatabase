// Run with: node --test src/lib/portal/*.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishedRequests, openRequest, rolledTraits, waited, type TraitRollRequest } from './traitRollCards.ts';

const req = (status: TraitRollRequest['status'], created_at: string): TraitRollRequest => ({
	id: created_at,
	character_id: 'c',
	note: '',
	status,
	results: [],
	staff_note: '',
	created_at,
	decided_at: null,
});

test('Trait rolls: the open request, and finished ones newest first without cancelled', () => {
	const all = [req('rolled', '2026-12-01'), req('cancelled', '2026-12-02'), req('claimed', '2026-12-03'), req('declined', '2026-12-04')];
	assert.equal(openRequest(all)?.created_at, '2026-12-03');
	assert.equal(openRequest([req('rolled', 'x')]), undefined);
	assert.deepEqual(finishedRequests(all).map((r) => r.status), ['declined', 'rolled']);
});

test('Trait rolls: what can be done with each rolled trait', () => {
	const known = new Map([
		['Iron Will', 1],
		['Body Of Adaptation', 4],
		['Quick Learner', 2],
	]);
	const out = rolledTraits([{ name: ' iron  will' }, { name: 'Body of Adaptation' }, { name: 'Quick Learner' }, { name: 'Secret Staff Trait' }], ['Iron Will'], known, 2);
	assert.deepEqual(
		out.map((t) => [t.listed, t.state, t.slots]),
		[
			['Iron Will', 'picked', 1],
			['Body Of Adaptation', 'no_room', 4],
			['Quick Learner', 'addable', 2],
			['', 'unknown', 1],
		],
	);
});

test('Trait rolls: how long a request has waited', () => {
	const now = Date.parse('2026-12-21T12:00:00Z');
	assert.equal(waited('2026-12-21T11:30:00Z', now), 'just now');
	assert.equal(waited('2026-12-21T07:00:00Z', now), '5h ago');
	assert.equal(waited('2026-12-18T12:00:00Z', now), '3 days ago');
});
