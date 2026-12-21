// Trait roll requests: players ask from the sheet, staff roll them in the Weighted Roller app (which
// calls the admin functions itself), and the result comes back here. The database does all the
// checks (see 20261227100000_trait_roll_requests.sql). Types and pure logic: traitRollCards.ts.
import { supabase } from '../supabase.ts';
import type { TraitRollQueueItem, TraitRollRequest } from './traitRollCards.ts';

export * from './traitRollCards.ts';

const db = () => {
	if (!supabase) throw new Error('The portal is not connected to its database yet.');
	return supabase;
};

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
	const { data, error } = await db().rpc(fn, args);
	if (error) throw new Error(error.message);
	return data as T;
}

/** A character's trait roll requests, newest first (the owner's own, or any for an admin). */
export async function loadTraitRolls(characterId: string): Promise<TraitRollRequest[]> {
	const { data, error } = await db()
		.from('trait_roll_requests')
		.select('id, character_id, note, status, results, staff_note, created_at, decided_at')
		.eq('character_id', characterId)
		.order('created_at', { ascending: false });
	if (error) throw new Error(error.message);
	return (data ?? []) as TraitRollRequest[];
}

export const requestTraitRoll = (characterId: string, note: string) => call<TraitRollRequest>('request_trait_roll', { p_character: characterId, p_note: note });
export const cancelTraitRoll = (requestId: string) => call<void>('cancel_trait_roll_request', { p_request: requestId });

// Admin panel. Rolling and sending results is done in the Weighted Roller app.
export const loadTraitRollQueue = () => call<TraitRollQueueItem[]>('admin_trait_roll_queue');
export const declineTraitRoll = (requestId: string, reason: string) => call<TraitRollRequest>('admin_decline_trait_roll', { p_request: requestId, p_reason: reason });
export const releaseTraitRoll = (requestId: string) => call<void>('admin_release_trait_roll', { p_request: requestId });
