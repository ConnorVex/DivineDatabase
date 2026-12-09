// All For One (Maximum and the original): the storage tab on the Quirk card, Tatsuya's grant box, and the admin queue.
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
	canGrantMafo,
	cancelMafoRequest,
	decayLeft,
	decideMafo,
	grantAllForOne,
	inSingularity,
	LINE_SHORT,
	lineTitle,
	loadMafo,
	loadMafoHolders,
	loadMafoTargets,
	MAFO_KINDS,
	MAFO_TIERS,
	mafoUsage,
	requestSteal,
	requestTransfer,
	revokeMafo,
	setMafoFree,
	staffAdd,
	staffEdit,
	staffRemove,
	staffSetDecays,
	staffTick,
	worth,
	type MafoEdit,
	type MafoHolder,
	type MafoItem,
	type MafoKind,
	type MafoLine,
	type MafoQueueItem,
	type MafoState,
	type MafoTarget,
} from '../../lib/portal/mafo.ts';
import { NumberField, SelectField, TextField } from './fields.tsx';

const messageOf = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** One character's M:AFO storage (null while loading, undefined when it has none). */
export function useMafo(characterId: string | null | undefined, cardKey: string) {
	const [state, setState] = useState<MafoState | null | undefined>(null);
	const [tick, setTick] = useState(0);
	useEffect(() => {
		if (!characterId) return setState(undefined);
		let live = true;
		loadMafo(characterId).then(
			(all) => live && setState(all.find((s) => s.card_key === cardKey)),
			() => live && setState(undefined),
		);
		return () => {
			live = false;
		};
	}, [characterId, cardKey, tick]);
	return { state, reload: () => setTick((t) => t + 1) };
}

/** Whether this holder's steals give MQP (only the Full M:AFO). */
const getsMqp = (s: Pick<MafoState, 'line' | 'weaker'>) => s.line === 'mafo' && !s.weaker;

