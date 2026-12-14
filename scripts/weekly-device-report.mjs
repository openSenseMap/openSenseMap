import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import postgres from 'postgres'
import { matchSensorWikiAlias } from '../app/lib/sensor-wiki/aliases.ts'
import sensorWikiCatalog from '../app/lib/sensor-wiki/aliases.json' with { type: 'json' }

const phenomenonLabels = new Map(
	sensorWikiCatalog.entries.map(({ sensorWikiPhenomenon, title }) => [
		sensorWikiPhenomenon,
		title,
	]),
)
const formatCount = new Intl.NumberFormat('en')
const formatRate = new Intl.NumberFormat('en', {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
})

function getTopPhenomena(sensorGroups) {
	const counts = new Map()
	for (const group of sensorGroups) {
		const storedPhenomenon = group.sensorWikiPhenomenon?.trim()
		const phenomenon = phenomenonLabels.has(storedPhenomenon)
			? storedPhenomenon
			: matchSensorWikiAlias(group, sensorWikiCatalog.entries)
					?.sensorWikiPhenomenon
		if (!phenomenon) continue

		counts.set(
			phenomenon,
			(counts.get(phenomenon) ?? 0n) + BigInt(group.readings),
		)
	}

	return [...counts]
		.map(([phenomenon, count]) => ({
			label: phenomenonLabels.get(phenomenon),
			count,
		}))
		.sort((left, right) => {
			if (left.count === right.count)
				return left.label.localeCompare(right.label, 'en')
			return left.count > right.count ? -1 : 1
		})
		.slice(0, 10)
}

async function getWeeklyReport(sql) {
	const [report] = await sql`
		WITH calendar AS (
			SELECT date_trunc('week', now() AT TIME ZONE 'Europe/Berlin')::date AS week_end
		), bounds AS (
			SELECT week_end - 7 AS week_start,
			       week_end,
			       (week_end - 7)::timestamp AT TIME ZONE 'Europe/Berlin' AS start_at,
			       week_end::timestamp AT TIME ZONE 'Europe/Berlin' AS end_at
			FROM calendar
		), registered_devices AS (
			SELECT id, created_at
			FROM public.device
			WHERE archived_at IS NULL
		), registered_sensors AS (
			SELECT s.id, s.device_id, s.title, s.unit, s.sensor_type, s.sensor_wiki_phenomenon
			FROM public.sensor AS s
			JOIN registered_devices AS d ON d.id = s.device_id
		), readings_by_sensor AS (
			SELECT m.sensor_id, sum(m.total_values) AS readings
			FROM bounds AS b
			JOIN public.measurement_10min AS m
			  ON m.time >= b.start_at AND m.time < b.end_at
			GROUP BY m.sensor_id
		), sensors_with_readings AS (
			SELECT s.*, r.readings
			FROM readings_by_sensor AS r
			JOIN registered_sensors AS s ON s.id = r.sensor_id
			WHERE r.readings > 0
		), week_activity AS (
			SELECT count(DISTINCT device_id) AS active_devices,
			       coalesce(sum(readings), 0) AS readings
			FROM sensors_with_readings
		), phenomenon_activity AS (
			SELECT title,
			       unit,
			       sensor_type AS "sensorType",
			       sensor_wiki_phenomenon AS "sensorWikiPhenomenon",
			       sum(readings)::text AS readings
			FROM sensors_with_readings
			GROUP BY title, unit, sensor_type, sensor_wiki_phenomenon
		)
		SELECT to_char(b.week_start, 'YYYY-MM-DD') AS week_start,
		       to_char(b.week_end - 1, 'YYYY-MM-DD') AS last_day,
		       (SELECT count(*) FROM registered_devices
		        WHERE created_at >= b.start_at AND created_at < b.end_at) AS new_devices,
		       (SELECT count(*) FROM registered_devices) AS total_devices,
		       a.active_devices,
		       (SELECT count(*) FROM registered_sensors) AS total_sensors,
		       a.readings,
		       round(a.readings * 60 / extract(epoch FROM b.end_at - b.start_at), 2) AS readings_per_minute,
		       coalesce((SELECT json_agg(phenomenon_activity) FROM phenomenon_activity), '[]'::json) AS phenomenon_groups
		FROM bounds AS b
		CROSS JOIN week_activity AS a
	`

	const topPhenomena = getTopPhenomena(report.phenomenon_groups)
	return {
		weekStart: report.week_start,
		markdown: [
			`## openSenseMap weekly report · ${report.week_start} to ${report.last_day}`,
			'',
			`- New devices · ${report.new_devices}`,
			`- Active devices during the week · ${report.active_devices}`,
			`- Total registered devices · ${report.total_devices}`,
			`- Registered sensors · ${report.total_sensors}`,
			`- Measurements during the week · ${report.readings}`,
			`- Average measurements per minute · ${formatRate.format(report.readings_per_minute)}`,
			'',
			'### Top 10 measured phenomena',
			'',
			...(topPhenomena.length
				? topPhenomena.map(
						({ label, count }, index) =>
							`${index + 1}. ${label} · ${formatCount.format(count)} ${count === 1n ? 'reading' : 'readings'}`,
					)
				: ['0 catalogued phenomena measured this week.']),
			'',
			'The reporting week follows Europe/Berlin time. An active device recorded at least one reading during the week. Counts cover currently registered, non-archived devices and their sensors.',
			'The ranking uses the openSenseMap phenomenon catalog. Unclassified readings still count toward the total and average.',
		].join('\n'),
	}
}

