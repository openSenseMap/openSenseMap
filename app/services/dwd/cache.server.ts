import { access, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
	DWD_ATTRIBUTION,
	type DwdCollection,
	type DwdField,
	type DwdReading,
} from '../../lib/dwd'

export const DAY = 24 * 60 * 60 * 1000
export const WEEK = 7 * DAY
export const STALE_AFTER = 2 * 60 * 60 * 1000

export const metadataSchema = z.object({
	id: z.string().regex(/^\d{5}$/),
	name: z.string().min(1),
	latitude: z.number().min(-90).max(90),
	longitude: z.number().min(-180).max(180),
	elevation: z.number(),
})

const rowSchema = z.object({
	time: z.iso.datetime(),
	quality: z.int().nonnegative().nullable(),
	TT_10: z.number().nullable(),
	RF_10: z.number().min(0).max(100).nullable(),
	source: z.enum(['now', 'recent']),
	publishedAt: z.iso.datetime().nullable(),
})

export const cacheSchema = z.object({
	version: z.literal(1),
	updatedAt: z.iso.datetime(),
	metadataAt: z.iso.datetime(),
	stations: z
		.array(
			metadataSchema.extend({
				recentAt: z.iso.datetime().nullable(),
				liveFailed: z.boolean(),
				rows: z.array(rowSchema).max(7 * 24 * 6),
			}),
		)
		.max(10),
})
export type DwdMetadata = z.infer<typeof metadataSchema>
export type DwdRow = z.infer<typeof rowSchema>
export type DwdCache = z.infer<typeof cacheSchema>
export type CachedStation = DwdCache['stations'][number]

export function cacheDirectory() {
	return process.env.DWD_CACHE_DIR || '.cache/dwd'
}

export function cacheFile(directory: string) {
	return join(directory, 'stations.json')
}

export async function hasDwdCache() {
	return access(cacheFile(cacheDirectory())).then(
		() => true,
		() => false,
	)
}

// The importer publishes by atomic rename. Reuse the validated snapshot across
// map requests, invalidating it as soon as the underlying file changes.
let snapshot:
	| { file: string; inode: number; modified: number; data: DwdCache }
	| undefined

export async function readCache(
	directory = cacheDirectory(),
): Promise<DwdCache | null> {
	try {
		const file = cacheFile(directory)
		const { ino, mtimeMs } = await stat(file)
		if (
			snapshot?.file === file &&
			snapshot.inode === ino &&
			snapshot.modified === mtimeMs
		)
			return snapshot.data
		const data = cacheSchema.parse(JSON.parse(await readFile(file, 'utf8')))
		snapshot = { file, inode: ino, modified: mtimeMs, data }
		return data
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
		throw error
	}
}

export function reading(row: DwdRow, field: DwdField): DwdReading | null {
	const value = row[field]
	if (value === null) return null
	const { time, quality, source, publishedAt } = row
	return { time, value, quality, source, publishedAt }
}

export function latestReading({ rows }: CachedStation, field: DwdField) {
	for (let i = rows.length - 1; i >= 0; i--) {
		if (rows[i][field] !== null) return reading(rows[i], field)
	}
	return null
}

export function isStale(
	station: CachedStation,
	point: DwdReading | null,
	now: number,
) {
	return (
		station.liveFailed || !point || now - Date.parse(point.time) > STALE_AFTER
	)
}

export function stationCollection(
	cache: DwdCache,
	now = Date.now(),
): DwdCollection {
	return {
		type: 'FeatureCollection',
		attribution: DWD_ATTRIBUTION,
		updatedAt: cache.updatedAt,
		features: cache.stations.map((station) => {
			const { id, name, latitude, longitude, elevation } = station
			const readings = {
				TT_10: latestReading(station, 'TT_10'),
				RF_10: latestReading(station, 'RF_10'),
			}
			const stale = Object.values(readings).some((r) =>
				isStale(station, r, now),
			)
			return {
				type: 'Feature',
				id,
				geometry: { type: 'Point', coordinates: [longitude, latitude] },
				properties: { id, name, elevation, stale, readings },
			}
		}),
	}
}