/** The storage tab (M:AFO or AFO): gauges, what's stored, and (for the holder) steal and give. */
export function MafoPanel(props: { characterId: string | null | undefined; cardKey: string; line: MafoLine }) {
	const { state, reload } = useMafo(props.characterId, props.cardKey);
	const short = LINE_SHORT[props.line];
	if (!props.characterId) return <p class="pf-help pf-wide">{short} storage opens once Tatsuya grants it on an approved character.</p>;
	if (state === null) return <p class="pf-help pf-wide">Loading storage…</p>;
	if (!state) return <p class="pf-help pf-wide">This card isn’t a granted {short}, so it has no storage. Only Tatsuya grants All For One.</p>;
	const afo = state.line === 'afo';
	const usage = mafoUsage(state);
	const singular = inSingularity(state);
	const stored = state.items.filter((i) => i.status === 'stored');
	const given = state.items.filter((i) => i.status === 'transferred');
	const canAct = state.requests !== null;
	const stable = Boolean(state.capacity.stableSince);
	const ticking = stored.filter((i) => i.decays && !i.decayed).length;

	return (
		<div class="mafo pf-wide">
			<div class="mafo-head">
				<span class="mafo-sigil" aria-hidden="true" />
				<div>
					<span class="mafo-kicker">{lineTitle(state.line, state.weaker)}</span>
					<strong>Storage</strong>
				</div>
				{state.capacity.unlimited && <span class="mafo-chip">Infinite Capacity</span>}
				{canAct && state.free_actions && <span class="mafo-chip">No approval needed</span>}
			</div>

			{singular && (
				<p class="mafo-singularity" role="alert">
					<strong>Singularity.</strong> Storage is over capacity: every stat except Intelligence is maxed, and the user dies in 4 turns. Give powers away to get back under.
				</p>
			)}

			<div class="mafo-gauges">
				{usage.map((u) => (
					<div class={`mafo-gauge${u.over ? ' over' : ''}`} key={u.id}>
						<div class="mafo-gauge-top">
							<span>{u.plural}</span>
							<strong>
								{u.used}
								<small> / {state.capacity.unlimited ? '∞' : u.cap}</small>
							</strong>
						</div>
						<div class="mafo-bar" role="progressbar" aria-label={`${u.plural} slots used`} aria-valuemin={0} aria-valuemax={u.cap} aria-valuenow={u.used}>
							<span style={{ width: `${state.capacity.unlimited ? 0 : Math.min(100, (u.used / Math.max(1, u.cap)) * 100)}%` }} />
						</div>
					</div>
				))}
			</div>
			<p class="pf-help">
				{afo
					? `Only regular Quirks: no Plus, Maximum or Infinite variants. 1 slot each. An unstable Quirk self-destructs after ${state.capacity.decayRp} RP in storage; staff count each RP.`
					: state.weaker
					? 'Stolen Abilities decay after 3 RP in storage. Staff count each RP. A Weaker M:AFO has no upgrades.'
					: stable
						? 'Ability Stabilization: stolen Abilities no longer decay. MQP from steals is spent on the Skill Tree tab.'
						: `Stolen Abilities decay after ${state.capacity.decayRp} RP in storage. Staff count each RP. MQP from steals is spent on the Skill Tree tab.`}
			</p>

			<h4 class="pf-subhead">Stored</h4>
			{state.staff && <StaffBar state={state} holder={props.characterId} ticking={stable ? 0 : ticking} onDone={reload} />}
			{stored.length ? (
				<ul class="mafo-items">
					{stored.map((i) => (
						<StoredItem key={i.id} item={i} state={state} holder={props.characterId!} canAct={canAct} onDone={reload} />
					))}
				</ul>
			) : (
				<p class="pf-empty">Nothing stored yet.</p>
			)}

			{canAct && <StealBox holder={props.characterId} state={state} onDone={reload} />}

			{canAct && state.requests!.length > 0 && (
				<>
					<h4 class="pf-subhead">Requests</h4>
					<ul class="mafo-requests">
						{state.requests!.map((r) => (
							<li key={r.id} class={`mafo-req ${r.status}`}>
								<span class="mafo-req-status">{r.status === 'pending' ? 'Waiting' : r.status === 'approved' ? 'Done' : 'Denied'}</span>
								<span class="mafo-req-what">
									{r.action === 'steal' ? (
										<>
											Steal <strong>{r.card_name ?? 'a card'}</strong> from {r.victim_name ?? 'someone'}
										</>
									) : (
										<>
											Give <strong>{r.item_name ?? 'a power'}</strong> to {r.target_name ?? 'someone'}
										</>
									)}
									{r.status === 'denied' && r.reason && <em> · {r.reason}</em>}
								</span>
								{r.status === 'pending' && (
									<button type="button" class="pf-button subtle" onClick={() => cancelMafoRequest(r.id).then(reload)}>
										Withdraw
									</button>
								)}
							</li>
						))}
					</ul>
				</>
			)}

			{given.length > 0 && (
				<details class="mafo-given">
					<summary>Given away ({given.length})</summary>
					<ul>
						{given.map((i) => (
							<li key={i.id}>
								<strong>{i.name}</strong> to {i.transferred_to ?? 'someone'}
								{i.transferred_at && ` · ${day(i.transferred_at)}`}
							</li>
						))}
					</ul>
				</details>
			)}
		</div>
	);
}

