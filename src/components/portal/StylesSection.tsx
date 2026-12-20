// The Fighting Styles editor: listed styles come from the Index with their moves locked;
// custom styles are written out as skills. Moves gain Mastery in evolutions.
import { useState } from 'preact/hooks';
import {
	emptyMove,
	fromCatalog,
	hasMastery,
	isListed,
	kindLabel,
	mastery,
	MOVESET_MOVES,
	newCustomStyle,
	newUltimate,
	perksFor,
	STYLE_CATALOG,
	styleById,
	WEAPON_TYPES,
	WEAPONS,
	type FightingStyle,
	type MoveKind,
	type StyleMove,
} from '../../lib/portal/fightingStyles.ts';
import type { Sheet } from '../../lib/portal/sheet.ts';
import { NumberField, SelectField, TextArea, TextField } from './fields.tsx';
import { StyleMoveCard, StyleTags, UltimateHeader, WeaponPassiveCard } from './StyleCards.tsx';

type Update = (fn: (s: Sheet) => void) => void;

const WEAPON_OPTIONS = [{ value: '', label: 'No weapon (hands)' }, ...WEAPON_TYPES.map((w) => ({ value: w, label: `${WEAPONS[w].name} (${WEAPONS[w].passive})` }))];

export function StylesSection(props: { sheet: Sheet; update: Update; readOnly: boolean; isEvolution: boolean }) {
	const { sheet, update, readOnly } = props;
	const [pick, setPick] = useState('');
	const taken = new Set(sheet.combat.styles.map((s) => s.styleId).filter(Boolean));
	const add = () => {
		if (!pick) return;
		const c = styleById.get(pick);
		const style = c ? fromCatalog(c) : newCustomStyle(pick === 'custom-flow' ? 'flow' : 'moveset');
		update((x) => void x.combat.styles.push(style));
		setPick('');
	};
	return (
		<div class="pf-wide fs-section">
			<h3 class="pf-subhead">Fighting Styles</h3>
			<p class="pf-help">
				Listed styles fill in their moves from the Index and can’t be changed. A custom style is written out as skills and approved with the sheet. Moves gain Mastery like
				power skills: Practiced at 5 uses, Mastered at 15, then a Mastery Perk.
			</p>
			{sheet.combat.styles.map((style, i) => (
				<StyleEditor key={`${i}-${style.styleId || 'custom'}`} {...props} style={style} index={i} />
			))}
			{!readOnly && (
				<div class="fs-add">
					<SelectField
						label="Add a fighting style"
						value={pick}
						onChange={setPick}
						placeholder="Pick a style…"
						showGroups
						options={[
							...STYLE_CATALOG.map((c) => ({
								value: c.id,
								label: taken.has(c.id) ? `${c.name} (added)` : c.name,
								disabled: taken.has(c.id),
								group: c.class === 'moveset' ? 'Moveset styles (Index)' : 'Flow styles (Index)',
							})),
							{ value: 'custom-moveset', label: 'Custom Moveset style', group: 'Create your own' },
							{ value: 'custom-flow', label: 'Custom Flow style', group: 'Create your own' },
						]}
					/>
					<button type="button" class="pf-button" disabled={!pick} onClick={add}>
						+ Add fighting style
					</button>
				</div>
			)}
		</div>
	);
}

