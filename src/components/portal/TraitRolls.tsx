// Trait rolls done by staff: players ask on the sheet's Traits step, staff roll it in the Weighted
// Roller app, and the traits come back here to add. The admin panel lists what's waiting.
import { useEffect, useState } from 'preact/hooks';
import {
	cancelTraitRoll,
	declineTraitRoll,
	finishedRequests,
	loadTraitRolls,
	openRequest,
	releaseTraitRoll,
	requestTraitRoll,
	rolledTraits,
	STATUS_TEXT,
	waited,
	type TraitRollQueueItem,
	type TraitRollRequest,
} from '../../lib/portal/traitRolls.ts';

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
const messageOf = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** On the Traits step: ask for a trait roll, see it waiting, and add the traits that came back. */
export function TraitRollPanel(props: {
	characterId: string | null;
	ensureSaved: () => Promise<string | null>;
	readOnly: boolean;
	picked: string[];
	/** Every trait the site lists, with the slots it takes. */
	known: Map<string, number>;
	slotsLeft: number;
	onAdd: (name: string) => void;
}) {
	const [requests, setRequests] = useState<TraitRollRequest[] | null>(null);
	const [note, setNote] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	// Hidden until the trait roll migration has been run (the table doesn't exist yet).
	const [missing, setMissing] = useState(false);
	const reload = (id = props.characterId) =>
		id
			? loadTraitRolls(id).then(setRequests, (e) => {
					if (/trait_roll_requests/.test(messageOf(e))) setMissing(true);
					else setError(messageOf(e));
				})
			: setRequests([]);
	useEffect(() => {
		reload();
	}, [props.characterId]);

	async function act(fn: () => Promise<unknown>) {
		setBusy(true);
		setError('');
		try {
			await fn();
		} catch (e) {
			setError(messageOf(e));
		} finally {
			setBusy(false);
		}
	}

	if (missing) return null;
	const open = requests && openRequest(requests);
	const done = requests ? finishedRequests(requests) : [];

	return (
		<div class="roll-panel trait-rolls pf-wide" aria-live="polite">
			<div class="roll-head">
				<span class="pf-label">Trait rolls</span>
				<span class="roll-die">rolled by staff</span>
			</div>

			{requests === null ? (
				<p class="pf-help">Loading…</p>
			) : open ? (
				<div class="trait-roll-open">
					<p>
						<strong>{STATUS_TEXT[open.status]}</strong> · asked {day(open.created_at)}
						{open.note && <span class="trait-roll-note"> · “{open.note}”</span>}
					</p>
					<p class="pf-help">Staff roll it in the roller app. The traits show up here, and you’ll get a message in your Inbox.</p>
					{open.status === 'pending' && (
						<button type="button" class="pf-button subtle" disabled={busy} onClick={() => act(async () => (await cancelTraitRoll(open.id), await reload()))}>
							Cancel request
						</button>
					)}
				</div>
			) : (
				<form
					class="trait-roll-ask"
					onSubmit={(e) => {
						e.preventDefault();
						act(async () => {
							const id = props.characterId ?? (await props.ensureSaved());
							if (!id) throw new Error('Save the character first.');
							await requestTraitRoll(id, note.trim());
							setNote('');
							await reload(id);
						});
					}}
				>
					<label class="pf-label" for="trait-roll-note">
						Ask staff for a trait roll
					</label>
					<input
						id="trait-roll-note"
						type="text"
						maxLength={1000}
						placeholder="What it’s for (e.g. a new slot from an event)"
						value={note}
						onInput={(e) => setNote(e.currentTarget.value)}
					/>
					<button type="submit" class="pf-button primary" disabled={busy}>
						Request a trait roll
					</button>
				</form>
			)}

			{done.map((r) => (
				<div key={r.id} class={`trait-roll-result ${r.status}`}>
					<p class="trait-roll-when">
						{r.status === 'rolled' ? 'Rolled' : 'Declined'} {day(r.decided_at ?? r.created_at)}
						{r.note && <span class="trait-roll-note"> · for “{r.note}”</span>}
					</p>
					{r.status === 'rolled' && (
						<ul class="trait-roll-list">
							{rolledTraits(r.results, props.picked, props.known, props.slotsLeft).map((t, i) => (
								<li key={`${t.name}-${i}`}>
									<span class="trait-roll-name">{t.listed || t.name}</span>
									{t.state === 'picked' ? (
										<span class="pf-badge ok">On your sheet</span>
									) : t.state === 'unknown' ? (
										<span class="pf-help">Not in the trait list: staff add it by hand.</span>
									) : (
										<button
											type="button"
											class="pf-button subtle"
											disabled={props.readOnly || t.state === 'no_room'}
											title={t.state === 'no_room' ? `Needs ${t.slots} slot${t.slots === 1 ? '' : 's'}, ${Math.max(0, props.slotsLeft)} left` : undefined}
											onClick={() => props.onAdd(t.listed)}
										>
											{t.state === 'no_room' ? `Needs ${t.slots} slot${t.slots === 1 ? '' : 's'}` : 'Add to traits'}
										</button>
									)}
								</li>
							))}
						</ul>
					)}
					{r.staff_note && <p class="trait-roll-staff">Staff: {r.staff_note}</p>}
				</div>
			))}

			{error && (
				<p class="roll-note bad" role="alert">
					{error}
				</p>
			)}
		</div>
	);
}

