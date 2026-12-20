// Read-only Fighting Style cards, shared by the submit form and the character page.
import type { ComponentChildren } from 'preact';
import { classLabel, hasMastery, isListed, kindLabel, mastery, MOVE_PERKS, styleById, WEAPONS, type FightingStyle, type StyleMove } from '../../lib/portal/fightingStyles.ts';

const ICON = { passive: '🛡️', move: '⚔️', ultimate: '💥' } as const;
const TONE = { passive: 'passive', move: 'standard', ultimate: 'ultimate' } as const;

/** One move as a skill card: its stats, what it does, and its Mastery. */
export function StyleMoveCard(props: { style: FightingStyle; move: StyleMove; locked?: boolean; noMastery?: boolean; actions?: ComponentChildren; children?: ComponentChildren }) {
	const { style, move: m } = props;
	const stats = [
		['Boost', m.boost],
		['Cooldown', m.cooldown],
		['Cost', m.cost],
		[style.ultimate && m.kind === 'move' ? 'Towards Ultimate' : '', m.gauge],
	].filter(([label, v]) => label && v?.trim());
	const perk = m.perk && MOVE_PERKS.find((p) => p.id === m.perk);
	return (
		<div class={`df-technique-card ${TONE[m.kind]} fs-move`}>
			<div class="df-technique-card-header">
				<div class="df-technique-identity">
					<span class="df-technique-icon" aria-hidden="true">{ICON[m.kind]}</span>
					<span class="df-technique-name">{m.name || <em>Unnamed move</em>}</span>
					<span class={`df-tag ${m.kind === 'passive' ? 'passive' : m.kind === 'ultimate' ? 'priority' : 'standard'}`}>{kindLabel(style, m)}</span>
					{hasMastery(m) && !props.noMastery && <span class="df-tag df-tag-mastery">{mastery(m.uses).label}</span>}
					{perk && (
						<span class="df-tag fs-perk" title={m.perk === 'Signature' && m.perkNote ? m.perkNote : perk.effect}>
							★ {perk.id}
						</span>
					)}
					{props.locked && <span class="df-tag df-tag-locked">{style.familyLink ? 'Family' : 'Index'}</span>}
				</div>
				{props.actions && <div class="df-technique-card-actions">{props.actions}</div>}
			</div>
			{stats.length > 0 && (
				<p class="fs-stats">
					{stats.map(([label, v]) => (
						<span key={label}>
							<b>{label}</b> {v}
						</span>
					))}
				</p>
			)}
			{m.effect ? <p class="df-technique-effect">{m.effect}</p> : <p class="df-technique-effect df-effect-empty">No description yet.</p>}
			{m.perk === 'Signature' && m.perkNote && <p class="pf-help">Signature: {m.perkNote}</p>}
			{props.children}
		</div>
	);
}

export function WeaponPassiveCard({ weapon }: { weapon: FightingStyle['weapon'] }) {
	if (!weapon) return null;
	const w = WEAPONS[weapon];
	return (
		<div class="df-technique-card passive fs-move">
			<div class="df-technique-card-header">
				<div class="df-technique-identity">
					<span class="df-technique-icon" aria-hidden="true">🗡️</span>
					<span class="df-technique-name">{w.passive}</span>
					<span class="df-tag passive">{w.name} weapon</span>
					<span class="df-tag df-tag-locked">Index</span>
				</div>
			</div>
			<p class="df-technique-effect">{w.effect}</p>
			<p class="pf-help">Regular attacks only, not moves, and off in Ultimate Mode.</p>
		</div>
	);
}

/** The Ultimate Mode: how it's gained, how long it lasts, its passives. */
export function UltimateHeader({ style }: { style: FightingStyle }) {
	const u = style.ultimate;
	if (!u) return null;
	return (
		<div class="fs-ultimate-head">
			<h4>
				💥 Ultimate: {u.name || <em>Unnamed</em>}
				{u.lasts && <span class="df-tag priority">{u.lasts}</span>}
			</h4>
			{u.gain && <p>How it’s gained: {u.gain}</p>}
			{u.note && <p class="pf-help">{u.note}</p>}
			{u.passives.length > 0 && (
				<ul class="fs-ult-passives">
					{u.passives.map((p, i) => (
						<li key={i}>
							<strong>{p.name || 'Unnamed passive'}</strong>: {p.effect}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

export function StyleTags({ style, family }: { style: FightingStyle; family?: string }) {
	return (
		<span class="df-tags fs-tags">
			<span class="df-tag">{classLabel(style.class)}</span>
			{style.familyLink ? (
				<span class="df-tag family">🏯 {family ?? 'Family'}</span>
			) : (
				<span class={`df-tag ${isListed(style) ? 'family' : 'budget'}`}>{isListed(style) ? 'Listed' : 'Custom'}</span>
			)}
			{style.weapon && <span class="df-tag">{WEAPONS[style.weapon].name} weapon</span>}
		</span>
	);
}

/** A whole style, read-only (the character page). */
/** `design`: a family's perk, shown without anyone's Mastery. */
export function StyleView({ style, design }: { style: FightingStyle; design?: boolean }) {
	const base = style.moves.filter((m) => m.kind !== 'ultimate');
	const ult = style.moves.filter((m) => m.kind === 'ultimate');
	const listed = isListed(style) || Boolean(style.familyLink);
	const fightWith = styleById.get(style.styleId)?.fightWith ?? '';
	return (
		<div class="fs-style">
			<div class="fs-style-head">
				<h3>{style.name || 'Unnamed style'}</h3>
				<StyleTags style={style} />
			</div>
			{style.about && <p class="fs-about">{style.about}</p>}
			{(style.requirements || fightWith) && (
				<p class="pf-help">
					{fightWith && <>Fights with: {fightWith}. </>}
					{style.requirements && <>Requirements: {style.requirements}</>}
				</p>
			)}
			{style.rollProof && (
				<p class="pf-help">
					<a href={style.rollProof} target="_blank" rel="noopener noreferrer">
						Roll proof
					</a>
				</p>
			)}
			{base.length === 0 && !style.weapon && <p class="pf-empty">No moves written yet.</p>}
			<div class="df-techniques-list">
				{base.map((m, i) => (
					<StyleMoveCard key={i} style={style} move={m} locked={listed} noMastery={design} />
				))}
				<WeaponPassiveCard weapon={style.weapon} />
			</div>
			{style.ultimate && (
				<>
					<UltimateHeader style={style} />
					<div class="df-techniques-list">
						{ult.map((m, i) => (
							<StyleMoveCard key={i} style={style} move={m} locked={listed} noMastery={design} />
						))}
					</div>
				</>
			)}
		</div>
	);
}
