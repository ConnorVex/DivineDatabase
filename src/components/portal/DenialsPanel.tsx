// Admin panel → Denials (Tatsuya and Minako only): everything denied or declined, and a way to
// reopen it. A reopened item waits for a decision again and the player is told.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { DENIAL_KINDS, denialLabel, filterDenials, loadDenials, reverseDenial, type Denial, type DenialKind } from '../../lib/portal/denials.ts';
import { SelectField, TextArea, TextField } from './fields.tsx';

const messageOf = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function DenialsPanel(props: { onChanged?: () => void }) {
	const [all, setAll] = useState<Denial[] | null>(null);
	const [error, setError] = useState('');
	const [kind, setKind] = useState<DenialKind | ''>('');
	const [query, setQuery] = useState('');
	const [done, setDone] = useState<Record<string, string>>({});
	const load = () => loadDenials().then(setAll, (e) => setError(messageOf(e)));
	useEffect(() => void load(), []);
	const shown = useMemo(() => filterDenials(all ?? [], kind, query), [all, kind, query]);

	if (error) return <p class="portal-error">{error}</p>;
	if (!all) return <p class="portal-status">Loading denials…</p>;
	return (
		<div class="dn">
			<p class="pf-intro">
				Everything that was denied or declined. Reopening puts it back to waiting for a decision, as if it had never been decided, so it’s then approved (or denied
				again) the normal way. The player gets an inbox message and a ping on Discord, with your note. Only you and Minako see this.
			</p>
			<div class="pf-grid dn-filters">
				<SelectField label="Kind" value={kind} placeholder="Everything" options={DENIAL_KINDS.map((k) => ({ value: k.id, label: k.label }))} onChange={(v) => setKind(v as DenialKind | '')} />
				<TextField label="Search" type="search" value={query} placeholder="Name, player or reason" onInput={setQuery} />
			</div>
			{shown.length ? (
				<ul class="dn-list">
					{shown.map((d) => {
						const key = `${d.kind}:${d.id}`;
						return (
							<DenialRow
								key={key}
								d={d}
								result={done[key]}
								onReopened={(msg) => {
									setDone((x) => ({ ...x, [key]: msg }));
									props.onChanged?.();
								}}
							/>
						);
					})}
				</ul>
			) : (
				<p class="pf-empty">{all.length ? 'Nothing matches.' : 'Nothing has been denied. 🎉'}</p>
			)}
		</div>
	);
}

function DenialRow(props: { d: Denial; result: string | undefined; onReopened: (msg: string) => void }) {
	const { d } = props;
	const [open, setOpen] = useState(false);
	const [note, setNote] = useState('');
	const [busy, setBusy] = useState(false);
	const [msg, setMsg] = useState('');
	async function reopen() {
		setBusy(true);
		setMsg('');
		try {
			props.onReopened(await reverseDenial(d.kind, d.id, note.trim()));
		} catch (e) {
			setMsg(messageOf(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<li class={`dn-row${props.result ? ' reopened' : ''}`}>
			<div class="dn-head">
				<span class={`dn-tag dn-${d.kind}`}>{denialLabel(d.kind)}</span>
				<strong>{d.title}</strong>
				<span class="pf-help">
					{[d.subtitle, d.player && `by ${d.player}`, d.decided_at && `denied ${day(d.decided_at)}`].filter(Boolean).join(' · ')}
				</span>
			</div>
			{d.reason && <p class="dn-reason">“{d.reason}”</p>}
			{props.result ? (
				<p class="dn-done" role="status">
					✓ {props.result}
				</p>
			) : open ? (
				<div class="dn-form">
					{d.note && <p class="pf-help">{d.note}</p>}
					<TextArea label="Note to the player (optional)" rows={2} value={note} placeholder="Shown in their inbox and the Discord ping" onInput={(v) => setNote(v.slice(0, 1000))} />
					<div class="pw-actions">
						<button type="button" class="pf-button primary" disabled={busy} onClick={reopen}>
							Reopen
						</button>
						<button type="button" class="pf-button subtle" onClick={() => setOpen(false)}>
							Cancel
						</button>
						{msg && <span class="portal-error">{msg}</span>}
					</div>
				</div>
			) : (
				<div class="pw-actions">
					<button type="button" class="pf-button" onClick={() => setOpen(true)}>
						Reverse denial…
					</button>
				</div>
			)}
		</li>
	);
}