function StyleEditor(props: { sheet: Sheet; update: Update; readOnly: boolean; isEvolution: boolean; style: FightingStyle; index: number }) {
	const { style, index, update, readOnly, isEvolution } = props;
	const [editing, setEditing] = useState<number | null>(null);
	const listed = isListed(style);
	const cat = listed ? styleById.get(style.styleId) : undefined;
	const edit = (fn: (s: FightingStyle) => void) => update((x) => fn(x.combat.styles[index]));
	const setMove = (j: number, patch: Partial<StyleMove>) => edit((s) => void Object.assign(s.moves[j], patch));
	const removeMove = (j: number) => {
		setEditing(null);
		edit((s) => void s.moves.splice(j, 1));
	};
	const addMove = (kind: MoveKind) => {
		const at = style.moves.length;
		edit((s) => void s.moves.push(emptyMove(kind)));
		setEditing(at);
	};
	const count = (k: MoveKind) => style.moves.filter((m) => m.kind === k).length;
	const moveRows = (filter: (m: StyleMove) => boolean) =>
		style.moves.map((m, j) =>
			!filter(m) ? null : listed || readOnly || editing !== j ? (
				<StyleMoveCard
					key={j}
					style={style}
					move={m}
					locked={listed}
					actions={
						!listed &&
						!readOnly && (
							<>
								<button type="button" class="df-btn-edit" onClick={() => setEditing(j)}>
									<span class="df-btn-icon">✏️</span>
									<span>Edit</span>
								</button>
								<button type="button" class="df-btn-remove" title="Remove move" onClick={() => removeMove(j)}>
									✕
								</button>
							</>
						)
					}
				>
					{isEvolution && !readOnly && hasMastery(m) && <MasteryControls move={m} set={(p) => setMove(j, p)} />}
				</StyleMoveCard>
			) : (
				<MoveEditor key={j} style={style} move={m} set={(p) => setMove(j, p)} remove={() => removeMove(j)} done={() => setEditing(null)} isEvolution={isEvolution} />
			),
		);

	return (
		<div class="fs-style fs-edit">
			<div class="fs-style-head">
				<h3>{style.name || (style.class === 'flow' ? 'New Flow style' : 'New Moveset style')}</h3>
				<StyleTags style={style} />
				{!readOnly && (
					<button type="button" class="pf-button subtle fs-remove" onClick={() => update((x) => void x.combat.styles.splice(index, 1))}>
						Remove
					</button>
				)}
			</div>

			{listed ? (
				<>
					<p class="fs-about">{style.about}</p>
					<p class="pf-help">
						Fights with: {cat?.fightWith}. {style.requirements && <>Requirements: {style.requirements}</>}
					</p>
					<div class="pf-grid fs-grid">
						<TextField label="Roll proof" type="url" value={style.rollProof} disabled={readOnly} placeholder="Link to the roll, or where you were taught" onInput={(v) => edit((s) => void (s.rollProof = v))} />
						{!cat?.weapon && (
							<SelectField label="Weapon" value={style.weapon} disabled={readOnly} onChange={(v) => edit((s) => void (s.weapon = v as FightingStyle['weapon']))} options={WEAPON_OPTIONS} />
						)}
					</div>
				</>
			) : (
				<>
					<div class="pf-grid fs-grid">
						<TextField label="Style name" required value={style.name} disabled={readOnly} onInput={(v) => edit((s) => void (s.name = v))} />
						<SelectField
							label="Class"
							value={style.class}
							disabled={readOnly}
							placeholder="Pick Moveset or Flow"
							onChange={(v) =>
								edit((s) => {
									s.class = v as FightingStyle['class'];
									if (s.class === 'flow') {
										s.ultimate = null;
										s.moves = s.moves.filter((m) => m.kind !== 'ultimate');
									}
									if (s.class === 'moveset' && !s.moves.some((m) => m.kind === 'move')) s.moves.push(...Array.from({ length: MOVESET_MOVES }, () => emptyMove('move')));
								})
							}
							options={[
								{ value: 'moveset', label: 'Moveset: 4 set moves, optional Ultimate' },
								{ value: 'flow', label: 'Flow: no moveset, a way of fighting' },
							]}
						/>
						<SelectField label="Weapon" value={style.weapon} disabled={readOnly} onChange={(v) => edit((s) => void (s.weapon = v as FightingStyle['weapon']))} options={WEAPON_OPTIONS} />
						<TextField label="Roll proof" type="url" value={style.rollProof} disabled={readOnly} placeholder="Link, if it was rolled or taught" onInput={(v) => edit((s) => void (s.rollProof = v))} />
					</div>
					<TextArea
						label={style.class === 'flow' ? 'How it works' : 'About the style'}
						required={style.class === 'flow'}
						rows={3}
						value={style.about}
						disabled={readOnly}
						onInput={(v) => edit((s) => void (s.about = v))}
					/>
					<TextArea
						label="Special requirements"
						required={style.class === 'flow'}
						rows={2}
						value={style.requirements}
						disabled={readOnly}
						placeholder="Stats, gear, anything the fighter must do"
						onInput={(v) => edit((s) => void (s.requirements = v))}
					/>
					{!style.class && <p class="pf-help">Pick a class to write out the style’s moves.</p>}
				</>
			)}

			{style.class && (
				<>
					<h4 class="fs-subhead">{style.class === 'flow' ? 'Mechanics' : 'Moves'}</h4>
					<div class="df-techniques-list">
						{moveRows((m) => m.kind !== 'ultimate')}
						<WeaponPassiveCard weapon={style.weapon} />
					</div>
					{!listed && !readOnly && (
						<div class="fs-add-moves">
							{style.class === 'moveset' ? (
								<>
									{count('move') < MOVESET_MOVES && (
										<button type="button" class="df-btn-add-tech" onClick={() => addMove('move')}>
											<span class="df-add-icon">＋</span>
											<span>Add move ({count('move')}/{MOVESET_MOVES})</span>
										</button>
									)}
									<button type="button" class="df-btn-add-tech" onClick={() => addMove('passive')}>
										<span class="df-add-icon">＋</span>
										<span>Add passive 🔑</span>
									</button>
								</>
							) : (
								<>
									<button type="button" class="df-btn-add-tech" onClick={() => addMove('passive')}>
										<span class="df-add-icon">＋</span>
										<span>Add mechanic</span>
									</button>
									{count('move') < 1 && (
										<button type="button" class="df-btn-add-tech" onClick={() => addMove('move')}>
											<span class="df-add-icon">＋</span>
											<span>Add special move 🔑</span>
										</button>
									)}
								</>
							)}
						</div>
					)}
				</>
			)}

			{style.class === 'moveset' &&
				(style.ultimate ? (
					<>
						{listed || readOnly ? (
							<UltimateHeader style={style} />
						) : (
							<UltimateEditor style={style} edit={edit} />
						)}
						<div class="df-techniques-list">{moveRows((m) => m.kind === 'ultimate')}</div>
						{!listed && !readOnly && count('ultimate') < MOVESET_MOVES && (
							<button type="button" class="df-btn-add-tech" onClick={() => addMove('ultimate')}>
								<span class="df-add-icon">＋</span>
								<span>
									Add Ultimate move ({count('ultimate')}/{MOVESET_MOVES})
								</span>
							</button>
						)}
					</>
				) : (
					!listed &&
					!readOnly && (
						<button type="button" class="df-btn-add-tech" onClick={() => edit((s) => void (s.ultimate = newUltimate()))}>
							<span class="df-add-icon">💥</span>
							<span>Add an Ultimate Mode</span>
						</button>
					)
				))}
		</div>
	);
}

