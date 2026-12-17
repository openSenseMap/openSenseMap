import {
	and,
	count,
	desc,
	eq,
	inArray,
	isNotNull,
	sql,
	type ExtractTablesWithRelations,
	type SQL,
} from 'drizzle-orm'
import { type PgTransaction } from 'drizzle-orm/pg-core'
import { type PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js'
import {
	type User,
	type Profile,
	profile,
	device,
	measurement,
	sensor,
} from '~/db/schema'
import type * as schema from '~/db/schema'
import { drizzleClient } from '~/db.server'

export async function getProfileByUserId(userId: User['id']) {
	return drizzleClient.query.profile.findFirst({
		where: (profile, { eq }) => eq(profile.userId, userId),
		with: {
			user: {
				with: {
					devices: true,
				},
			},
		},
	})
}

export async function getSettingsProfileByUserId(userId: User['id']) {
	return drizzleClient.query.profile.findFirst({
		where: (profile, { eq }) => eq(profile.userId, userId),
	})
}

export async function getProfileMapPreferencesByUserId(userId: User['id']) {
	return drizzleClient.query.profile.findFirst({
		where: (profile, { eq }) => eq(profile.userId, userId),
		columns: {
			homeLatitude: true,
			homeLongitude: true,
			homeZoom: true,
		},
	})
}

export async function getProfileByUsername(username: string) {
	const userRecord = await drizzleClient.query.user.findFirst({
		where: (u, { eq }) => eq(u.name, username),
	})
	if (!userRecord) return null
	return getProfileByUserId(userRecord.id)
}

export async function getProfileSensorCount(deviceIds: string[]) {
	if (deviceIds.length === 0) return 0
	return drizzleClient.$count(sensor, inArray(sensor.deviceId, deviceIds))
}

export async function getProfileDeviceStats(deviceIds: string[]) {
	if (deviceIds.length === 0) return []

	const latestMeasurement = drizzleClient
		.select({ time: measurement.time })
		.from(measurement)
		.where(
			and(eq(measurement.sensorId, sensor.id), isNotNull(measurement.value)),
		)
		.orderBy(desc(measurement.time))
		.limit(1)
		.as('latest_measurement')

	// Sensor metadata survives raw-data retention, but a backfill can leave
	// it older than the newest reading still in the measurement table.
	const cachedTime = sql`${sensor.lastMeasurement}->>'createdAt'`
	const lastMeasurementAt: SQL<Date | null> = sql`
		max(greatest(
			${latestMeasurement.time},
			case when ${sensor.lastMeasurement}->>'value' is not null
				and pg_input_is_valid(${cachedTime}, 'timestamptz')
			then (${cachedTime})::timestamptz end
		))
	`.mapWith(measurement.time)

	return drizzleClient
		.select({
			id: sensor.deviceId,
			sensorCount: count(),
			lastMeasurementAt,
		})
		.from(sensor)
		.leftJoinLateral(latestMeasurement, sql`true`)
		.where(inArray(sensor.deviceId, deviceIds))
		.groupBy(sensor.deviceId)
}

/**
 * Uses the 1day and 10min aggregate tables to estimate the number of measurements taken by
 * all sensors beloging to a single user.
 * @param userId userId to get the estimated measurement count for
 * @returns A number indicating the approximate number of measurements of a user
 */
export async function getProfileEstimatedMeasurementCount(userId: User['id']) {
	// The daily aggregate gives one row per day with the total number of
	// measurements taken per sensor, so its cheaper to sum up via that.
	// However updates would only occur daily (which can be misleading),
	// so the values from the 10 min aggregates are added.
	const [result] = await drizzleClient.execute<{ count: string }>(sql`
		with user_sensors as (
			select s.id from ${sensor} s
			join ${device} d on d.id = s.device_id
			where d.user_id = ${userId}
		)
		select
			-- 1 day aggregate sum
			(select coalesce(sum(num_vals(m.percentile_1day)), 0)
				from measurement_1day m
				where m.sensor_id in (select id from user_sensors)
				-- 1 day aggregates are kept for 24 months, but we only estimate over 12 months
				-- because thats where we have raw data for
				and time >= now() - interval '12 months'
				and time < time_bucket('1 day', now()))
			-- todays 10min aggregate sum
			+ (select coalesce(sum(num_vals(percentile_10min)), 0)
				from measurement_10min
				where sensor_id in (select id from user_sensors)
				and time >= time_bucket('1 day', now()))
			as count
	`)

	return Number(result?.count ?? 0)
}

export async function updateProfile(
	id: Profile['id'],
	values: {
		displayName: Profile['displayName']
		public: boolean
		homeLatitude?: number | null
		homeLongitude?: number | null
		homeZoom?: number | null
	},
) {
	const updateValues: Partial<Profile> = {
		displayName: values.displayName,
		public: values.public,
	}

	if ('homeLatitude' in values) updateValues.homeLatitude = values.homeLatitude
	if ('homeLongitude' in values)
		updateValues.homeLongitude = values.homeLongitude
	if ('homeZoom' in values) updateValues.homeZoom = values.homeZoom

	const [updatedProfile] = await drizzleClient
		.update(profile)
		.set(updateValues)
		.where(eq(profile.id, id))
		.returning()

	return updatedProfile
}

export async function createProfile(
	userId: User['id'],
	displayName: Profile['displayName'],
) {
	return drizzleClient.transaction((t) =>
		createProfileWithTransaction(t, userId, displayName),
	)
}

export async function createProfileWithTransaction(
	transaction: PgTransaction<
		PostgresJsQueryResultHKT,
		typeof schema,
		ExtractTablesWithRelations<typeof schema>
	>,
	userId: User['id'],
	displayName: Profile['displayName'],
) {
	return transaction.insert(profile).values({
		displayName,
		public: false,
		userId,
	})
}
