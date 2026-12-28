import { unzipSync } from 'fflate'
import {
	metadataSchema,
	WEEK,
	type DwdMetadata,
	type DwdRow,
} from './cache.server'

// DWD's fixed-width catalogue uses Latin-1. Station and state names can both contain spaces.
export function parseCatalogue(bytes: Uint8Array) {
	const stations = new Map<string, DwdMetadata>()
	for (const line of new TextDecoder('latin1').decode(bytes).split(/\r?\n/)) {
		const match =
			/^(\d{5})\s+\d{8}\s+\d{8}\s+(-?\d+)\s+(-?\d+\.\d+)\s+(-?\d+\.\d+)\s+(.+?)\s{2,}.+?\s+Frei\s*$/.exec(
				line,
			)
		if (!match) continue
		const [, id, elevation, latitude, longitude, name] = match
		const result = metadataSchema.safeParse({
			id,
			name,
			latitude: Number(latitude),
			longitude: Number(longitude),
			elevation: Number(elevation),
		})
		if (result.success) stations.set(id, result.data)
	}
	if (!stations.size) throw new Error('Empty DWD station catalogue')
	return stations
}

function observationTime(raw: string) {
	if (!/^\d{11}0$/.test(raw)) return null
	const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10)}:00.000Z`
	const ms = Date.parse(iso)
	return Number.isFinite(ms) && new Date(ms).toISOString() === iso ? iso : null
}

function value(raw: string) {
	if (!/^-?\d+(\.\d+)?$/.test(raw)) return null
	const n = Number(raw)
	return Number.isFinite(n) && n !== -999 ? n : null
}

export function parseProduct(
	bytes: Uint8Array,
	id: string,
	source: DwdRow['source'],
	publishedAt: string | null,
	now: number,
) {
	const pattern = /^produkt_zehn_(min|now)_tu_\d{8}_\d{8}_(\d{5})\.txt$/i
	let found = false
	const files = unzipSync(bytes, {
		filter: ({ name, originalSize }) => {
			const match = pattern.exec(name)
			if (!match) return false
			if (found || match[2] !== id || originalSize > 10_000_000)
				throw new Error('Unexpected DWD product')
			found = true
			return true
		},
	})
	const [product] = Object.values(files)
	if (!product) throw new Error('Missing DWD product')
	const lines = new TextDecoder().decode(product).trim().split(/\r?\n/)
	const headers =
		lines
			.shift()
			?.split(';')
			.map((h) => h.trim()) ?? []
	const columns = ['STATIONS_ID', 'MESS_DATUM', 'QN', 'TT_10', 'RF_10'].map(
		(h) => headers.indexOf(h),
	)
	if (columns.includes(-1)) throw new Error('Missing DWD columns')
	const [station, date, qn, temp, rh] = columns
	const start = new Date(now - WEEK).toISOString()
	const end = new Date(now).toISOString()
	const rows: DwdRow[] = []
	for (const line of lines) {
		const cells = line.split(';')
		if (cells.length !== headers.length) continue
		const rawId = cells[station].trim()
		if (!/^\d{1,5}$/.test(rawId) || rawId.padStart(5, '0') !== id)
			throw new Error('Mismatched DWD station')
		const time = observationTime(cells[date].trim())
		if (!time || time <= start || time > end) continue
		const humidity = value(cells[rh].trim())
		const quality = value(cells[qn].trim())
		rows.push({
			time,
			source,
			publishedAt,
			quality:
				quality !== null && Number.isInteger(quality) && quality >= 0
					? quality
					: null,
			TT_10: value(cells[temp].trim()),
			RF_10:
				humidity !== null && humidity >= 0 && humidity <= 100 ? humidity : null,
		})
	}
	if (!rows.length) throw new Error('No current DWD timestamps')
	return rows
}

// A TU report covers both fields. Keep explicit missing values in revised reports
// so a superseded reading is withdrawn, while absent reports survive partial files.
export function mergeRows(now: number, ...batches: DwdRow[][]) {
	const result = new Map<string, DwdRow>()
	for (const batch of batches) {
		for (const row of batch) {
			const t = Date.parse(row.time)
			if (t <= now - WEEK || t > now) continue
			const existing = result.get(row.time)
			if (
				existing &&
				(existing.source !== row.source
					? existing.source === 'recent'
					: (existing.publishedAt ?? '') > (row.publishedAt ?? ''))
			)
				continue
			result.set(row.time, row)
		}
	}
	return [...result.values()].sort((a, b) => a.time.localeCompare(b.time))
}