function UltimateEditor(props: { style: FightingStyle; edit: (fn: (s: FightingStyle) => void) => void }) {
	const { style, edit } = props;
	const u = style.ultimate!;
	const set = (patch: Partial<NonNullable<FightingStyle['ultimate']>>) => edit((s) => void Object.assign(s.ultimate!, patch));
	return (
		<div class="fs-ultimate-edit">
			<div class="fs-ultimate-title">
				<h4>💥 Ultimate Mode</h4>
				<button
					type="button"
					class="pf-button subtle"
					onClick={() =>
						edit((s) => {
							s.ultimate = null;
							s.moves = s.moves.filter((m) => m.kind !== 'ultimate');
						})
					}
				>
					Remove Ultimate
				</button>
			</div>
			<div class="pf-grid fs-grid">
				<TextField label="Ultimate name" required value={u.name} onInput={(v) => set({ name: v })} />
				<TextField label="Lasts" value={u.lasts} placeholder="e.g. 10 turns" onInput={(v) => set({ lasts: v })} />
			</div>
			<TextArea label="How it’s gained" required rows={2} value={u.gain} placeholder="e.g. Fill the Ultimate Gauge (0/100): each move gives the UGP listed on it" onInput={(v) => set({ gain: v })} />
			<TextField label="After it ends (optional)" value={u.note} placeholder="e.g. −6 Speed Sub-Tiers for 4 turns" onInput={(v) => set({ note: v })} />
			<h5 class="fs-subhead">Ultimate passives 🔑</h5>
			{u.passives.map((p, k) => (
				<div class="pf-list-row fs-passive-row" key={k}>
					<TextField label="Passive" value={p.name} onInput={(v) => edit((s) => void (s.ultimate!.passives[k].name = v))} />
					<TextField label="What it does" value={p.effect} onInput={(v) => edit((s) => void (s.ultimate!.passives[k].effect = v))} />
					<button type="button" class="pf-button subtle" onClick={() => edit((s) => void s.ultimate!.passives.splice(k, 1))}>
						Remove
					</button>
				</div>
			))}
			<button type="button" class="pf-button subtle" onClick={() => edit((s) => void s.ultimate!.passives.push({ name: '', effect: '' }))}>
				+ Ultimate passive
			</button>
		</div>
	);
}

