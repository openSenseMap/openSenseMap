import { pg } from '~/db.server'

export async function getApproximateRowCount(
	tableName: string,
	signal?: AbortSignal,
) {
	const [row] =
		await pg`SELECT approximate_row_count(${tableName}::regclass) AS total`.signal(
			signal,
		)
	return Number(row.total)
}

export function getStatistics(
	humanReadable?: false,
	signal?: AbortSignal,
): Promise<number[]>
export function getStatistics(
	humanReadable: true,
	signal?: AbortSignal,
): Promise<string[]>
export function getStatistics(
	humanReadable: boolean,
	signal?: AbortSignal,
): Promise<number[] | string[]>
export async function getStatistics(
	humanReadable = false,
	signal?: AbortSignal,
) {
	const [devices, measurements, [lastMinute]] = await Promise.all([
		getApproximateRowCount('device', signal),
		getApproximateRowCount('measurement', signal),
		pg`SELECT count(*) AS total FROM measurement
			WHERE time > now() - interval '1 minute' AND time < now()`.signal(signal),
	])
	const results = [devices, measurements, Number(lastMinute.total)]
	if (humanReadable) {
		const format = new Intl.NumberFormat(undefined, { notation: 'compact' })
		return results.map((r) => format.format(r))
	}
	return results
}
