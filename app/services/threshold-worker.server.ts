import {
	and,
	asc,
	eq,
	gt,
	gte,
	inArray,
	isNotNull,
	lt,
	lte,
	or,
	sql,
} from 'drizzle-orm'
import { drizzleClient as db } from '~/db.server'
import { eligibleDevice, matchingUnit } from '~/db/models/threshold.server'
import {
	device,
	sensor,
	measurement,
	thresholdRule as rule,
	thresholdEvent as event,
	user,
} from '~/db/schema'
import { evaluateThreshold, freshnessMs } from '~/lib/threshold'
import { sendThresholdEmail } from '~/emails/threshold-alert'

const batchSize = 100
const maxAttempts = 5

// Lock only the rules in this batch. The cursor and event writes commit together.
async function evaluateBatch(after: string, now: Date) {
	return db.transaction(async (tx) => {
		const rules = await tx
			.select({ rule })
			.from(rule)
			.innerJoin(sensor, eq(sensor.id, rule.sensorId))
			.innerJoin(device, eq(device.id, sensor.deviceId))
			.where(
				and(
					gt(rule.id, after),
					eq(rule.enabled, true),
					eligibleDevice(rule.userId),
					matchingUnit,
				),
			)
			.orderBy(asc(rule.id))
			.limit(batchSize)
			.for('update', { of: rule, skipLocked: true })
		if (!rules.length) return null
		const cursors = new Map<string, Date>()
		for (const { rule: r } of rules) {
			const previous = cursors.get(r.sensorId)
			if (!previous || r.cursor < previous) cursors.set(r.sensorId, r.cursor)
		}
		const rows = await tx
			.select({
				sensorId: measurement.sensorId,
				time: measurement.time,
				value: measurement.value,
			})
			.from(measurement)
			.where(
				and(
					isNotNull(measurement.value),
					gte(measurement.time, new Date(now.getTime() - freshnessMs)),
					lte(measurement.time, now),
					or(
						...Array.from(cursors, ([id, cursor]) =>
							and(eq(measurement.sensorId, id), gt(measurement.time, cursor)),
						),
					),
				),
			)
			.orderBy(asc(measurement.time), asc(measurement.sensorId))
			.limit(5000)
		const bySensor = new Map<string, typeof rows>()
		for (const row of rows) {
			const group = bySensor.get(row.sensorId) ?? []
			group.push(row)
			bySensor.set(row.sensorId, group)
		}
		for (const { rule: r } of rules) {
			const { phase, cursor, events } = evaluateThreshold(
				r,
				bySensor.get(r.sensorId) ?? [],
				now,
			)
			if (cursor === r.cursor) continue
			await tx.update(rule).set({ phase, cursor }).where(eq(rule.id, r.id))
			if (events.length) {
				// Keep all transitions in the inbox. Email only the latest breach in a burst.
				const lastTrigger = events
					.slice()
					.reverse()
					.find((item) => item.kind === 'triggered')
				await tx
					.insert(event)
					.values(
						events.map((item) => ({
							...item,
							ruleId: r.id,
							direction: r.direction,
							threshold: r.threshold,
							unit: r.unit,
							emailDue:
								r.email &&
								item === lastTrigger &&
								process.env.DISABLE_MAILING !== 'true'
									? now
									: null,
						})),
					)
					.onConflictDoNothing()
			}
		}
		return rules.length === batchSize ? rules.at(-1)!.rule.id : null
	})
}

// Reserve deliveries before SMTP. If the process stops, a later pass can retry.
async function claimEmails(now: Date) {
	return db.transaction(async (tx) => {
		const rows = await tx
			.select({
				id: event.id,
				userId: user.id,
				email: user.email,
				language: user.language,
				time: event.time,
				value: event.value,
				unit: event.unit,
				direction: event.direction,
				threshold: event.threshold,
				name: device.name,
				title: sensor.title,
				deviceId: device.id,
				sensorId: sensor.id,
			})
			.from(event)
			.innerJoin(rule, eq(rule.id, event.ruleId))
			.innerJoin(user, eq(user.id, rule.userId))
			.innerJoin(sensor, eq(sensor.id, rule.sensorId))
			.innerJoin(device, eq(device.id, sensor.deviceId))
			.where(
				and(
					lte(event.emailDue, now),
					lt(event.emailAttempts, maxAttempts),
					eq(user.emailIsConfirmed, true),
					eq(rule.enabled, true),
					eq(rule.email, true),
					matchingUnit,
					eligibleDevice(rule.userId),
					gte(event.time, new Date(now.getTime() - 3_600_000)),
				),
			)
			.orderBy(event.emailDue, event.id)
			.limit(batchSize)
			.for('update', { of: event, skipLocked: true })
		if (rows.length) {
			await tx
				.update(event)
				.set({
					emailAttempts: sql`${event.emailAttempts}+1`,
					emailDue: new Date(now.getTime() + 5 * 60_000),
				})
				.where(
					inArray(
						event.id,
						rows.map((row) => row.id),
					),
				)
		}
		return rows
	})
}

export async function runThresholdWorker(now = new Date()) {
	let after: string | null = ''
	do {
		after = await evaluateBatch(after, now)
	} while (after)
	if (process.env.DISABLE_MAILING === 'true') return
	const emails = await claimEmails(now)
	const groups = new Map<string, typeof emails>()
	for (const item of emails) {
		const group = groups.get(item.userId) ?? []
		group.push(item)
		groups.set(item.userId, group)
	}
	for (const group of groups.values()) {
		try {
			await sendThresholdEmail(group[0].email, group[0].language, group)
			await db
				.update(event)
				.set({ emailedAt: new Date(), emailDue: null })
				.where(
					inArray(
						event.id,
						group.map((row) => row.id),
					),
				)
		} catch {
			console.error(
				'Threshold email delivery failed. The worker will retry eligible events.',
			)
		}
	}
}
