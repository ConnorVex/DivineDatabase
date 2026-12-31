// Potential, the trait picker with slot counting, and discovered trait combinations.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { PERK_ACCESS, trainingText } from '../../lib/families/api.ts';
import type { Combo } from '../../lib/portal/api.ts';
import type { LinkablePerk } from '../../lib/portal/families.ts';
import { rules, traits, traitSlots } from '../../lib/portal/rules.ts';
import { type PotentialState } from '../../lib/portal/inheritance.ts';
import { PROOF_LABEL, type PickedTrait, type Sheet } from '../../lib/portal/sheet.ts';
import { Section } from './fields.tsx';
import { RollPanel, type Roller } from './RollPanel.tsx';
import { TraitRollPanel } from './TraitRolls.tsx';

const traitByName = new Map(traits.map((t) => [t.name, t]));
const rarityLabel = new Map(rules.traitSlots.rarities.map((r) => [r.id, r]));
/** Every listed trait and the slots it takes, for matching trait rolls from staff. */
const knownSlots = new Map(traits.map((t) => [t.name, rarityLabel.get(t.rarity)?.slots ?? 1]));

/** Escapes text, then allows the **bold** / _italic_ used on the trait boards. */
export function richText(text: string) {
	const html = text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
		.replace(/(^|\W)_(.+?)_(?=\W|$)/g, '$1<em>$2</em>')
		.replace(/\n{2,}/g, '</p><p>')
		.replace(/\n/g, '<br>');
	return { __html: `<p>${html}</p>` };
}

function TraitChip({ name, small }: { name: string; small?: boolean }) {
	const t = traitByName.get(name);
	return (
		<span class={`trait-chip rarity-${t?.rarity ?? 'unknown'} ${small ? 'small' : ''}`}>
			{t?.sticky && <span title="Sticky trait">📌 </span>}
			{name}
		</span>
	);
}

/** The once-only merge animation for a newly formed combination. */
export function ComboReveal({ combo, picked, onDone }: { combo: Combo; picked: string[]; onDone: () => void }) {
	const [phase, setPhase] = useState<'merge' | 'reveal'>('merge');
	const ingredients = combo.requires.map((options) => options.find((o) => picked.includes(o)) ?? options[0]);
	useEffect(() => {
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
		const timer = setTimeout(() => setPhase('reveal'), reduced ? 300 : 2200);
		return () => clearTimeout(timer);
	}, []);
	return (
		<div class="combo-overlay" role="dialog" aria-modal="true" aria-labelledby="combo-reveal-title">
			<div class={`combo-stage ${phase}`}>
				{phase === 'merge' ? (
					<div class="combo-merge" aria-hidden="true">
						{ingredients.map((name, i) => (
							<span class="combo-ingredient" style={{ '--i': i, '--n': ingredients.length }} key={name}>
								<TraitChip name={name} />
							</span>
						))}
						<span class="combo-flash" />
					</div>
				) : (
					<div class="combo-card revealed">
						<p class="combo-kicker">✨ Combination discovered</p>
						<h2 id="combo-reveal-title">{combo.name}</h2>
						<p class="combo-from">
							{ingredients.map((n, i) => (
								<span key={n}>
									{i > 0 && ' + '}
									<TraitChip name={n} small />
								</span>
							))}
						</p>
						<div class="combo-perks" dangerouslySetInnerHTML={richText(combo.perks)} />
						<button type="button" class="pf-button primary" onClick={onDone} autoFocus>
							Awesome!
						</button>
					</div>
				)}
				<p class="sr-only" aria-live="polite">
					{phase === 'merge' ? 'Your traits are combining…' : `Combination discovered: ${combo.name}`}
				</p>
			</div>
		</div>
	);
}