function StoredItem(props: { item: MafoItem; state: MafoState; holder: string; canAct: boolean; onDone: () => void }) {
	const { item: i, state } = props;
	const [giving, setGiving] = useState(false);
	const [staffMode, setStaffMode] = useState<'' | 'edit' | 'remove'>('');
	const left = decayLeft(i);
	const locked = i.decayed ? 'Decayed' : i.kind === 'conduit' && !state.capacity.conduitTransfer ? 'Needs Conduit Transference to give' : null;
	return (
		<li class={`mafo-item mafo-${i.kind}${i.decayed ? ' decayed' : ''}`}>
			<div class="mafo-item-main">
				<strong>{i.name}</strong>
				<span class="mafo-item-meta">
					{worth(i, getsMqp(state))} · from {i.source_name || 'unknown'} · {day(i.stolen_at)}
				</span>
				{left && <span class="mafo-decay">{state.line === 'afo' ? 'Unstable' : 'Decays'}: {left}</span>}
				{i.decayed && <span class="mafo-decay gone">{state.line === 'afo' ? 'Self-destructed' : 'Decayed'}</span>}
			</div>
			{props.canAct && !giving && (
				<button type="button" class="pf-button" disabled={Boolean(locked)} title={locked ?? undefined} onClick={() => setGiving(true)}>
					Give…
				</button>
			)}
			{state.staff && !giving && !staffMode && <StaffItemButtons item={i} state={state} holder={props.holder} onMode={setStaffMode} onDone={props.onDone} />}
			{giving && <GiveBox item={i} holder={props.holder} state={state} onClose={() => setGiving(false)} onDone={props.onDone} />}
			{staffMode === 'edit' && (
				<StaffForm
					kind={i.kind}
					state={state}
					start={{ name: i.name, tier: i.tier, source: i.source_name, slots: i.slots, mqp: i.mqp }}
					save={(e) => staffEdit(i.id, e)}
					saveLabel="Save"
					onClose={() => setStaffMode('')}
					onDone={props.onDone}
				/>
			)}
			{staffMode === 'remove' && <StaffRemove item={i} mqp={getsMqp(state)} onClose={() => setStaffMode('')} onDone={props.onDone} />}
		</li>
	);
}

/** Runs a staff action, reports an error, and reloads storage once it worked. */
function useStaffRun(onDone: () => void) {
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState('');
	async function run(fn: () => Promise<unknown>, done = '') {
		setBusy(true);
		setMsg('');
		try {
			await fn();
			setMsg(done);
			onDone();
		} catch (e) {
			setMsg(messageOf(e));
		} finally {
			setBusy(false);
		}
	}
	return { busy, msg, setMsg, run };
}

/** Staff: an RP went by for every decaying power at once, and adding a power by hand. */
function StaffBar(props: { state: MafoState; holder: string; ticking: number; onDone: () => void }) {
	const { busy, msg, run } = useStaffRun(props.onDone);
	const [adding, setAdding] = useState(false);
	return (
		<div class="mafo-staff">
			<span class="mafo-staff-tag">Staff</span>
			<button
				type="button"
				class="pf-button"
				disabled={busy || props.ticking === 0}
				title={props.ticking === 0 ? 'Nothing stored is decaying.' : undefined}
				onClick={() =>
					run(
						() => staffTick(props.holder, props.state.card_key, null, 1),
						`Counted 1 RP on ${props.ticking} ${props.state.line === 'afo' ? (props.ticking === 1 ? 'unstable Quirk' : 'unstable Quirks') : props.ticking === 1 ? 'Ability' : 'Abilities'}.`,
					)
				}
			>
				An RP went by
			</button>
			{!adding && (
				<button type="button" class="pf-button" onClick={() => setAdding(true)}>
					Add to storage…
				</button>
			)}
			{msg && (
				<span class="pf-help" role="status">
					{msg}
				</span>
			)}
			{adding && <StaffAdd state={props.state} holder={props.holder} onClose={() => setAdding(false)} onDone={props.onDone} />}
		</div>
	);
}