/** The admin panel's list of waiting requests. Rolling and sending is done in the roller app. */
export function TraitRollQueue(props: { items: TraitRollQueueItem[]; onDone: () => void }) {
	return (
		<div class="trait-queue">
			<p class="pf-intro">
				Roll these in the Weighted Roller app: sign in with Discord there, pick a request, roll, adjust if needed, and send. The player sees the traits on their sheet
				and in their Inbox. You can decline one here.
			</p>
			{props.items.length === 0 ? <p class="pf-empty">No trait rolls waiting. 🎉</p> : props.items.map((r) => <QueueRow key={r.id} r={r} onDone={props.onDone} />)}
		</div>
	);
}

function QueueRow({ r, onDone }: { r: TraitRollQueueItem; onDone: () => void }) {
	const [reason, setReason] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState('');
	async function act(fn: () => Promise<unknown>) {
		setBusy(true);
		setMsg('');
		try {
			await fn();
			onDone();
		} catch (e) {
			setMsg(messageOf(e));
			setBusy(false);
		}
	}
	return (
		<div class="trait-qrow">
			<div class="trait-qhead">
				<a href={`${base}character/?id=${r.characterId}`}>
					<strong>{r.characterName || 'Unnamed'}</strong>
				</a>
				<span class="pf-help">
					{r.ownerName ?? 'Unknown player'} · {waited(r.createdAt)}
				</span>
				{r.status === 'claimed' && <span class="pf-badge">{r.claimedByMe ? 'You’re rolling it' : `${r.claimedBy ?? 'An admin'} is rolling it`}</span>}
			</div>
			{r.note && <p class="trait-qnote">“{r.note}”</p>}
			<p class="pf-help">Has: {r.traits.length ? r.traits.join(', ') : 'no traits yet'}</p>
			<div class="pw-actions">
				<input type="text" aria-label="Reason for declining" placeholder="Reason, if you decline it" maxLength={1000} value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
				<button type="button" class="pf-button danger" disabled={busy} onClick={() => act(() => declineTraitRoll(r.id, reason.trim()))}>
					Decline
				</button>
				{r.status === 'claimed' && (
					<button type="button" class="pf-button subtle" disabled={busy} onClick={() => act(() => releaseTraitRoll(r.id))}>
						Put back in queue
					</button>
				)}
				{msg && (
					<span class="pf-help" role="status">
						{msg}
					</span>
				)}
			</div>
		</div>
	);
}
