import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { archivePath, DWD_PRODUCT } from '../../lib/dwd'
import {
	DAY,
	cacheDirectory,
	cacheFile,
	cacheSchema,
	readCache,
	type CachedStation,
	type DwdMetadata,
} from './cache.server'
import { mergeRows, parseCatalogue, parseProduct } from './parse.server'

export const PILOT_STATIONS = [
	'00142',
	'00433',
	'00691',
	'01048',
	'01420',
	'01443',
	'01766',
	'01975',
	'02667',
	'05792',
]

type Download = { bytes: Uint8Array; publishedAt: string | null }
type DownloadFile = (path: string) => Promise<Download>

async function download(path: string): Promise<Download> {
	const limit = 3_000_000
	for (let attempt = 0; ; attempt++) {
		try {
			const response = await fetch(DWD_PRODUCT + path, {
				signal: AbortSignal.timeout(20000),
				redirect: 'error',
			})
			if (!response.ok || !response.body) {
				await response.body?.cancel()
				if (response.status < 500 && response.status !== 429)
					throw new RangeError(`DWD HTTP ${response.status}`)
				throw new Error(`DWD HTTP ${response.status}`)
			}
			const chunks: Uint8Array[] = []
			let size = 0
			for await (const chunk of response.body) {
				size += chunk.length
				if (size > limit) throw new RangeError('DWD file too large')
				chunks.push(chunk)
			}
			const modified = Date.parse(response.headers.get('last-modified') ?? '')
			return {
				bytes: Buffer.concat(chunks),
				publishedAt: Number.isFinite(modified)
					? new Date(modified).toISOString()
					: null,
			}
		} catch (error) {
			if (error instanceof RangeError || attempt >= 2) throw error
			await sleep(1000 * 2 ** attempt)
		}
	}
}

type RefreshOptions = {
	directory?: string
	now?: number
	load?: DownloadFile
	ids?: string[]
}

// Single-host pilot. A previous importer may have been interrupted mid-download.
async function acquireLock(path: string) {
	try {
		return await open(path, 'wx')
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
		const pid = Number(await readFile(path, 'utf8'))
		if (!Number.isSafeInteger(pid) || pid <= 0) throw error
		try {
			process.kill(pid, 0) // Check for a live owner without sending it a signal.
		} catch (check) {
			if ((check as NodeJS.ErrnoException).code === 'ESRCH') {
				await rm(path)
				return open(path, 'wx')
			}
		}
		throw error
	}
}

export async function refreshDwd({
	directory = cacheDirectory(),
	now = Date.now(),
	load = download,
	ids = PILOT_STATIONS,
}: RefreshOptions = {}) {
	await mkdir(directory, { recursive: true })
	const lockPath = join(directory, 'refresh.lock')
	const lock = await acquireLock(lockPath)
	const temporary = join(directory, 'stations.tmp')
	try {
		await lock.writeFile(String(process.pid))
		const previous = await readCache(directory)
		const updatedAt = new Date(now).toISOString()
		const day = updatedAt.slice(0, 10)
		const yesterday = new Date(Date.parse(day) - DAY).toISOString()
		const errors: string[] = []
		const report = (context: string, error: unknown) =>
			errors.push(
				`${context}: ${error instanceof Error ? error.message : String(error)}`,
			)
		let metadataAt = previous?.metadataAt
		let catalogue = new Map<string, DwdMetadata>()
		if (
			metadataAt?.slice(0, 10) !== day ||
			ids.some((id) => !previous?.stations.some((station) => station.id === id))
		) {
			try {
				catalogue = parseCatalogue(
					(await load('now/zehn_now_tu_Beschreibung_Stationen.txt')).bytes,
				)
				metadataAt = updatedAt
			} catch (error) {
				if (!metadataAt) throw error
				report('catalogue', error)
			}
		}
		async function refreshStation(id: string): Promise<CachedStation | null> {
			const old = previous?.stations.find((s) => s.id === id)
			const metadata = catalogue.get(id) ?? old
			if (catalogue.size && !catalogue.has(id))
				errors.push(`${id}: missing station metadata`)
			if (!metadata) return null
			const { latitude, longitude, name, elevation } = metadata
			let recentAt = old?.recentAt ?? null
			let liveFailed = false
			const batches = [old?.rows ?? []]
			for (const source of ['now', 'recent'] as const) {
				if (source === 'recent' && recentAt?.slice(0, 10) === day) continue
				try {
					const { bytes, publishedAt } = await load(archivePath(id, source))
					const rows = parseProduct(bytes, id, source, publishedAt, now)
					batches.push(rows)
					// Early UTC runs may still see the day before yesterday's archive.
					if (source === 'recent' && rows.some((r) => r.time >= yesterday))
						recentAt = updatedAt
				} catch (error) {
					report(`${id} ${source}`, error)
					if (source === 'now') liveFailed = true
				}
			}
			return {
				id,
				name,
				elevation,
				latitude,
				longitude,
				recentAt,
				liveFailed,
				rows: mergeRows(now, ...batches),
			}
		}
		const stations: CachedStation[] = []
		// Limit peak memory and requests to DWD. Each recent archive spans many months.
		for (let i = 0; i < ids.length; i += 2) {
			const batch = await Promise.all(ids.slice(i, i + 2).map(refreshStation))
			for (const station of batch) if (station) stations.push(station)
		}
		if (!stations.some((s) => s.rows.length))
			throw new Error(`No usable DWD reports. ${errors.join(', ')}`)
		const cache = cacheSchema.parse({
			version: 1,
			updatedAt,
			metadataAt,
			stations,
		})
		await writeFile(temporary, JSON.stringify(cache))
		await rename(temporary, cacheFile(directory))
		return {
			stations: stations.length,
			reports: stations.reduce((sum, s) => sum + s.rows.length, 0),
			errors,
		}
	} finally {
		await lock.close()
		await rm(lockPath)
	}
}
