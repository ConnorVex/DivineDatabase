// Reversing denials (Tatsuya and Minako): everything denied or declined, and reopening one. The
// database does the work (see the reverse_denials migration): the item goes back to waiting for a
// decision and the player is told in their inbox and on Discord. Types and filtering: denialCards.ts.
import { supabase } from '../supabase.ts';
import type { Denial, DenialKind } from './denialCards.ts';

export * from './denialCards.ts';

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
	if (!supabase) throw new Error('The portal is not connected to its database yet.');
	const { data, error } = await supabase.rpc(fn, args);
	if (error) throw new Error(error.message);
	return data as T;
}

export const canReverseDenials = () => (supabase ? call<boolean>('can_reverse_denials').catch(() => false) : Promise.resolve(false));
export const loadDenials = () => call<Denial[]>('denials_list');
/** Reopens one denial; returns what happened, in a sentence. */
export const reverseDenial = (kind: DenialKind, id: string, note: string) => call<string>('reverse_denial', { p_kind: kind, p_id: id, p_note: note });