/** Staff buttons on one stored power: count or undo an RP, edit, remove. */
function StaffItemButtons(props: { item: MafoItem; state: MafoState; holder: string; onMode: (m: 'edit' | 'remove') => void; onDone: () => void }) {
	const { item: i } = props;
	const { busy, msg, run } = useStaffRun(props.onDone);
	const decays = i.decays && i.status === 'stored';
	// AFO: staff say which Quirks are unstable (M:AFO Abilities always decay).
	const canToggle = props.state.line === 'afo' && i.status === 'stored' && !i.decayed;
	return (
		<div class="mafo-staff-row">
			{decays && i.rp_left != null && (
				<button type="button" class="pf-button" disabled={busy} title="Count 1 RP against this power" onClick={() => run(() => staffTick(props.holder, props.state.card_key, i.id, 1))}>
					−1 RP
				</button>
			)}
			{decays && (i.rp_used > 0 || i.decayed) && (
				<button type="button" class="pf-button subtle" disabled={busy} title="Take back the last RP counted" onClick={() => run(() => staffTick(props.holder, props.state.card_key, i.id, -1))}>
					Undo RP
				</button>
			)}
			{canToggle && (
				<button
					type="button"
					class="pf-button subtle"
					disabled={busy}
					title={i.decays ? 'It settled: it stops counting down.' : 'It’s unstable: it self-destructs after 3 RP.'}
					onClick={() => run(() => staffSetDecays(i.id, !i.decays))}
				>
					{i.decays ? 'Mark stable' : 'Mark unstable'}
				</button>
			)}
			{i.status === 'stored' && (
				<button type="button" class="pf-button subtle" disabled={busy} onClick={() => props.onMode('edit')}>
					Edit
				</button>
			)}
			<button type="button" class="pf-button subtle" disabled={busy} onClick={() => props.onMode('remove')}>
				Remove…
			</button>
			{msg && (
				<span class="pf-help" role="status">
					{msg}
				</span>
			)}
		</div>
	);
}

function StaffAdd(props: { state: MafoState; holder: string; onClose: () => void; onDone: () => void }) {
	const [kind, setKind] = useState<MafoKind>('quirk');
	const afo = props.state.line === 'afo';
	const first = tiersFor(props.state, kind)[0];
	return (
		<fieldset class="sys-group mafo-form mafo-staff-form">
			<legend>Add to storage</legend>
			<p class="pf-help">
				Puts a {afo ? 'Quirk' : 'power'} straight into storage, without a steal.{getsMqp(props.state) ? ' Its MQP is added to the holder’s Meta Quirk Points.' : ''}
				{afo ? ' If it’s unstable, use Mark unstable on it after.' : ''}
			</p>
			{!afo && (
				<div class="pf-grid">
					<SelectField label="Kind" value={kind} options={MAFO_KINDS.map((k) => ({ value: k.id, label: k.label }))} onChange={(v) => setKind(v as MafoKind)} />
				</div>
			)}
			<StaffForm
				key={kind}
				kind={kind}
				state={props.state}
				start={{ name: '', tier: first.tier, source: '', slots: first.slots, mqp: getsMqp(props.state) ? first.mqp : 0 }}
				save={(e) => staffAdd(props.holder, props.state.card_key, kind, e)}
				saveLabel="Add it"
				onClose={props.onClose}
				onDone={props.onDone}
			/>
		</fieldset>
	);
}

/** The tiers a holder can store of a kind: AFO only takes regular Quirks, at 1 slot and no MQP. */
function tiersFor(state: Pick<MafoState, 'line'>, kind: MafoKind) {
	return state.line === 'afo' ? [{ tier: 'Regular', slots: 1, mqp: 0 }] : MAFO_TIERS[kind];
}