function ComboDetails({ combo, picked, onClose }: { combo: Combo; picked: string[]; onClose: () => void }) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
		addEventListener('keydown', onKey);
		return () => removeEventListener('keydown', onKey);
	}, [onClose]);
	return (
		<div class="combo-overlay" role="dialog" aria-modal="true" aria-labelledby="combo-detail-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
			<div class="combo-card">
				<p class="combo-kicker">Trait combination</p>
				<h2 id="combo-detail-title">{combo.name}</h2>
				<p class="combo-from">
					Formed by{' '}
					{combo.requires.map((options, i) => (
						<span key={i}>
							{i > 0 && ' + '}
							<TraitChip name={options.find((o) => picked.includes(o)) ?? options.join(' / ')} small />
						</span>
					))}
				</p>
				<div class="combo-perks" dangerouslySetInnerHTML={richText(combo.perks)} />
				<p class="pf-help">The traits that form a combination give up their own perks for the combination’s.</p>
				<button type="button" class="pf-button" onClick={onClose} autoFocus>
					Close
				</button>
			</div>
		</div>
	);
}

interface Props {
	sheet: Sheet;
	update: (fn: (s: Sheet) => void) => void;
	/** The family's Potential question for this character (what to show in the Potential area). */
	potential: PotentialState;
	combos: Combo[];
	extraSlots: number;
	/** Sticky traits from the approved version can't be removed by the player. */
	lockedTraits: Set<string>;
	readOnly: boolean;
	roller: Roller;
	/** Trait perks of the character's families (null while loading). */
	familyTraits: LinkablePerk[] | null;
	/** Perk ids the family's Inheritance gives the character: they don't use up the one Family trait. */
	inheritedIds: Set<string>;
	familyName: (id: string) => string;
	/** An admin character: no slot limit, and its Potential is set in Stats instead of rolled. */
	noLimits?: boolean;
}

/**
 * The choice a family's Inheritance leaves its members: take the family's Potential, or roll.
 * Either way it's permanent: once a member has taken one, the other side is gone.
 */
function PotentialChoice(props: {
	state: PotentialState;
	rolled: { grade: string; roll?: number | null } | null;
	familyName: string;
	roller: Roller;
	readOnly: boolean;
	onInherit: (id: string) => void;
	onRolled: (r: { grade?: string; roll?: number | null }) => void;
}) {
	const { state, rolled, readOnly } = props;
	const [confirm, setConfirm] = useState<string | null>(null);
	const locked = state.locked;
	const choices = state.available;
	const name = (id: string) => rules.potentials.find((p) => p.id === id)?.label ?? id;

	if (locked === 'inherited') {
		return (
			<div class="roll-panel pf-wide">
				<div class="roll-head">
					<span class="pf-label">Potential</span>
					<span class="roll-die">🧬 {props.familyName}</span>
				</div>
				<div class="roll-value">
					<strong>{name(state.family)}</strong>
					<span>Inherited from {props.familyName} · locked in</span>
				</div>
			</div>
		);
	}

	if (locked === 'rolled') {
		return (
			<div class="roll-panel pf-wide">
				<div class="roll-head">
					<span class="pf-label">Potential</span>
					<span class="roll-die">🎲 Rolled</span>
				</div>
				<div class="roll-value">
					<strong>{name(rolled?.grade)}</strong>
					<span>{rolled?.roll ? `Rolled ${rolled.roll} on 1d500 · locked in` : 'Locked in'}</span>
					<span>Already rolled: the {props.familyName} Potential is closed to this character.</span>
				</div>
			</div>
		);
	}

	const choose = (id: string) => {
		if (!confirm) return setConfirm(id);
		if (confirm !== id) return setConfirm(id);
		setConfirm(null);
		props.onInherit(id);
	};

	return (
		<div class="roll-panel pf-wide">
			<div class="roll-head">
				<span class="pf-label">
					Potential <span class="pf-required">*</span>
				</span>
				<span class="roll-die">🧬 {props.familyName}</span>
			</div>
			<p class="pf-help">
				{state.mode === 'mandatory'
					? `Your family gives you this Potential: there’s no roll to make. Whichever you take is locked in.`
					: `Your family’s Inheritance lets you take one of its Potentials, or roll for one. Whichever you pick is locked in.`}
			</p>
			<ul class="trait-results">
				{choices.map((id) => (
					<li key={id}>
						<button type="button" class={confirm === id ? 'primary' : ''} disabled={readOnly} onClick={() => choose(id)}>
							<span class="trait-chip">{name(id)}</span>
							<span class="trait-meta">From {props.familyName}</span>
							<span class="trait-need">{confirm === id ? `Take ${name(id)} — click again to lock in` : 'Take it'}</span>
						</button>
					</li>
				))}
			</ul>
			{state.mode === 'optional' && (
				<div class="roll-actions">
					<RollPanel
						kind="potential"
						record={props.roller.characterRolls.potential}
						current={rolled}
						characterId={props.roller.characterId}
						myRolls={props.roller.myRolls}
						ensureSaved={props.roller.ensureSaved}
						refresh={props.roller.refresh}
						readOnly={readOnly || Boolean(confirm)}
						onRolled={(r) => props.onRolled(r)}
						onCleared={() => undefined}
					/>
					<p class="pf-help">🐟 Roll instead, but you can’t come back to the family’s Potential afterwards.</p>
				</div>
			)}
		</div>
	);
}