function MoveEditor(props: { style: FightingStyle; move: StyleMove; set: (p: Partial<StyleMove>) => void; remove: () => void; done: () => void; isEvolution: boolean }) {
	const { style, move: m, set } = props;
	const flow = style.class === 'flow';
	const kinds: MoveKind[] = flow ? ['passive', 'move'] : ['move', 'passive', 'ultimate'];
	return (
		<div class="df-technique-card-edit">
			<div class="df-technique-edit-header">
				<div class="df-technique-edit-title">
					<span aria-hidden="true">✏️</span>
					<strong>{m.name ? `Edit: ${m.name}` : `New ${kindLabel(style, m).toLowerCase()}`}</strong>
				</div>
				<span class="df-technique-cost-badge">{m.kind === 'passive' ? (flow ? 'Mechanic · always on' : 'Passive · needs permission') : flow ? 'Special move · needs permission' : kindLabel(style, m)}</span>
			</div>
			<div class="df-technique-edit-grid">
				<TextField label="Name" required value={m.name} onInput={(v) => set({ name: v })} />
				<SelectField
					label="Type"
					value={m.kind}
					onChange={(v) => set({ kind: (v || 'move') as MoveKind })}
					options={kinds.map((k) => ({ value: k, label: kindLabel(style, { kind: k }), disabled: k === 'ultimate' && !style.ultimate }))}
				/>
				{m.kind !== 'passive' && (
					<>
						<TextField label="Boost" value={m.boost} placeholder="e.g. +10 Power, Counter" onInput={(v) => set({ boost: v })} />
						<TextField label="Cooldown" required={!flow} value={m.cooldown} placeholder="e.g. 6 turns, Single use" onInput={(v) => set({ cooldown: v })} />
						<TextField label="Cost (optional)" value={m.cost} placeholder="e.g. 15 HP" onInput={(v) => set({ cost: v })} />
						{m.kind === 'move' && style.ultimate && <TextField label="Towards Ultimate" value={m.gauge} placeholder="e.g. 10 UGP, 2 successful hits" onInput={(v) => set({ gauge: v })} />}
					</>
				)}
			</div>
			<div class="df-technique-textarea-wrap">
				<TextArea label="What it does" required rows={3} value={m.effect} placeholder="How it works, rolls, effects…" onInput={(v) => set({ effect: v })} />
			</div>
			{props.isEvolution && hasMastery(m) && <MasteryControls move={m} set={set} />}
			<div class="df-technique-edit-footer">
				<button type="button" class="df-btn-delete-tech" onClick={props.remove}>
					🗑️ Remove
				</button>
				<button type="button" class="df-btn-done" onClick={props.done}>
					✓ Done
				</button>
			</div>
		</div>
	);
}

/** Counted uses and the Mastery Perk, edited in evolutions (staff check the new uses). */
function MasteryControls(props: { move: StyleMove; set: (p: Partial<StyleMove>) => void }) {
	const { move: m, set } = props;
	const mastered = mastery(m.uses).rank === 'Mastered';
	return (
		<div class="fs-mastery">
			<NumberField label="Counted uses" min={0} step={1} value={m.uses} onInput={(v) => set({ uses: Math.max(0, Math.floor(v)) })} />
			<SelectField
				label="Mastery Perk"
				value={m.perk}
				disabled={!mastered && !m.perk}
				placeholder={mastered ? 'Pick a perk' : 'At Mastered (15 uses)'}
				onChange={(v) => set({ perk: v })}
				options={[{ value: '', label: 'None yet' }, ...perksFor(m).map((p) => ({ value: p.id, label: `${p.id}: ${p.effect}` }))]}
			/>
			{m.perk === 'Signature' && <TextField label="Signature perk" value={m.perkNote} placeholder="What makes this move yours" onInput={(v) => set({ perkNote: v })} />}
		</div>
	);
}
