import { z } from 'zod'

export const freshnessMs = 15 * 60_000
export const maxRules = 25
const decimal = z
	.string()
	.trim()
	.min(1)
	.regex(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/)
	.transform(Number)
	.pipe(z.number().finite())

export const ruleInput = z
	.object({
		sensorId: z.string().min(1).max(128),
		direction: z.enum(['above', 'below']),
		threshold: decimal,
		margin: decimal.pipe(z.number().nonnegative()),
		confirm: z.literal('on').optional().transform(Boolean),
		email: z.literal('on').optional().transform(Boolean),
	})
	.refine(({ threshold, margin, direction }) =>
		Number.isFinite(
			direction === 'above' ? threshold - margin : threshold + margin,
		),
	)

export type RuleInput = z.infer<typeof ruleInput>
export type Phase = 'normal' | 'pending' | 'active'
type State = { phase: Phase; cursor: Date }
type Rule = Pick<RuleInput, 'threshold' | 'direction' | 'confirm' | 'margin'> &
	State
type Reading = { value: number | null; time: Date }
type Transition = { kind: 'triggered' | 'recovered'; value: number; time: Date }

// The cursor starts at activation time. Input is ordered by measurement time.
export function evaluateThreshold(rule: Rule, readings: Reading[], now: Date) {
	let { phase, cursor } = rule
	const events: Transition[] = []
	for (const { time, value } of readings) {
		if (
			time <= cursor ||
			time > now ||
			now.getTime() - time.getTime() > freshnessMs ||
			value === null ||
			!Number.isFinite(value)
		)
			continue
		const above = rule.direction === 'above'
		if (phase === 'active') {
			if (
				above
					? value <= rule.threshold - rule.margin
					: value >= rule.threshold + rule.margin
			) {
				phase = 'normal'
				events.push({ kind: 'recovered', time, value })
			}
		} else if (above ? value <= rule.threshold : value >= rule.threshold) {
			phase = 'normal'
		} else if (
			rule.confirm &&
			(phase !== 'pending' || time.getTime() - cursor.getTime() > freshnessMs)
		) {
			phase = 'pending'
		} else {
			phase = 'active'
			events.push({ kind: 'triggered', time, value })
		}
		cursor = time
	}
	return { phase, cursor, events }
}
