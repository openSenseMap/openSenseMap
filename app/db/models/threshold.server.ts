import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { drizzleClient as db } from '~/db.server'
import {
	device,
	sensor,
	thresholdEvent as event,
	thresholdRule as rule,
	user,
} from '~/db/schema'
import { maxRules, type RuleInput } from '~/lib/threshold'

export function eligibleDevice(userId: string | typeof rule.userId) {
	return and(
		isNull(device.archivedAt),
		or(eq(device.public, true), eq(device.userId, userId)),
	)
}
export const matchingUnit = sql`${rule.unit} is not distinct from ${sensor.unit}`

export async function listRules(userId: string) {
	const rows = await db
		.select({
			id: rule.id,
			sensorId: rule.sensorId,
			threshold: rule.threshold,
			direction: rule.direction,
			margin: rule.margin,
			confirm: rule.confirm,
			email: rule.email,
			enabled: rule.enabled,
			phase: rule.phase,
			cursor: rule.cursor,
			unit: rule.unit,
			deviceId: device.id,
			name: device.name,
			title: sensor.title,
			currentUnit: sensor.unit,
		})
		.from(rule)
		.innerJoin(sensor, eq(sensor.id, rule.sensorId))
		.leftJoin(
			device,
			and(eq(device.id, sensor.deviceId), eligibleDevice(userId)),
		)
		.where(eq(rule.userId, userId))
		.orderBy(device.name, sensor.title)
	return rows.map(({ currentUnit, ...row }) => ({
		...row,
		title: row.deviceId ? row.title : null,
		available: !!row.deviceId && currentUnit === row.unit,
	}))
}

function visibleEvents(userId: string) {
	return and(eq(rule.userId, userId), eligibleDevice(userId))
}
export function listEvents(userId: string) {
	return db
		.select({
			id: event.id,
			kind: event.kind,
			value: event.value,
			unit: event.unit,
			time: event.time,
			threshold: event.threshold,
			direction: event.direction,
			readAt: event.readAt,
			sensorId: sensor.id,
			title: sensor.title,
			deviceId: device.id,
			name: device.name,
		})
		.from(event)
		.innerJoin(rule, eq(rule.id, event.ruleId))
		.innerJoin(sensor, eq(sensor.id, rule.sensorId))
		.innerJoin(device, eq(device.id, sensor.deviceId))
		.where(visibleEvents(userId))
		.orderBy(desc(event.time), desc(event.id))
		.limit(50)
}

export async function unreadCount(userId: string) {
	const [row] = await db
		.select({ total: count() })
		.from(event)
		.innerJoin(rule, eq(rule.id, event.ruleId))
		.innerJoin(sensor, eq(sensor.id, rule.sensorId))
		.innerJoin(device, eq(device.id, sensor.deviceId))
		.where(and(visibleEvents(userId), isNull(event.readAt)))
	return row.total
}

export async function markRead(userId: string, eventId?: string) {
	const owned = db
		.select({ id: rule.id })
		.from(rule)
		.where(eq(rule.userId, userId))
	await db
		.update(event)
		.set({ readAt: new Date() })
		.where(
			and(
				inArray(event.ruleId, owned),
				isNull(event.readAt),
				eventId ? eq(event.id, eventId) : undefined,
			),
		)
}

export async function saveRule(
	userId: string,
	input: RuleInput,
	ruleId?: string,
) {
	return db.transaction(async (tx) => {
		// Serialize the per-account quota check with concurrent creations.
		const [account] = await tx
			.select({ confirmed: user.emailIsConfirmed })
			.from(user)
			.where(eq(user.id, userId))
			.for('update')
		if (!account || (input.email && !account.confirmed))
			return 'unconfirmed' as const
		const [target] = await tx
			.select({ unit: sensor.unit })
			.from(sensor)
			.innerJoin(device, eq(device.id, sensor.deviceId))
			.where(and(eq(sensor.id, input.sensorId), eligibleDevice(userId)))
		if (!target) return 'unavailable' as const
		if (ruleId) {
			const [updated] = await tx
				.update(rule)
				.set({
					...input,
					unit: target.unit,
					phase: 'normal',
					cursor: new Date(),
				})
				.where(
					and(
						eq(rule.id, ruleId),
						eq(rule.userId, userId),
						eq(rule.sensorId, input.sensorId),
					),
				)
				.returning({ id: rule.id })
			if (!updated) return 'unavailable' as const
			await tx
				.update(event)
				.set({ emailDue: null })
				.where(eq(event.ruleId, ruleId))
		} else {
			const [row] = await tx
				.select({ total: count() })
				.from(rule)
				.where(eq(rule.userId, userId))
			if (row.total >= maxRules) return 'limit' as const
			const [created] = await tx
				.insert(rule)
				.values({ ...input, userId, unit: target.unit })
				.onConflictDoNothing()
				.returning({ id: rule.id })
			if (!created) return 'duplicate' as const
		}
		return null
	})
}

export async function manageRule(
	userId: string,
	id: string,
	intent: 'delete' | 'pause' | 'resume',
) {
	const owned = and(eq(rule.userId, userId), eq(rule.id, id))
	if (intent === 'delete') {
		await db.delete(rule).where(owned)
		return
	}
	await db.transaction(async (tx) => {
		const [updated] = await tx
			.update(rule)
			.set({
				enabled: intent === 'resume',
				cursor: new Date(),
				phase: 'normal',
			})
			.where(owned)
			.returning({ id: rule.id })
		if (updated)
			await tx.update(event).set({ emailDue: null }).where(eq(event.ruleId, id))
	})
}