/** The fields staff fill in to add or fix a stored power. Picking a tier fills in its slots and MQP. */
function StaffForm(props: { kind: MafoKind; state: MafoState; start: MafoEdit; save: (e: MafoEdit) => Promise<unknown>; saveLabel: string; onClose: () => void; onDone: () => void }) {
	const [e, setE] = useState<MafoEdit>(props.start);
	const [msg, setMsg] = useState('');
	const [saving, setSaving] = useState(false);
	const tiers = tiersFor(props.state, props.kind);
	const mqp = getsMqp(props.state);
	const set = (patch: Partial<MafoEdit>) => setE((x) => ({ ...x, ...patch }));
	async function save() {
		setSaving(true);
		setMsg('');
		try {
			await props.save({ ...e, name: e.name.trim(), source: e.source.trim() });
			props.onDone();
			props.onClose();
		} catch (err) {
			setMsg(messageOf(err));
			setSaving(false);
		}
	}
	const mqpChange = e.mqp - props.start.mqp;
	return (
		<div class="mafo-form">
			<div class="pf-grid">
				<TextField label="Name" value={e.name} onInput={(v) => set({ name: v })} placeholder="What the power is called" />
				<SelectField
					label="Tier"
					value={e.tier}
					options={tiers.map((t) => ({ value: t.tier, label: t.tier }))}
					onChange={(v) => {
						const t = tiers.find((x) => x.tier === v)!;
						set({ tier: v, slots: t.slots, mqp: mqp ? t.mqp : e.mqp });
					}}
				/>
				<TextField label="Taken from" value={e.source} onInput={(v) => set({ source: v })} placeholder="Optional: who it came from" />
				<NumberField label="Slots" value={e.slots} min={0} onInput={(v) => set({ slots: Math.max(0, Math.round(v)) })} />
				{props.state.line === 'mafo' && (
					<NumberField
						label="MQP"
						value={e.mqp}
						min={0}
						onInput={(v) => set({ mqp: Math.max(0, Math.round(v)) })}
						help={!mqp ? 'A Weaker M:AFO doesn’t get MQP.' : mqpChange > 0 ? `Gives the holder ${mqpChange} MQP.` : mqpChange < 0 ? `Takes back up to ${-mqpChange} MQP (never more than they have left).` : undefined}
					/>
				)}
			</div>
			<div class="pw-actions">
				<button type="button" class="pf-button primary" disabled={saving || !e.name.trim()} onClick={save}>
					{props.saveLabel}
				</button>
				<button type="button" class="pf-button subtle" onClick={props.onClose}>
					Cancel
				</button>
				{msg && (
					<span class="pf-help" role="status">
						{msg}
					</span>
				)}
			</div>
		</div>
	);
}

function StaffRemove(props: { item: MafoItem; mqp: boolean; onClose: () => void; onDone: () => void }) {
	const { item: i } = props;
	const canTake = props.mqp && i.status === 'stored' && i.mqp > 0;
	const [take, setTake] = useState(canTake);
	const { busy, msg, run } = useStaffRun(() => {
		props.onDone();
		props.onClose();
	});
	return (
		<div class="mafo-form mafo-staff-form">
			<p class="pf-help">
				Removes <strong>{i.name}</strong> from storage for good. Nobody gets it back, and any waiting give of it is cancelled.
			</p>
			{canTake && (
				<label class="mafo-toggle">
					<input type="checkbox" checked={take} onChange={(e) => setTake(e.currentTarget.checked)} />
					<span>Take back its {i.mqp} MQP (never more than the holder has left)</span>
				</label>
			)}
			<div class="pw-actions">
				<button type="button" class="pf-button danger" disabled={busy} onClick={() => run(() => staffRemove(i.id, canTake && take))}>
					Remove it
				</button>
				<button type="button" class="pf-button subtle" onClick={props.onClose}>
					Keep it
				</button>
				{msg && (
					<span class="pf-help" role="status">
						{msg}
					</span>
				)}
			</div>
		</div>
	);
}

/** Loads who can be stolen from or given to, once, when a form opens. */
function useTargets(on: boolean, line: MafoLine) {
	const [targets, setTargets] = useState<MafoTarget[] | null>(null);
	const [error, setError] = useState('');
	useEffect(() => {
		if (!on || targets) return;
		loadMafoTargets(line).then(setTargets, (e) => setError(messageOf(e)));
	}, [on]);
	return { targets, error };
}

