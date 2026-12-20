import { featureCollection, polygon } from '@turf/helpers'
import { setImmediate } from 'node:timers/promises'
import { type IdwRow } from '~/db/models/measurement.statistics.server'
import { type IdwQuery } from '~/lib/api-schemas/statistics'
import { StandardResponse } from '~/lib/responses'
import { centroid, distanceKm, type planGrid } from './idw-grid.server'

type Site = { lon: number; lat: number; distance: number }
type Observation = { site: Site; mean: number; sensors: string[] }

function estimate(samples: Observation[], q: IdwQuery) {
	const sensors = new Set<string>()
	let nearest = Infinity
	let exact: number | null = null
	for (const { site, mean, sensors: ids } of samples) {
		if (site.distance > (q.maxDistance ?? Infinity)) continue
		for (const id of ids) sensors.add(id)
		nearest = Math.min(nearest, site.distance)
		if (site.distance < 1e-9) exact = mean
	}
	if (sensors.size < q.minSensors) return null
	if (exact !== null) return exact
	let sum = 0,
		weights = 0
	for (const { site, mean } of samples) {
		if (site.distance > (q.maxDistance ?? Infinity)) continue
		// Scaling by the nearest distance keeps weights <= 1 even at high powers.
		const w = (nearest / site.distance) ** q.power
		sum += mean * w
		weights += w
	}
	return sum / weights
}

export async function interpolate(
	q: IdwQuery,
	grid: ReturnType<typeof planGrid>,
	rows: IdwRow[],
	signal: AbortSignal,
) {
	if (!rows.length)
		throw StandardResponse.notFound(
			'No measurements in this area and time range.',
		)
	if (rows.length * grid.count > 1_000_000)
		throw StandardResponse.unprocessableContent(
			'Too many sensor and cell combinations. Increase cellWidth or reduce the area or number of steps.',
		)
	const unit = rows[0].unit
	const sites = new Map<string, Site>()
	const buckets = Array.from(
		{ length: q.numTimeSteps },
		() => new Map<Site, Observation>(),
	)
	let minimum = Infinity,
		maximum = -Infinity
	for (const row of rows) {
		if (row.unit !== unit)
			throw StandardResponse.unprocessableContent(
				'Multiple units found. Specify a unit to interpolate comparable measurements.',
			)
		minimum = Math.min(minimum, row.minimum)
		maximum = Math.max(maximum, row.maximum)
		const key = row.lon + ',' + row.lat
		let site = sites.get(key)
		if (!site) {
			site = { lon: row.lon, lat: row.lat, distance: 0 }
			sites.set(key, site)
		}
		const bucket = buckets[row.step]
		const sample = bucket.get(site)
		if (sample) {
			sample.sensors.push(row.sensorId)
			sample.mean += (row.mean - sample.mean) / sample.sensors.length
		} else bucket.set(site, { site, mean: row.mean, sensors: [row.sensorId] })
	}
	const steps = buckets.map((bucket) => Array.from(bucket.values()))
	const sensorCounts = steps.map(
		(step) => new Set(step.flatMap((sample) => sample.sensors)).size,
	)
	const timesteps = steps.map((_, i) =>
		new Date(
			q.from + ((i + 0.5) * (q.to - q.from)) / q.numTimeSteps,
		).toISOString(),
	)
	const breaks = Array.from(
		{ length: Math.max(q.numClasses, 2) },
		(_, i) =>
			minimum + (maximum - minimum) * (i / Math.max(1, q.numClasses - 1)),
	)
	const features = []
	let work = 0
	for (const vertices of grid.cells()) {
		signal.throwIfAborted()
		const center = centroid(vertices)
		for (const site of sites.values())
			site.distance = distanceKm(center, site.lon, site.lat)
		const idwValues = steps.map((samples) => estimate(samples, q))
		features.push(polygon([[...vertices, vertices[0]]], { idwValues }))
		work += rows.length
		if (work >= 16_000) {
			await setImmediate(undefined, { signal })
			work = 0
		}
	}
	return {
		breaks,
		timesteps,
		unit,
		sensorCounts,
		featureCollection: featureCollection(features),
	}
}
