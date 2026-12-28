import { point } from '@turf/helpers'
import {
	eq,
	sql,
	desc,
	ilike,
	inArray,
	arrayContains,
	and,
	between,
	isNull,
	type ExtractTablesWithRelations,
	isNotNull,
	type SQL,
	gte,
	lt,
	exists,
} from 'drizzle-orm'
import { alias, type PgTransaction } from 'drizzle-orm/pg-core'
import { type PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js'
import { type Point } from 'geojson'
import {
	device,
	deviceToLocation,
	location,
	measurement,
	sensor,
	user,
	type Device,
	type Sensor,
} from '~/db/schema'
import type * as schema from '~/db/schema/index'
import { drizzleClient } from '~/db.server'
import BaseNewDeviceEmail, {
	messages as BaseNewDeviceMessages,
} from '~/emails/base-new-device'
import { messages as NewLufdatenDeviceMessages } from '~/emails/new-device-luftdaten'
import { messages as NewSenseboxDeviceMessages } from '~/emails/new-device-sensebox'
import { createDeviceApiKey } from '~/lib/jwt'
import { sendMail } from '~/lib/mail.server'
import {
	getSensorsForModel,
	getSensorTemplateValidationError,
} from '~/lib/model-definitions'
import { deleteDeviceImage } from '~/lib/s3.server'
import { prepareSensorDefinitionEdit } from '~/lib/sensor-routing'
import { logServerWarning } from '~/lib/sentry.server'
import {
	createOrReusePrivateDeviceSchemaVersionFromUpload,
	getVisibleDeviceSchemaVersionForCreation,
} from './device-schema.server'
import { calculatedDeviceHeightAboveSeaLevel } from './device-height'
import { toGeoJsonPosition } from '~/lib/location'

const BASE_DEVICE_COLUMNS = {
	id: true,
	name: true,
	description: true,
	image: true,
	website: true,
	link: true,
	tags: true,
	exposure: true,
	model: true,
	latitude: true,
	longitude: true,
	heightAboveGround: true,
	terrainElevation: true,
	terrainElevationDataset: true,
	status: true,
	createdAt: true,
	updatedAt: true,
	archivedAt: true,
	orphanedAt: true,
	expiresAt: true,
	useAuth: true,
	apiKey: true,
	sensorWikiModel: true,
	public: true,
	userId: true,
	deviceSchemaVersionId: true,
} as const

const DEVICE_COLUMNS_WITH_SENSORS = {
	...BASE_DEVICE_COLUMNS,
	heightAboveGround: false,
	terrainElevation: false,
	terrainElevationDataset: false,
} as const

export class DeviceUpdateError extends Error {
	constructor(
		message: string,
		public statusCode: number = 400,
	) {
		super(message)
		this.name = 'DeviceUpdateError'
	}
}

export class ArchivedDeviceError extends Error {
	constructor(deviceId?: string) {
		super(
			deviceId
				? `Device ${deviceId} is archived and read-only`
				: 'Archived devices are read-only',
		)
		this.name = 'ArchivedDeviceError'
	}
}

export function assertDeviceIsMutable(
	device: Pick<Device, 'id' | 'archivedAt'>,
) {
	if (device.archivedAt) {
		throw new ArchivedDeviceError(device.id)
	}
}

export function getDevice({
	id,
	locationLimit,
}: Pick<Device, 'id'> & {
	locationLimit?: number
}) {
	return drizzleClient.query.device.findFirst({
		where: (device, { eq }) => eq(device.id, id),
		columns: BASE_DEVICE_COLUMNS,
		with: {
			user: {
				columns: {
					id: true,
				},
			},
			logEntries: {
				where: (entry, { eq }) => eq(entry.public, true),
				orderBy: (entry, { desc }) => [desc(entry.createdAt)],
				columns: {
					id: true,
					content: true,
					createdAt: true,
					public: true,
					deviceId: true,
				},
			},
			locations: {
				...(locationLimit === undefined
					? {}
					: { orderBy: desc(deviceToLocation.time), limit: locationLimit }),
				// https://github.com/drizzle-team/drizzle-orm/pull/2778
				// with: {
				//   geometry: true
				// },
				columns: {
					// time: true,
				},
				extras: {
					time: sql<Date>`time`.as('time'),
				},
				with: {
					geometry: {
						columns: {},
						extras: {
							x: sql<number>`ST_X(${location.location})`.as('x'),
							y: sql<number>`ST_Y(${location.location})`.as('y'),
						},
					},
				},
			},
			sensors: true,
		},
	})
}

export function getChartDevice({ id }: Pick<Device, 'id'>) {
	return drizzleClient.query.device.findFirst({
		where: (device, { eq }) => eq(device.id, id),
		columns: {
			id: true,
			exposure: true,
			latitude: true,
			longitude: true,
			heightAboveGround: true,
			terrainElevation: true,
		},
	})
}

export type DeviceForMeasurementWrite = Awaited<
	ReturnType<typeof getDeviceForMeasurementWrite>
>

export type DeviceForSingleMeasurementWrite = Awaited<
	ReturnType<typeof getDeviceForSingleMeasurementWrite>
>

export function getDeviceForMeasurementWrite({ id }: Pick<Device, 'id'>) {
	return drizzleClient.query.device.findFirst({
		where: (device, { eq }) => eq(device.id, id),
		columns: {
			id: true,
			archivedAt: true,
			useAuth: true,
			apiKey: true,
		},
		with: {
			sensors: {
				columns: {
					id: true,
					title: true,
					sensorType: true,
					data: true,
				},
			},
		},
	})
}

export async function getDeviceForSingleMeasurementWrite({
	id,
	sensorId,
}: Pick<Device, 'id'> & { sensorId: string }) {
	const prepared = drizzleClient
		.select({
			id: device.id,
			archivedAt: device.archivedAt,
			useAuth: device.useAuth,
			apiKey: device.apiKey,
			sensorId: sensor.id,
		})
		.from(device)
		.leftJoin(
			sensor,
			and(
				eq(sensor.deviceId, device.id),
				eq(sensor.id, sql.placeholder('sensorId')),
			),
		)
		.where(eq(device.id, sql.placeholder('deviceId')))
		.limit(1)
		.prepare('getDeviceForSingleMeasurementWrite')

	const [row] = await prepared.execute({ deviceId: id, sensorId: sensorId })

	if (!row) return undefined

	return {
		id: row.id,
		archivedAt: row.archivedAt,
		useAuth: row.useAuth,
		apiKey: row.apiKey,
		sensors: row.sensorId ? [{ id: row.sensorId }] : [],
	}
}

export function getUserDevice({ id, userId }: Pick<Device, 'id' | 'userId'>) {
	return drizzleClient.query.device.findFirst({
		where: (d, { and, eq }) => and(eq(d.id, id), eq(d.userId, userId)),
		columns: {
			id: true,
			name: true,
			description: true,
			exposure: true,
			image: true,
			tags: true,
			website: true,
			updatedAt: true,
			latitude: true,
			longitude: true,
			userId: true,
		},
	})
}

export function getLocations(
	{ id }: Pick<Device, 'id'>,
	fromDate: Date,
	toDate: Date,
) {
	return drizzleClient
		.select({
			time: deviceToLocation.time,
			x: sql<number>`ST_X(${location.location})`.as('x'),
			y: sql<number>`ST_Y(${location.location})`.as('y'),
		})
		.from(location)
		.innerJoin(deviceToLocation, eq(deviceToLocation.locationId, location.id))
		.where(
			and(
				eq(deviceToLocation.deviceId, id),
				between(deviceToLocation.time, fromDate, toDate),
			),
		)
		.orderBy(desc(deviceToLocation.time))
}

export async function getDeviceLocations({ id }: Pick<Device, 'id'>) {
	const locations = await drizzleClient
		.select({
			time: deviceToLocation.time,
			x: sql<number>`ST_X(${location.location})`.as('x'),
			y: sql<number>`ST_Y(${location.location})`.as('y'),
		})
		.from(location)
		.innerJoin(deviceToLocation, eq(deviceToLocation.locationId, location.id))
		.where(eq(deviceToLocation.deviceId, id))
		.orderBy(desc(deviceToLocation.time))

	return locations.map(({ time, x, y }) => ({
		time,
		geometry: { x, y },
	}))
}
export function getDeviceWithoutSensors({ id }: Pick<Device, 'id'>) {
	return drizzleClient.query.device.findFirst({
		where: (device, { eq }) => eq(device.id, id),
		columns: {
			id: true,
			name: true,
			description: true,
			exposure: true,
			image: true,
			tags: true,
			website: true,
			updatedAt: true,
			latitude: true,
			longitude: true,
			heightAboveGround: true,
			userId: true,
			useAuth: true,
			model: true,
			apiKey: true,
			deviceSchemaVersionId: true,
		},
	})
}

export async function detachDeviceSchema({
	id,
	userId,
}: Pick<Device, 'id' | 'userId'>) {
	const [existingDevice] = await drizzleClient
		.select()
		.from(device)
		.where(and(eq(device.id, id), eq(device.userId, userId)))
		.limit(1)

	if (!existingDevice) {
		throw new DeviceUpdateError(`Device ${id} not found`, 404)
	}

	assertDeviceIsMutable(existingDevice)

	const tags = (existingDevice.tags ?? []).filter(
		(tag) => !tag.startsWith('schema:'),
	)

	const [updatedDevice] = await drizzleClient
		.update(device)
		.set({
			tags,
			deviceSchemaVersionId: null,
			updatedAt: sql`NOW()`,
		})
		.where(and(eq(device.id, id), eq(device.userId, userId)))
		.returning()

	if (!updatedDevice) {
		throw new DeviceUpdateError(`Device ${id} not found`, 404)
	}

	return updatedDevice
}

export type DeviceWithoutSensors = Awaited<
	ReturnType<typeof getDeviceWithoutSensors>
>

export function getDeviceLocationForEdit({ id }: Pick<Device, 'id'>) {
	return drizzleClient.query.device.findFirst({
		where: (device, { eq }) => eq(device.id, id),
		columns: {
			id: true,
			latitude: true,
			longitude: true,
			heightAboveGround: true,
			terrainElevation: true,
			terrainElevationDataset: true,
			userId: true,
		},
	})
}

export async function updateDeviceLocation({
	id,
	latitude,
	longitude,
	heightAboveGround,
	terrainElevation,
	terrainElevationDataset,
}: Pick<
	Device,
	| 'id'
	| 'latitude'
	| 'longitude'
	| 'heightAboveGround'
	| 'terrainElevation'
	| 'terrainElevationDataset'
>) {
	const [existingDevice] = await drizzleClient
		.select({ id: device.id, archivedAt: device.archivedAt })
		.from(device)
		.where(eq(device.id, id))
		.limit(1)

	if (!existingDevice) {
		throw new DeviceUpdateError(`Device ${id} not found`, 404)
	}

	assertDeviceIsMutable(existingDevice)

	return drizzleClient
		.update(device)
		.set({
			latitude,
			longitude,
			heightAboveGround,
			terrainElevation,
			terrainElevationDataset,
			updatedAt: sql`NOW()`,
		})
		.where(eq(device.id, id))
}

export type UpdateDeviceArgs = {
	name?: string
	exposure?: string
	grouptag?: string | string[]
	description?: string
	website?: string
	link?: string
	image?: string
	model?: string
	useAuth?: boolean
	location?: {
		lat: number
		lng: number
		heightAboveGround?: number | null
		terrainElevation?: number | null
		terrainElevationDataset?: string | null
	}
	sensors?: SensorUpdateArgs[]
}

type SensorUpdateArgs = {
	_id?: string
	title?: string
	unit?: string
	sensorType?: string
	icon?: string
	deleted?: any
	edited?: any
	new?: any
}

export async function updateDevice(
	deviceId: string,
	args: UpdateDeviceArgs,
): Promise<Device> {
	const result = await drizzleClient.transaction(async (tx) => {
		const [existingDevice] = await tx
			.select()
			.from(device)
			.where(eq(device.id, deviceId))
			.limit(1)

		if (!existingDevice) {
			throw new DeviceUpdateError(`Device ${deviceId} not found`, 404)
		}

		assertDeviceIsMutable(existingDevice)

		const setColumns: Record<string, any> = {}
		const updatableFields: (keyof UpdateDeviceArgs)[] = [
			'name',
			'exposure',
			'description',
			'website',
			'image',
			'model',
			'useAuth',
			'link',
		]

		for (const field of updatableFields) {
			if (args[field] !== undefined) {
				if (
					(field === 'description' || field === 'link' || field === 'image') &&
					args[field] === ''
				) {
					setColumns[field] = null
				} else {
					setColumns[field] = args[field]
				}
			}
		}

		if ('grouptag' in args) {
			if (Array.isArray(args.grouptag)) {
				setColumns['tags'] = args.grouptag.length === 0 ? null : args.grouptag
			} else if (args.grouptag != null) {
				setColumns['tags'] = args.grouptag === '' ? null : [args.grouptag]
			} else {
				setColumns['tags'] = null
			}
		}

		if (args.location) {
			const {
				lat,
				lng,
				heightAboveGround,
				terrainElevation,
				terrainElevationDataset,
			} = args.location
			const pointWKT = `POINT(${lng} ${lat})`

			const [existingLocation] = await tx
				.select()
				.from(location)
				.where(sql`ST_Equals(location, ST_GeomFromText(${pointWKT}, 4326))`)
				.limit(1)

			let locationId: bigint

			if (existingLocation) {
				locationId = existingLocation.id
			} else {
				const [newLocation] = await tx
					.insert(location)
					.values({
						location: sql`ST_GeomFromText(${pointWKT}, 4326)`,
					})
					.returning()

				if (!newLocation) {
					throw new Error('Failed to create location')
				}

				locationId = newLocation.id
			}

			await tx
				.insert(deviceToLocation)
				.values({
					deviceId,
					locationId,
					time: sql`NOW()`,
				})
				.onConflictDoNothing()

			setColumns['latitude'] = lat
			setColumns['longitude'] = lng
			if (heightAboveGround !== undefined) {
				setColumns['heightAboveGround'] = heightAboveGround
			}
			if (terrainElevation !== undefined) {
				setColumns['terrainElevation'] = terrainElevation
				setColumns['terrainElevationDataset'] =
					terrainElevation === null ? null : (terrainElevationDataset ?? null)
			} else if (terrainElevationDataset !== undefined) {
				setColumns['terrainElevationDataset'] = terrainElevationDataset
			}
		}

		let updatedDevice = existingDevice

		if (Object.keys(setColumns).length > 0) {
			;[updatedDevice] = await tx
				.update(device)
				.set({ ...setColumns, updatedAt: sql`NOW()` })
				.where(eq(device.id, deviceId))
				.returning()

			if (!updatedDevice) {
				throw new DeviceUpdateError(`Device ${deviceId} not found`, 404)
			}
		}

		if (args.sensors?.length) {
			const existingSensors = await tx
				.select()
				.from(sensor)
				.where(eq(sensor.deviceId, deviceId))

			const sensorsToDelete = args.sensors.filter(
				(s) => 'deleted' in s && s._id,
			)
			const remainingSensorCount =
				existingSensors.length - sensorsToDelete.length

			if (sensorsToDelete.length > 0 && remainingSensorCount < 1) {
				throw new DeviceUpdateError(
					'Unable to delete sensor(s). A box needs at least one sensor.',
				)
			}

			let nextSensorOrder =
				Math.max(...existingSensors.map((sensor) => sensor.order ?? -1)) + 1

			for (const s of args.sensors) {
				const hasDeleted = 'deleted' in s
				const hasEdited = 'edited' in s
				const hasNew = 'new' in s

				if (!hasDeleted && !hasEdited && !hasNew) continue

				if (hasDeleted) {
					if (!s._id) {
						throw new DeviceUpdateError('Sensor deletion requires _id')
					}

					const sensorExists = existingSensors.some(
						(existing) => existing.id === s._id,
					)

					if (!sensorExists) {
						throw new DeviceUpdateError(
							`Sensor with id ${s._id} not found for deletion.`,
						)
					}

					await tx.delete(sensor).where(eq(sensor.id, s._id))
				} else if (hasEdited && hasNew) {
					if (!s.title || !s.unit || !s.sensorType) {
						throw new DeviceUpdateError(
							'New sensor requires title, unit, and sensorType',
						)
					}

					await tx.insert(sensor).values({
						title: s.title,
						unit: s.unit,
						sensorType: s.sensorType,
						icon: s.icon,
						deviceId,
						order: nextSensorOrder,
					})
					nextSensorOrder += 1
				} else if (hasEdited && s._id) {
					const existingSensor = existingSensors.find(
						(existing) => existing.id === s._id,
					)

					if (!existingSensor) {
						throw new DeviceUpdateError(
							`Sensor with id ${s._id} not found for editing.`,
						)
					}

					if (!s.title || !s.unit || !s.sensorType) {
						throw new DeviceUpdateError(
							'Editing sensor requires all properties: _id, title, unit, sensorType, icon',
						)
					}

					const routingEdit = prepareSensorDefinitionEdit(
						existingDevice.model,
						existingSensor,
						{ unit: s.unit, sensorType: s.sensorType },
					)
					if (!routingEdit.success) {
						throw new DeviceUpdateError(routingEdit.message)
					}

					await tx
						.update(sensor)
						.set({
							title: s.title,
							unit: s.unit,
							sensorType: s.sensorType,
							icon: s.icon,
							data: routingEdit.data,
							updatedAt: sql`NOW()`,
						})
						.where(eq(sensor.id, s._id))
				}
			}
		}

		if (args.useAuth === true && !updatedDevice.apiKey) {
			await addOrReplaceDeviceApiKey(updatedDevice, tx)
		}

		return updatedDevice
	})

	return result
}

export async function updateDeviceImageIfUnchanged({
	id,
	userId,
	expectedImage,
	image,
}: Pick<Device, 'id' | 'userId'> & {
	expectedImage: Device['image']
	image: Device['image']
}) {
	const imageHasNotChanged = expectedImage
		? eq(device.image, expectedImage)
		: isNull(device.image)

	const [updatedDevice] = await drizzleClient
		.update(device)
		.set({ image, updatedAt: sql`NOW()` })
		.where(
			and(
				eq(device.id, id),
				eq(device.userId, userId),
				isNull(device.archivedAt),
				imageHasNotChanged,
			),
		)
		.returning()

	return updatedDevice
}

export async function deleteDevice({ id }: Pick<Device, 'id'>) {
	const [deletedDevice] = await drizzleClient
		.delete(device)
		.where(eq(device.id, id))
		.returning({ id: device.id, image: device.image })

	if (!deletedDevice) return false

	if (deletedDevice.image) {
		try {
			await deleteDeviceImage(deletedDevice.image)
		} catch (error) {
			logServerWarning('Failed to delete image for deleted device', error, {
				'device.id': deletedDevice.id,
			})
		}
	}

	return true
}

export function getUserDevices(userId: Device['userId']) {
	return drizzleClient.query.device.findMany({
		where: (device, { eq }) => eq(device.userId, userId),
		columns: DEVICE_COLUMNS_WITH_SENSORS,
		extras: {
			heightAboveSeaLevel: calculatedDeviceHeightAboveSeaLevel().as(
				'height_above_sea_level',
			),
		},
		with: {
			sensors: true,
		},
	})
}

export function getUserDeviceLocations(userId: Device['userId']) {
	return drizzleClient.query.device.findMany({
		where: (device, { and, eq, isNull }) =>
			and(eq(device.userId, userId), isNull(device.archivedAt)),
		columns: {
			id: true,
			latitude: true,
			longitude: true,
		},
	})
}

export function getUserDeviceIds(userId: Device['userId']) {
	return drizzleClient.query.device
		.findMany({
			where: (device, { eq }) => eq(device.userId, userId),
			columns: { id: true },
		})
		.then((d) => d.map((d) => d.id))
}

type DevicesFormat = 'json' | 'geojson'

type DeviceMapProperties = Pick<
	Device,
	'id' | 'name' | 'latitude' | 'longitude' | 'exposure' | 'tags'
> & {
	heightAboveSeaLevel: number | null
	status: Device['status']
}

type DeviceListItem = DeviceMapProperties & Pick<Device, 'createdAt'>

// Extract the cached ISO timestamp from sensor.lastMeasurement JSON as a
// PostgreSQL timestamp so it can be compared and aggregated in SQL.
const cachedLastMeasurementAt = sql<Date | null>`
	(${sensor.lastMeasurement}->>'createdAt')::timestamptz
`

const deriveDeviceStatus = (lastMeasurementAt: SQL | SQL.Aliased) => sql<
	Device['status']
>`
	CASE
		WHEN ${lastMeasurementAt} > now() - interval '7 days' THEN 'active'::status
		WHEN ${lastMeasurementAt} > now() - interval '30 days' THEN 'inactive'::status
		ELSE 'old'::status
	END
`

export async function getDevices(format: 'json'): Promise<DeviceListItem[]>
export async function getDevices(
	format: 'geojson',
): Promise<GeoJSON.FeatureCollection<Point, DeviceMapProperties>>
export async function getDevices(
	format?: DevicesFormat,
): Promise<
	DeviceListItem[] | GeoJSON.FeatureCollection<Point, DeviceMapProperties>
>

export async function getDevices(format: DevicesFormat = 'json') {
	const latestMeasurementPerSensor = drizzleClient
		.select({
			deviceId: sensor.deviceId,
			latestMeasurementAt: sql<Date | null>`max(${cachedLastMeasurementAt})`.as(
				'latest_measurement_at',
			),
		})
		.from(sensor)
		.groupBy(sensor.deviceId)
		.as('latest_measurement_per_sensor')

	const prepared = drizzleClient
		.select({
			device: {
				id: device.id,
				name: device.name,
				latitude: device.latitude,
				longitude: device.longitude,
				heightAboveSeaLevel: calculatedDeviceHeightAboveSeaLevel(),
				exposure: device.exposure,
				createdAt: device.createdAt,
				tags: device.tags,
			},
			status: deriveDeviceStatus(
				latestMeasurementPerSensor.latestMeasurementAt,
			),
		})
		.from(device)
		.leftJoin(
			latestMeasurementPerSensor,
			eq(latestMeasurementPerSensor.deviceId, device.id),
		)
		.where(isNull(device.archivedAt))
		.prepare('getDevices')

	const rows = await prepared.execute()
	const devices = rows.map((row) => ({
		...row.device,
		status: row.status,
	}))

	if (format === 'geojson') {
		const geojson: GeoJSON.FeatureCollection<Point> = {
			type: 'FeatureCollection',
			features: [],
		}

		for (const device of devices) {
			const coordinates = toGeoJsonPosition(
				device.longitude,
				device.latitude,
				device.heightAboveSeaLevel,
			)
			const feature = point(coordinates, device)
			geojson.features.push(feature)
		}

		return geojson
	}

	return devices
}

export async function getArchivedDevices() {
	const devices = await drizzleClient.query.device.findMany({
		where: (device) => isNotNull(device.archivedAt),
		columns: {
			id: true,
			name: true,
			latitude: true,
			longitude: true,
			exposure: true,
			status: true,
			createdAt: true,
			tags: true,
			archivedAt: true,
		},
		extras: {
			heightAboveSeaLevel: calculatedDeviceHeightAboveSeaLevel().as(
				'height_above_sea_level',
			),
		},
	})
	return devices
}

export type MeasurementTimeRange = {
	from: Date
	to: Date
}

export async function getDevicesWithSensors(options?: {
	measurementTimeRange?: MeasurementTimeRange
}) {
	// exclude archived devices always
	const conditions: SQL[] = [isNull(device.archivedAt)]

	if (options?.measurementTimeRange) {
		const sFilter = alias(sensor, 's_filter')
		const mFilter = alias(measurement, 'm_filter')

		const measurementsExistForDevice = drizzleClient
			.select({ one: sql`1` })
			.from(sFilter)
			.innerJoin(mFilter, eq(mFilter.sensorId, sFilter.id))
			.where(
				and(
					eq(sFilter.deviceId, device.id),
					gte(mFilter.time, options.measurementTimeRange.from),
					lt(mFilter.time, options.measurementTimeRange.to),
				),
			)

		conditions.push(exists(measurementsExistForDevice))
	}

	const rows = await drizzleClient
		.select({
			device: {
				id: device.id,
				name: device.name,
				latitude: device.latitude,
				longitude: device.longitude,
				heightAboveSeaLevel: calculatedDeviceHeightAboveSeaLevel(),
				exposure: device.exposure,
				tags: device.tags,
			},
			// Keep one result row per sensor, but calculate the newest cached sensor
			// measurement across the device and derive the same status on every row.
			status: deriveDeviceStatus(
				sql`max(${cachedLastMeasurementAt}) over (partition by ${device.id})`,
			),
			sensor: {
				id: sensor.id,
				title: sensor.title,
				unit: sensor.unit,
				sensorType: sensor.sensorType,
				sensorWikiPhenomenon: sensor.sensorWikiPhenomenon,
				lastMeasurement: sensor.lastMeasurement,
			},
		})
		.from(device)
		.leftJoin(sensor, eq(sensor.deviceId, device.id))
		.where(and(...conditions))

	const geojson: GeoJSON.FeatureCollection<Point, any> = {
		type: 'FeatureCollection',
		features: [],
	}

	type PartialSensor = Pick<
		Sensor,
		| 'id'
		| 'title'
		| 'unit'
		| 'sensorType'
		| 'sensorWikiPhenomenon'
		| 'lastMeasurement'
	>

	const deviceMap = new Map<
		string,
		{ device: DeviceMapProperties & { sensors: PartialSensor[] } }
	>()

	const resultArray: Array<{
		device: DeviceMapProperties & { sensors: PartialSensor[] }
	}> = rows.reduce(
		(acc, row) => {
			const currentDevice = { ...row.device, status: row.status }
			const currentSensor = row.sensor

			if (!deviceMap.has(currentDevice.id)) {
				const newDevice = {
					device: {
						...currentDevice,
						sensors: currentSensor ? [currentSensor] : [],
					},
				}

				deviceMap.set(currentDevice.id, newDevice)
				acc.push(newDevice)
			} else if (currentSensor) {
				deviceMap.get(currentDevice.id)!.device.sensors.push(currentSensor)
			}

			return acc
		},
		[] as Array<{
			device: DeviceMapProperties & { sensors: PartialSensor[] }
		}>,
	)

	for (const result of resultArray) {
		const coordinates = toGeoJsonPosition(
			result.device.longitude,
			result.device.latitude,
			result.device.heightAboveSeaLevel,
		)
		const feature = point(coordinates, result.device)
		geojson.features.push(feature)
	}

	return geojson
}

interface BuildWhereClauseOptions {
	name?: string
	phenomenon?: string
	fromDate?: string | Date
	toDate?: string | Date
	bbox?: {
		coordinates: (number | undefined)[][][]
	}
	near?: [number, number] // [lat, lng]
	maxDistance?: number
	grouptag?: string[]
	exposure?: NonNullable<Device['exposure']>[]
	model?: string[]
}

export interface FindDevicesOptions extends BuildWhereClauseOptions {
	minimal?: string | boolean
	full?: boolean
	limit?: number
	format?: 'json' | 'geojson'
}

interface WhereClauseResult {
	includeColumns: Record<string, any>
	whereClause: any[]
}

const buildWhereClause = function buildWhereClause(
	opts: BuildWhereClauseOptions = {},
): WhereClauseResult {
	const {
		name,
		phenomenon,
		fromDate,
		toDate,
		bbox,
		near,
		maxDistance,
		grouptag,
		exposure,
	} = opts
	const clause = []
	const columns = {}

	if (name) {
		clause.push(ilike(device.name, `%${name}%`))
	}

	if (phenomenon) {
		// @ts-ignore
		columns['sensors'] = {
			// @ts-ignore
			where: (sensor, { ilike }) =>
				// @ts-ignore
				ilike(sensorTable['title'], `%${phenomenon}%`),
		}
	}

	if (exposure?.length) {
		clause.push(inArray(device.exposure, exposure))
	}

	if (grouptag) {
		clause.push(arrayContains(device.tags, grouptag))
	}

	// https://orm.drizzle.team/learn/guides/postgis-geometry-point
	if (bbox && bbox.coordinates[0]) {
		const [latSW, lngSW] = bbox.coordinates[0][0]
		const [latNE, lngNE] = bbox.coordinates[0][2]
		clause.push(
			sql`ST_Contains(
			ST_MakeEnvelope(${lngSW}, ${latSW}, ${lngNE}, ${latNE}, 4326),
			ST_SetSRID(ST_MakePoint(${device.longitude}, ${device.latitude}), 4326)
		  )`,
		)
	}

	if (near && maxDistance !== undefined) {
		clause.push(
			sql`ST_DWithin(
			ST_SetSRID(ST_MakePoint(${device.longitude}, ${device.latitude}), 4326)::geography,
			ST_SetSRID(ST_MakePoint(${near[1]}, ${near[0]}), 4326)::geography,
			${maxDistance}
		)`,
		)
	}

	if (phenomenon && (fromDate || toDate)) {
		// @ts-ignore
		columns['sensors'] = {
			include: {
				measurements: {
					where: (measurement: any) => {
						const conditions = []

						if (fromDate && toDate) {
							conditions.push(
								sql`${measurement.createdAt} BETWEEN ${fromDate} AND ${toDate}`,
							)
						} else if (fromDate) {
							conditions.push(sql`${measurement.createdAt} >= ${fromDate}`)
						} else if (toDate) {
							conditions.push(sql`${measurement.createdAt} <= ${toDate}`)
						}

						return and(...conditions)
					},
				},
			},
		}
	}

	return {
		includeColumns: columns,
		whereClause: clause,
	}
}

const MINIMAL_COLUMNS = {
	id: true,
	name: true,
	exposure: true,
	longitude: true,
	latitude: true,
}

const DEFAULT_COLUMNS = {
	id: true,
	name: true,
	model: true,
	exposure: true,
	grouptag: true,
	image: true,
	description: true,
	link: true,
	createdAt: true,
	updatedAt: true,
	longitude: true,
	latitude: true,
}

export async function findDevices(
	opts: FindDevicesOptions = {},
	columns: Record<string, any> = {},
	relations: Record<string, any> = {},
) {
	const { minimal, full, limit } = opts
	const { includeColumns, whereClause } = buildWhereClause(opts)
	columns = minimal ? MINIMAL_COLUMNS : { ...DEFAULT_COLUMNS, ...columns }
	relations = {
		...relations,
		...includeColumns,
	}
	const devices = await drizzleClient.query.device.findMany({
		...(Object.keys(columns).length !== 0 && { columns }),
		extras: {
			heightAboveSeaLevel: calculatedDeviceHeightAboveSeaLevel().as(
				'height_above_sea_level',
			),
		},
		with: {
			...relations,
			...(full &&
				!minimal && {
					sensors: {
						...(relations.sensors as object | undefined),
						columns: {
							id: true,
							title: true,
							unit: true,
							sensorType: true,
							icon: true,
							lastMeasurement: true,
						} as const,
					},
				}),
		},
		...(Object.keys(whereClause).length !== 0 && {
			where: (_, { and }) => and(...whereClause),
		}),
		limit,
	})

	return devices
}

type SensorRoutingMetadata = {
	sensorDefinitionId?: string
	deviceSchemaSensorId?: string
}

function buildSensorData(
	data: unknown,
	routingMetadata: SensorRoutingMetadata = {},
): unknown {
	const isRecord =
		Boolean(data) && typeof data === 'object' && !Array.isArray(data)
	if (!isRecord && Object.keys(routingMetadata).length === 0) return data

	const existingData = isRecord
		? Object.fromEntries(
				Object.entries(data as Record<string, unknown>).filter(
					([key]) =>
						key !== 'sensorDefinitionId' && key !== 'deviceSchemaSensorId',
				),
			)
		: {}

	return { ...existingData, ...routingMetadata }
}

export async function createDevice(deviceData: any, userId: string) {
	try {
		const [newDevice, usr] = await drizzleClient.transaction(async (tx) => {
			// Get the user info
			const [u] = await tx
				.select()
				.from(user)
				.where(eq(user.id, userId))
				.limit(1)

			// Determine sensors to use
			let sensorsToAdd = deviceData.sensors
			let storedDeviceSchemaVersion = null
			const isCustomDevice =
				!deviceData.model || deviceData.model?.toLowerCase() === 'custom'
			const hasExplicitSensors =
				Array.isArray(deviceData.sensors) && deviceData.sensors.length > 0
			const usesSensorDefinitions =
				Boolean(deviceData.model) && !isCustomDevice && !hasExplicitSensors

			// If model and sensors are both specified, reject (backwards compatibility)
			if (
				deviceData.model &&
				hasExplicitSensors &&
				deviceData.model.toLowerCase() !== 'custom'
			) {
				throw new Error(
					'Parameters model and sensors cannot be specified at the same time.',
				)
			}

			// If model is specified but sensors are not, get sensors from model layout
			if (deviceData.model && !hasExplicitSensors) {
				const sensorTemplateError = getSensorTemplateValidationError(
					deviceData.model,
					deviceData.sensorTemplates,
				)
				if (sensorTemplateError) throw new Error(sensorTemplateError)

				sensorsToAdd = getSensorsForModel(
					deviceData.model,
					deviceData.sensorTemplates,
				)
			}

			if (isCustomDevice && hasExplicitSensors) {
				sensorsToAdd = deviceData.sensors ?? []
			}

			if (isCustomDevice && deviceData.deviceSchema) {
				storedDeviceSchemaVersion =
					await createOrReusePrivateDeviceSchemaVersionFromUpload(
						tx,
						userId,
						deviceData.deviceSchema,
					)

				sensorsToAdd = storedDeviceSchemaVersion.content.sensors
			}

			if (isCustomDevice && deviceData.deviceSchemaVersionId) {
				storedDeviceSchemaVersion =
					await getVisibleDeviceSchemaVersionForCreation(
						tx,
						userId,
						deviceData.deviceSchemaVersionId,
					)

				if (!storedDeviceSchemaVersion) {
					throw new Error('Device schema version not found.')
				}

				sensorsToAdd = storedDeviceSchemaVersion.content.sensors
			}

			const schemaTags = storedDeviceSchemaVersion?.content.tags ?? []
			const schemaIdentityTag = storedDeviceSchemaVersion
				? `schema:${storedDeviceSchemaVersion.schemaSlug}`
				: null
			const tags = Array.from(
				new Set([
					...(deviceData.tags ?? []),
					...schemaTags,
					...(schemaIdentityTag ? [schemaIdentityTag] : []),
				]),
			)

			// Create the device
			const [createdDevice] = await tx
				.insert(device)
				.values({
					id: deviceData.id,
					useAuth: deviceData.useAuth ?? true,
					model: deviceData.model,
					tags,
					userId: userId,
					name: deviceData.name,
					description: deviceData.description,
					image: deviceData.image,
					link: deviceData.link,
					exposure: deviceData.exposure,
					public: deviceData.public ?? false,
					expiresAt: deviceData.expiresAt
						? new Date(deviceData.expiresAt)
						: null,
					latitude: deviceData.latitude,
					longitude: deviceData.longitude,
					heightAboveGround: deviceData.heightAboveGround ?? null,
					terrainElevation: deviceData.terrainElevation ?? null,
					terrainElevationDataset:
						deviceData.terrainElevation == null
							? null
							: (deviceData.terrainElevationDataset ?? null),
					deviceSchemaVersionId: storedDeviceSchemaVersion?.id,
				})
				.returning()

			if (!createdDevice) {
				throw new Error('Failed to create device.')
			}

			// Add sensors in the same transaction and collect them
			const createdSensors = []
			if (
				sensorsToAdd &&
				Array.isArray(sensorsToAdd) &&
				sensorsToAdd.length > 0
			) {
				for (const [index, sensorData] of sensorsToAdd.entries()) {
					const sensorMetadata = buildSensorData(
						sensorData.data,
						storedDeviceSchemaVersion
							? { deviceSchemaSensorId: sensorData.id }
							: usesSensorDefinitions
								? { sensorDefinitionId: sensorData.id }
								: undefined,
					)

					const [newSensor] = await tx
						.insert(sensor)
						.values({
							title: sensorData.title,
							unit: sensorData.unit,
							sensorType: sensorData.sensorType,
							icon: sensorData.icon,
							sensorWikiType: sensorData.sensorWikiType,
							sensorWikiPhenomenon: sensorData.sensorWikiPhenomenon,
							sensorWikiUnit: sensorData.sensorWikiUnit,
							deviceId: createdDevice.id,
							data: sensorMetadata,
							order: sensorData.order ?? index,
						})
						.returning()

					if (newSensor) {
						createdSensors.push(newSensor)
					}
				}
			}

			let apiKey: string = ''
			if (createdDevice.useAuth) {
				apiKey = (await addOrReplaceDeviceApiKey(createdDevice, tx)).apiKey
			}

			// Return device with sensors
			return [
				{
					...createdDevice,
					sensors: createdSensors,
					apiKey: apiKey,
				},
				u,
			]
		})

		const lng = (usr.language?.split('_')[0] as 'de' | 'en') ?? 'en'
		switch (newDevice.model) {
			case 'luftdaten.info':
			case 'luftdaten_sds011':
			case 'luftdaten_sds011_bme280':
			case 'luftdaten_sds011_bmp180':
			case 'luftdaten_sds011_dht11':
			case 'luftdaten_sds011_dht22':
				await sendMail({
					recipientAddress: usr.email,
					recipientName: usr.name,
					subject: NewLufdatenDeviceMessages[lng].heading,
					body: BaseNewDeviceEmail({
						user: { name: usr.name },
						device: newDevice,
						language: lng,
						content: NewLufdatenDeviceMessages,
					}),
				})
				break
			case 'homeV2Ethernet':
			case 'homeV2Lora':
			case 'homeV2Wifi':
			case 'homeEthernet':
			case 'homeEthernetFeinstaub':
			case 'homeWifi':
			case 'homeWifiFeinstaub':
			case 'senseBox:Edu':
				await sendMail({
					recipientAddress: usr.email,
					recipientName: usr.name,
					subject: NewSenseboxDeviceMessages[lng].heading,
					body: BaseNewDeviceEmail({
						user: { name: usr.name },
						device: newDevice,
						language: lng,
						content: NewSenseboxDeviceMessages,
					}),
				})
				break
			default:
				await sendMail({
					recipientAddress: usr.email,
					recipientName: usr.name,
					subject: BaseNewDeviceMessages[lng].heading,
					body: BaseNewDeviceEmail({
						user: { name: usr.name },
						device: newDevice,
						language: lng,
						content: BaseNewDeviceMessages,
					}),
				})
				break
		}

		return newDevice
	} catch (error) {
		console.error('Error creating device with sensors:', error)
		throw new Error(
			`Failed to create device and its sensors: ${error instanceof Error ? error.message : String(error)}`,
		)
	}
}

// get the 10 latest created (createdAt property) devices with id, name, latitude, and longitude
export async function getLatestDevices() {
	const devices = await drizzleClient
		.select({
			id: device.id,
			name: device.name,
			latitude: device.latitude,
			longitude: device.longitude,
		})
		.from(device)
		.orderBy(desc(device.createdAt))
		.limit(10)

	return devices
}

export async function addOrReplaceDeviceApiKey(
	d: Device,
	tx?: PgTransaction<
		PostgresJsQueryResultHKT,
		typeof schema,
		ExtractTablesWithRelations<typeof schema>
	>,
): Promise<{ apiKey: string }> {
	const { key } = await createDeviceApiKey(d)
	const result = await (tx ?? drizzleClient)
		.update(device)
		.set({ apiKey: key })
		.where(eq(device.id, d.id))
		.returning()

	if (result[0].apiKey === null)
		throw new Error('device api key cannot be null after inserting')

	return { apiKey: result[0].apiKey }
}
