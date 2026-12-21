import { describe, expect, it } from 'vite-plus/test'
import { evaluateThreshold, ruleInput } from '~/lib/threshold'

const minute = (n: number) => new Date(60_000 * n)
const rule = {
	direction: 'above',
	threshold: 30,
	margin: 0.5,
	confirm: true,
	phase: 'normal',
	cursor: minute(0),
} as const
const sample = (at: number, value: number | null) => ({
	time: minute(at),
	value,
})

describe('sensor threshold evaluation', () => {
	it('confirms on distinct readings, holds through noise, and re-arms after recovery', () => {
		const result = evaluateThreshold(
			rule,
			[30.2, 30.4, 29.9, 30.5, 29.5, 30.1, 30.2].map((v, i) =>
				sample(i + 1, v),
			),
			minute(8),
		)
		expect(result.events).toEqual([
			{ kind: 'triggered', ...sample(2, 30.4) },
			{ kind: 'recovered', ...sample(5, 29.5) },
			{ kind: 'triggered', ...sample(7, 30.2) },
		])
		expect(result.phase).toBe('active')
	})
	it('continues pending confirmation between runs, ignoring duplicates and late readings', () => {
		const first = evaluateThreshold(rule, [sample(1, 31)], minute(2))
		const next = evaluateThreshold(
			{ ...rule, ...first },
			[sample(1, 31), sample(0, 20)],
			minute(3),
		)
		expect(next).toEqual(first)
		expect(
			evaluateThreshold({ ...rule, ...next }, [sample(3, 32)], minute(4))
				.events,
		).toEqual([{ kind: 'triggered', ...sample(3, 32) }])
	})
	it('rejects stale, pre-activation, null, non-finite and future values', () => {
		const result = evaluateThreshold(
			{ ...rule, confirm: false },
			[
				sample(0, 35),
				sample(1, 31),
				sample(18, NaN),
				sample(19, null),
				sample(21, 34),
			],
			minute(20),
		)
		expect(result).toEqual({ phase: 'normal', cursor: minute(0), events: [] })
	})
	it('does not count readings separated by a long gap or interpret silence as recovery', () => {
		const result = evaluateThreshold(
			{ ...rule, phase: 'pending' },
			[sample(20, 32)],
			minute(21),
		)
		expect(result.phase).toBe('pending')
		expect(
			evaluateThreshold({ ...rule, phase: 'active' }, [], minute(25)).phase,
		).toBe('active')
	})
	it('handles a low limit, negative numbers and a recovery between polls', () => {
		const result = evaluateThreshold(
			{ ...rule, direction: 'below', threshold: -2, confirm: false },
			[sample(1, -2), sample(2, -3), sample(3, -1.7), sample(4, -1.5)],
			minute(5),
		)
		expect(result.events.map((event) => event.kind)).toEqual([
			'triggered',
			'recovered',
		])
	})
	it('requires consecutive breaches and resets at the threshold for a zero margin', () => {
		const result = evaluateThreshold(
			{ ...rule, margin: 0 },
			[31, 30, 31, 32, 30].map((v, i) => sample(i + 1, v)),
			minute(6),
		)
		expect(result.events.map((event) => event.time)).toEqual([
			minute(4),
			minute(5),
		])
	})
})

describe('rule input', () => {
	const form = {
		sensorId: 's',
		direction: 'below',
		threshold: '-2.5',
		margin: '0',
	}
	it('accepts signed decimals and drops client-supplied identity and device fields', () => {
		expect(
			ruleInput.parse({
				...form,
				userId: 'other',
				deviceId: 'other',
				confirm: 'on',
			}),
		).toEqual({
			...form,
			threshold: -2.5,
			margin: 0,
			confirm: true,
			email: false,
		})
	})
	it.each([
		{ threshold: '' },
		{ threshold: ' ' },
		{ threshold: 'NaN' },
		{ threshold: '1e500' },
		{ direction: 'eq' },
		{ margin: '-1' },
		{ email: 'someone@example.org' },
	])('rejects %o', (fields) => {
		expect(ruleInput.safeParse({ ...form, ...fields }).success).toBe(false)
	})
})