function GiveBox(props: { item: MafoItem; holder: string; state: MafoState; onClose: () => void; onDone: () => void }) {
	const { targets, error } = useTargets(true, props.state.line);
	const [target, setTarget] = useState('');
	const [note, setNote] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState(error);
	const free = Boolean(props.state.free_actions);
	async function send() {
		setBusy(true);
		setMsg('');
		try {
			const r = await requestTransfer(props.holder, props.state.card_key, props.item.id, target, note.trim());
			props.onDone();
			if (r.status === 'approved') props.onClose();
			else setMsg('Sent to the admins.');
		} catch (e) {
			setMsg(messageOf(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<div class="mafo-form">
			<div class="pf-grid">
				<SelectField
					label="Give it to"
					value={target}
					placeholder={targets ? 'Pick a character…' : 'Loading…'}
					options={(targets ?? []).filter((t) => t.id !== props.holder).map((t) => ({ value: t.id, label: t.owner ? `${t.name} (${t.owner})` : t.name }))}
					onChange={setTarget}
					help="It lands on their sheet as an extra card, on top of their usual limit."
				/>
				<TextField label="Note" value={note} placeholder="Optional: the RP where it happened" onInput={setNote} />
			</div>
			<div class="pw-actions">
				<button type="button" class="pf-button primary" disabled={busy || !target} onClick={send}>
					{free ? `Give ${props.item.name}` : 'Ask to give it'}
				</button>
				<button type="button" class="pf-button subtle" onClick={props.onClose}>
					Cancel
				</button>
				{(msg || error) && (
					<span class="pf-help" role="status">
						{msg || error}
					</span>
				)}
			</div>
		</div>
	);
}

function StealBox(props: { holder: string; state: MafoState; onDone: () => void }) {
	const [open, setOpen] = useState(false);
	const { targets, error } = useTargets(open, props.state.line);
	const [victim, setVictim] = useState('');
	const [card, setCard] = useState('');
	const [note, setNote] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState('');
	const free = Boolean(props.state.free_actions);
	const them = targets?.find((t) => t.id === victim);
	const picked = them?.cards.find((c) => c.key === card);
	const fits = useMemo(() => {
		if (!picked?.kind || props.state.capacity.unlimited) return true;
		const u = mafoUsage(props.state).find((x) => x.id === picked.kind);
		if (!u) return false;
		return u.used + (picked.slots ?? 0) <= u.cap;
	}, [picked, props.state]);

	async function send() {
		setBusy(true);
		setMsg('');
		try {
			const r = await requestSteal(props.holder, props.state.card_key, victim, card, note.trim());
			setMsg(r.status === 'approved' ? `Stole ${picked?.name}.` : 'Sent to the admins. It happens when one approves it.');
			setCard('');
			setNote('');
			props.onDone();
		} catch (e) {
			setMsg(messageOf(e));
		} finally {
			setBusy(false);
		}
	}

	if (!open)
		return (
			<button type="button" class="pf-button primary mafo-steal-open" onClick={() => setOpen(true)}>
				Steal a power…
			</button>
		);
	return (
		<fieldset class="sys-group pf-wide mafo-form">
			<legend>Steal a power</legend>
			<p class="pf-help">
				{free
					? `Tatsuya lets this ${LINE_SHORT[props.state.line]} act without approval: the steal happens right away.`
					: 'An admin approves every steal. Once they do, the card leaves the other character’s sheet and lands in storage.'}
				{props.state.line === 'afo' && ' Only regular Quirks can be taken, and an unstable one self-destructs after 3 RP.'}
			</p>
			<div class="pf-grid">
				<SelectField
					label="From"
					value={victim}
					placeholder={targets ? 'Pick a character…' : 'Loading…'}
					options={(targets ?? [])
						.filter((t) => t.id !== props.holder && t.cards.length)
						.map((t) => ({ value: t.id, label: t.owner ? `${t.name} (${t.owner})` : t.name }))}
					onChange={(v) => (setVictim(v), setCard(''))}
				/>
				<SelectField
					label="Which power"
					value={card}
					disabled={!them}
					placeholder="Pick a card…"
					options={(them?.cards ?? []).map((c) => ({ value: c.key, label: c.error ? `${c.system === 'infamous' ? 'Conduit' : 'Card'}: ${c.error}` : `${c.name} · ${worth(c, getsMqp(props.state))}${c.unstable ? ' · unstable' : ''}`, disabled: Boolean(c.error) }))}
					onChange={setCard}
					help={picked && !fits ? 'This goes over capacity: Singularity.' : picked?.unstable ? 'Unstable: it self-destructs after 3 RP in storage. Give it away before then.' : undefined}
				/>
				<TextField label="Note" value={note} placeholder="Optional: the RP where it happened" onInput={setNote} />
			</div>
			<div class="pw-actions">
				<button type="button" class="pf-button primary" disabled={busy || !picked || Boolean(picked.error)} onClick={send}>
					{free ? 'Steal it' : 'Ask to steal it'}
				</button>
				<button type="button" class="pf-button subtle" onClick={() => setOpen(false)}>
					Close
				</button>
				{(msg || error) && (
					<span class="pf-help" role="status">
						{msg || error}
					</span>
				)}
			</div>
		</fieldset>
	);
}

/** Tatsuya only: grant M:AFO or AFO (Full or Weaker), let it act without approval, or take it away. */
export function MafoAdmin({ characterId }: { characterId: string }) {
	const [allowed, setAllowed] = useState(false);
	const [holders, setHolders] = useState<MafoHolder[] | null>(null);
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState('');
	const [confirm, setConfirm] = useState(false);
	const load = () => loadMafoHolders().then(setHolders, (e) => setMsg(messageOf(e)));
	useEffect(() => {
		canGrantMafo().then((ok) => {
			setAllowed(ok);
			if (ok) load();
		});
	}, []);
	if (!allowed || !holders) return null;
	const mine = holders.find((h) => h.character_id === characterId);
	const weakerCount = (line: MafoLine) => holders.filter((h) => h.weaker && (h.line ?? 'mafo') === line).length;

	async function run(fn: () => Promise<void>, done: string) {
		setBusy(true);
		setMsg('');
		try {
			await fn();
			await load();
			setMsg(done);
			setConfirm(false);
		} catch (e) {
			setMsg(messageOf(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div class="ov-pillar mafo-admin">
			<h4 class="pf-subhead">All For One</h4>
			{mine ? (
				<>
					<p class="pf-help">
						Has {mine.weaker ? 'a Weaker' : 'the Full'} {LINE_SHORT[mine.line ?? 'mafo']} since {day(mine.granted_at)}. Only you see this.
					</p>
					<label class="mafo-toggle">
						<input type="checkbox" checked={mine.free_actions} disabled={busy} onChange={(e) => run(() => setMafoFree(characterId, mine.card_key, e.currentTarget.checked), e.currentTarget.checked ? 'Steals and gives now skip approval.' : 'Steals and gives need approval again.')} />
						<span>Steal and give without approval</span>
					</label>
					<div class="ov-pillar-row">
						{confirm ? (
							<>
								<span class="pf-help">Takes the card and its storage away. Powers already given stay where they are.</span>
								<button type="button" class="pf-button danger" disabled={busy} onClick={() => run(() => revokeMafo(characterId, mine.card_key), `${LINE_SHORT[mine.line ?? 'mafo']} taken away.`)}>
									Take it away
								</button>
								<button type="button" class="pf-button subtle" onClick={() => setConfirm(false)}>
									Keep it
								</button>
							</>
						) : (
							<button type="button" class="pf-button subtle" onClick={() => setConfirm(true)}>
								Take {LINE_SHORT[mine.line ?? 'mafo']} away…
							</button>
						)}
					</div>
				</>
			) : (
				<>
					<p class="pf-help">Adds the Quirk card to this character, approved sheet included, on top of their card limit. A character can hold one All For One. Only you see this.</p>
					{(['mafo', 'afo'] as const).map((line) => {
						const w = weakerCount(line);
						const short = LINE_SHORT[line];
						return (
							<div class="ov-pillar-row" key={line}>
								<button type="button" class="pf-button primary" disabled={busy} onClick={() => run(() => grantAllForOne(characterId, line, false), `Granted ${lineTitle(line, false)}.`)}>
									Grant {short}
								</button>
								<button type="button" class="pf-button" disabled={busy || w >= 2} title={w >= 2 ? `There are already 2 Weaker ${short}s.` : undefined} onClick={() => run(() => grantAllForOne(characterId, line, true), `Granted a Weaker ${short}.`)}>
									Grant a Weaker {short} ({w}/2)
								</button>
							</div>
						);
					})}
				</>
			)}
			{msg && (
				<p class="pf-help" role="status">
					{msg}
				</p>
			)}
		</div>
	);
}

/** The admin inbox's All For One queue (M:AFO and AFO): every steal and give waiting for approval. */
export function MafoQueue(props: { items: MafoQueueItem[]; onDone: () => void }) {
	if (!props.items.length) return <p class="pf-empty">No All For One requests waiting. 🎉</p>;
	return (
		<div class="mafo-queue">
			<p class="pf-intro">Approving does it now: a steal takes the card off the other character’s approved sheet into storage, and a give adds the power to the target as an extra card.</p>
			{props.items.map((r) => (
				<QueueRow key={r.id} r={r} onDone={props.onDone} />
			))}
		</div>
	);
}

function QueueRow({ r, onDone }: { r: MafoQueueItem; onDone: () => void }) {
	const [reason, setReason] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState('');
	async function decide(ok: boolean) {
		setBusy(true);
		setMsg('');
		try {
			await decideMafo(r.id, ok, reason.trim());
			onDone();
		} catch (e) {
			setMsg(messageOf(e));
			setBusy(false);
		}
	}
	return (
		<div class="mafo-qrow">
			<div class="mafo-qhead">
				<span class={`mafo-qtag ${r.action}`}>{r.action === 'steal' ? 'Steal' : 'Give'}</span>
				<strong>{r.holder_name}</strong>
				<span class="mafo-chip">{r.weaker ? 'Weaker ' : ''}{LINE_SHORT[r.line ?? 'mafo']}</span>
				<span class="pf-help">{day(r.requested_at)}</span>
			</div>
			<p class="mafo-qwhat">
				{r.action === 'steal' ? (
					<>
						Steal <strong>{r.card?.name ?? 'a card that’s gone'}</strong> {r.card?.kind && `(${worth(r.card, (r.line ?? 'mafo') === 'mafo' && !r.weaker)})`} from <strong>{r.victim_name}</strong>
					</>
				) : (
					<>
						Give <strong>{r.item?.name ?? 'a power'}</strong> {r.item && `(${worth(r.item, false)})`} to <strong>{r.target_name}</strong>
					</>
				)}
			</p>
			{r.note && <p class="mafo-qnote">“{r.note}”</p>}
			<div class="pw-actions">
				<input type="text" class="mafo-reason" aria-label="Reason (shown if denied)" placeholder="Reason, if you deny it" maxLength={500} value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
				<button type="button" class="pf-button primary" disabled={busy} onClick={() => decide(true)}>
					Approve
				</button>
				<button type="button" class="pf-button danger" disabled={busy} onClick={() => decide(false)}>
					Deny
				</button>
				{msg && (
					<span class="pf-help" role="status">
						{msg}
					</span>
				)}
			</div>
		</div>
	);
}

/** The character page: what an M:AFO holds, in short. */
export function MafoSummary(props: { characterId: string; cardKey: string }) {
	const { state } = useMafo(props.characterId, props.cardKey);
	if (!state) return null;
	const stored = state.items.filter((i) => i.status === 'stored' && !i.decayed);
	return (
		<div class="wk-power mafo-summary">
			<p class="wk-sub-label">Storage</p>
			<p class="wk-prose">
				{mafoUsage(state)
					.map((u) => `${u.plural} ${u.used}/${state.capacity.unlimited ? '∞' : u.cap}`)
					.join(' · ')}
				{inSingularity(state) && <strong> · Singularity</strong>}
			</p>
			{stored.length > 0 && (
				<ul class="mafo-summary-list">
					{stored.map((i) => (
						<li key={i.id}>
							<strong>{i.name}</strong> <span>{worth(i, false)}</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