/** The traits the character's families offer. One can be taken as the Family trait, in a single slot. */
function FamilyTraits(props: { perks: LinkablePerk[]; sheet: Sheet; left: number; inheritedIds: Set<string>; familyName: (id: string) => string; onTake: (perk: LinkablePerk) => void }) {
	// Traits the Inheritance already wrote on the sheet are inherited, not picked: they don't use up
	// the character's one Family trait (see the check in rules.ts).
	const current = props.sheet.traits.find((t) => t.family && !(t.perkId && props.inheritedIds.has(t.perkId)));
	return (
		<div class="pf-wide fam-traits">
			<h3 class="pf-subhead">Your families’ traits</h3>
			<p class="pf-help">A Family trait fits in a single slot whatever its rarity. A character can have one. The traits a family's Inheritance gives don't use it up.</p>
			<ul class="trait-results">
				{props.perks.map((p) => {
					const name = p.details.trait!;
					const linked = props.sheet.traits.some((t) => t.perkId === p.id);
					const regular = props.sheet.traits.some((t) => t.name === name && !t.family);
					const blocked = !linked && current ? `You already have ${current.name} as your Family trait.` : !linked && !regular && props.left < 1 ? 'No free slot left.' : '';
					return (
						<li key={p.id}>
							<button type="button" disabled={linked || Boolean(blocked)} onClick={() => props.onTake(p)}>
								<TraitChip name={name} />
								<span class="trait-meta">
									{props.familyName(p.family_id)} · {p.details.customTrait ? 'Custom · ' : ''}{PERK_ACCESS.find((a) => a.id === p.access)?.label}
									{p.title !== name && ` · ${p.title}`}
								</span>
								<span class="trait-need">{linked ? (props.inheritedIds.has(p.id) ? 'Inherited' : 'Your Family trait') : blocked || (regular ? 'Make it your Family trait' : 'Add as Family trait')}</span>
							</button>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

export function TraitsSection({ sheet, update, potential, combos, extraSlots, lockedTraits, readOnly, roller, familyTraits, inheritedIds = new Set(), familyName, noLimits = false }: Props) {
	const [query, setQuery] = useState('');
	const [open, setOpen] = useState<Combo | null>(null);
	const picked = sheet.traits.map((t) => t.name);
	const slots = traitSlots(sheet, extraSlots);
	const comboOf = useMemo(() => {
		const map = new Map<string, string>();
		for (const c of combos) for (const options of c.requires) for (const o of options) if (picked.includes(o)) map.set(o, c.name);
		return map;
	}, [combos, picked.join('|')]);

	const results = useMemo(() => {
		const q = query.trim().toLowerCase();
		return traits.filter((t) => !picked.includes(t.name) && (!q || t.name.toLowerCase().includes(q) || t.rarity.includes(q) || t.category.includes(q) || t.effect.includes(q)));
	}, [query, picked.join('|')]);

	const setTrait = (i: number, patch: Partial<PickedTrait>) => update((s) => Object.assign(s.traits[i], patch));
	const left = noLimits ? Infinity : slots.total - slots.used;
	const slotsOf = (name: string) => rarityLabel.get(traitByName.get(name)?.rarity ?? '')?.slots ?? 1;

	return (
		<Section
			id="traits"
			title="Traits"
			intro="Roll your Potential here, then add the traits you rolled. Common and Uncommon traits take 1 slot, Rare 2, Legendary 3, Mythic 4."
			badge={
				noLimits ? (
					<span class="pf-badge ok">{slots.used} slots · no limit</span>
				) : (
					<span class={`pf-badge ${slots.used > slots.total ? 'bad' : 'ok'}`}>
						Slots {slots.used} / {slots.total}
					</span>
				)
			}
		>
			{noLimits ? (
				<p class="pf-help pf-wide">Admin character: set its Potential in Stats. Add any traits you like, with no slot limit.</p>
			) : potential.mode === 'normal' ? (
				<RollPanel
					kind="potential"
					record={roller.characterRolls.potential}
					current={sheet.potential.grade ? { grade: sheet.potential.grade, roll: sheet.potential.roll } : null}
					characterId={roller.characterId}
					myRolls={roller.myRolls}
					ensureSaved={roller.ensureSaved}
					refresh={roller.refresh}
					readOnly={readOnly}
					onRolled={(r) =>
						update((s) => {
							s.potential.grade = r.grade ?? '';
							s.potential.roll = r.roll ?? null;
						})
					}
					onCleared={() =>
						update((s) => {
							s.potential.grade = '';
							s.potential.roll = null;
						})
					}
				/>
			) : (
				<PotentialChoice
					state={potential}
					rolled={sheet.potential.grade ? { grade: sheet.potential.grade, roll: sheet.potential.roll } : null}
					familyName={familyName(sheet.inheritance?.familyId ?? '')}
					roller={roller}
					readOnly={readOnly}
					onInherit={(id) =>
						update((s) => {
							if (s.inheritance) s.inheritance.potential = id;
							s.potential = { ...s.potential, grade: id, roll: null };
						})
					}
					onRolled={(r) =>
						update((s) => {
							s.potential.grade = r.grade ?? '';
							s.potential.roll = r.roll ?? null;
						})
					}
				/>
			)}
			{(() => {
				const p = rules.potentials.find((x) => x.id === sheet.potential.grade);
				return p ? <p class="pf-help pf-wide">{`${p.label} Potential reaches up to Phase ${p.maxPhase} (Tier ${p.maxTier}).`}</p> : null;
			})()}

			{!noLimits && (
				<TraitRollPanel
					characterId={roller.characterId}
					ensureSaved={roller.ensureSaved}
					readOnly={readOnly}
					picked={picked}
					known={knownSlots}
					slotsLeft={left}
					onAdd={(name) => update((s) => void (s.traits.some((t) => t.name === name) || s.traits.push({ name })))}
				/>
			)}

			<div class="pf-wide">
				<h3 class="pf-subhead">Your traits</h3>
				{sheet.traits.length === 0 && <p class="pf-empty">No traits yet. Search below to add the ones you rolled.</p>}
				<ul class="trait-list">
					{sheet.traits.map((t, i) => {
						const info = traitByName.get(t.name);
						const rarity = rarityLabel.get(info?.rarity ?? '');
						const locked = lockedTraits.has(t.name) && Boolean(info?.sticky);
						const perk = t.perkId ? familyTraits?.find((p) => p.id === t.perkId) : undefined;
						// Only a family trait whose perk asks for proof (an RP link) has a link to fill in.
						const proofLabel = t.family && perk ? PROOF_LABEL[perk.access] : null;
						return (
							<li key={t.name} class="trait-row">
								<div class="trait-row-main">
									<TraitChip name={t.name} />
									<span class="trait-meta">
										{perk?.details.customTrait
											? `Custom · ${perk.details.customTrait.category} · ${perk.details.customTrait.effect} · 1 slot${perk.details.customTrait.training ? ` · Training ${trainingText(perk.details.customTrait.training)}` : ''}`
											: `${rarity?.label ?? 'Unknown'} · ${info?.category} · ${info?.effect} · ${t.family ? 1 : rarity?.slots ?? '?'} slot${(t.family ? 1 : rarity?.slots) === 1 ? '' : 's'}`}
									</span>
									{t.family && <span class="fam-tag">Family trait{t.familyId ? ` · ${familyName(t.familyId)}` : ''}</span>}
									{comboOf.has(t.name) && <span class="combo-tag">✨ Combined into {comboOf.get(t.name)}</span>}
								</div>
								<div class="trait-row-controls">
									{proofLabel && (
										<input
											type="url"
											class="trait-proof"
											aria-label={`${proofLabel} for ${t.name}`}
											placeholder={proofLabel}
											value={t.rollProof ?? ''}
											disabled={readOnly}
											onInput={(e) => setTrait(i, { rollProof: e.currentTarget.value })}
										/>
									)}
									{t.family && (
										<button
											type="button"
											class="pf-button subtle"
											disabled={readOnly || slotsOf(t.name) - 1 > left}
											title={slotsOf(t.name) - 1 > left ? 'Not enough free slots to make this a regular trait.' : undefined}
											onClick={() => setTrait(i, { family: false, perkId: undefined, familyId: undefined, chosen: undefined })}
										>
											Make regular
										</button>
									)}
									<button
										type="button"
										class="pf-button subtle"
										disabled={readOnly || locked}
										title={locked ? 'Sticky traits can only be removed by an Administrator.' : undefined}
										onClick={() => update((s) => void s.traits.splice(i, 1))}
									>
										{locked ? 'Sticky' : 'Remove'}
									</button>
								</div>
							</li>
						);
					})}
				</ul>
			</div>

			{!readOnly && familyTraits && familyTraits.length > 0 && (
				<FamilyTraits
					perks={familyTraits}
					sheet={sheet}
					left={left}
					inheritedIds={inheritedIds}
					familyName={familyName}
					onTake={(p) =>
						update((s) => {
							const link = { family: true, perkId: p.id, familyId: p.family_id };
							const existing = s.traits.find((t) => t.name === p.details.trait);
							// `chosen` marks the player's own Family trait, so a family's Inheritance
							// (applyInheritance) doesn't take it off the sheet again.
							if (existing) Object.assign(existing, link, { chosen: true });
							else s.traits.push({ name: p.details.trait!, ...link, chosen: true });
						})
					}
				/>
			)}

			{combos.length > 0 && (
				<div class="pf-wide">
					<h3 class="pf-subhead">Trait combinations</h3>
					<div class="combo-list">
						{combos.map((c) => (
							<button type="button" key={c.name} class="combo-card-button" onClick={() => setOpen(c)}>
								<span class="combo-kicker">✨ Combination</span>
								<strong>{c.name}</strong>
								<span class="pf-help">Click for details</span>
							</button>
						))}
					</div>
				</div>
			)}

			{!readOnly && (
				<div class="pf-wide trait-search">
					<label class="pf-label" for="trait-search">
						Add a trait
					</label>
					<input id="trait-search" type="search" placeholder="Search by name, rarity or type (e.g. “rare”, “skill”)" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
					<p class="pf-help" role="status">
						{noLimits
							? 'No slot limit on an admin character.'
							: left <= 0
							? 'All your trait slots are full. Remove a trait to add a different one.'
							: `${left} slot${left === 1 ? '' : 's'} left. Traits that don’t fit are greyed out.`}
					</p>
					<ul class="trait-results" aria-label="Matching traits">
						{results.slice(0, 40).map((t) => {
							const need = slotsOf(t.name);
							const fits = need <= left;
							return (
								<li key={t.name}>
									<button type="button" disabled={!fits} onClick={() => fits && update((s) => void s.traits.push({ name: t.name }))}>
										<TraitChip name={t.name} />
										<span class="trait-meta">
											{rarityLabel.get(t.rarity)?.label} · {t.category} · {t.effect}
										</span>
										{!fits && (
											<span class="trait-need">
												Needs {need} slot{need === 1 ? '' : 's'}, {Math.max(0, left)} left
											</span>
										)}
									</button>
								</li>
							);
						})}
						{results.length === 0 && <li class="pf-empty">No matching traits.</li>}
					</ul>
				</div>
			)}

			{open && <ComboDetails combo={open} picked={picked} onClose={() => setOpen(null)} />}
		</Section>
	);
}