function requiredEnv(name) {
	const value = process.env[name]?.trim()
	if (!value) throw new Error(`Set ${name} to run the weekly device report.`)
	return value
}

async function publishReport(
	{ weekStart, markdown },
	{ forum, username, key, topicId, stateDir },
) {
	await mkdir(stateDir, { recursive: true, mode: 0o700 })
	const receipt = join(stateDir, `topic-${topicId}-${weekStart}.txt`)
	const checkTopic = `Check ${forum}/t/${topicId} and the review queue before clearing ${receipt}.`

	try {
		// An empty receipt marks an in-progress or unconfirmed attempt.
		await writeFile(receipt, '', { flag: 'wx', mode: 0o600 })
	} catch (error) {
		if (error.code !== 'EEXIST') throw error
		const permalink = (await readFile(receipt, 'utf8')).trim()
		if (permalink) return `Already published ${permalink}`
		throw new Error(
			`A publish attempt already exists for ${weekStart}. ${checkTopic}`,
		)
	}

	let response
	try {
		response = await fetch(`${forum}/posts.json`, {
			method: 'POST',
			headers: { 'Api-Key': key, 'Api-Username': username },
			body: new URLSearchParams({ topic_id: topicId, raw: markdown }),
			redirect: 'error',
			signal: AbortSignal.timeout(30_000),
		})
	} catch {
		throw new Error(`Discourse did not confirm the post. ${checkTopic}`)
	}

	if (!response.ok) {
		if ([400, 401, 403, 404, 422, 429].includes(response.status)) {
			await unlink(receipt)
			throw new Error(`Discourse rejected the post (HTTP ${response.status}).`)
		}
		throw new Error(`Discourse returned HTTP ${response.status}. ${checkTopic}`)
	}

	const post = await response.json().catch(() => null)
	if (
		String(post?.topic_id) !== topicId ||
		!Number.isSafeInteger(post?.post_number) ||
		post.post_number < 1 ||
		typeof post.topic_slug !== 'string' ||
		!post.topic_slug
	) {
		throw new Error(`Discourse did not return a published post. ${checkTopic}`)
	}

	const permalink = `${forum}/t/${encodeURIComponent(post.topic_slug)}/${topicId}/${post.post_number}`
	await writeFile(`${receipt}.tmp`, `${permalink}\n`, { mode: 0o600 })
	await rename(`${receipt}.tmp`, receipt)
	return `Published ${permalink}`
}

async function main(args) {
	const [mode = '--dry-run'] = args
	const usage =
		'Usage: node scripts/weekly-device-report.mjs [--dry-run | --publish]'
	if (args.length > 1 || !['--help', '--dry-run', '--publish'].includes(mode)) {
		throw new Error(usage)
	}
	if (mode === '--help') {
		console.log(usage)
		return
	}

	let settings
	if (mode === '--publish') {
		const forum = new URL(requiredEnv('DISCOURSE_URL'))
		if (
			forum.protocol !== 'https:' ||
			forum.username ||
			forum.password ||
			forum.search ||
			forum.hash
		) {
			throw new Error('DISCOURSE_URL must be an HTTPS forum base URL.')
		}
		const topicId = requiredEnv('DISCOURSE_TOPIC_ID')
		if (!/^[1-9]\d*$/.test(topicId)) {
			throw new Error('DISCOURSE_TOPIC_ID must be a positive integer.')
		}
		settings = {
			forum: forum.href.replace(/\/+$/, ''),
			username: requiredEnv('DISCOURSE_API_USERNAME'),
			key: requiredEnv('DISCOURSE_API_KEY'),
			topicId,
			stateDir: requiredEnv('WEEKLY_REPORT_STATE_DIR'),
		}
	}

	const sql = postgres(requiredEnv('DATABASE_URL'), {
		max: 1,
		connect_timeout: 10,
		ssl: process.env.PG_CLIENT_SSL === 'true',
		connection: {
			default_transaction_read_only: true,
			statement_timeout: 120_000,
		},
	})
	const report = await getWeeklyReport(sql).finally(() =>
		sql.end({ timeout: 5 }),
	)
	console.log(
		settings ? await publishReport(report, settings) : report.markdown,
	)
}

main(process.argv.slice(2)).catch((error) => {
	console.error('Weekly device report failed.', error.message)
	process.exitCode = 1
})
