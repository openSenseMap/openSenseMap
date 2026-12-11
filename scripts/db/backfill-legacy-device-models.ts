import { parseArgs } from 'node:util'
import csv from 'csvtojson'
import postgres from 'postgres'
import { z } from 'zod'
import { LEGACY_DEVICE_MODEL_VALUES } from '../../app/lib/device-enums'

const rowSchema = z.object({
	device_id: z.string().trim().min(1),
	source_model: z.enum([...LEGACY_DEVICE_MODEL_VALUES, 'custom']),
})

async function main() {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: { apply: { type: 'boolean', default: false } },
	})
	const [file] = positionals
	if (positionals.length !== 1 || !file) {
		throw new Error(
			'Usage: node --import tsx scripts/db/backfill-legacy-device-models.ts <reviewed.csv> [--apply]',
		)
	}

	const inputRows = await csv().fromFile(file)
	const rows = inputRows.map((row, index) => {
		const parsed = rowSchema.safeParse({
			device_id: row.device_id,
			source_model: row.source_model ?? row.legacy_model,
		})
		if (!parsed.success) {
			throw new Error(
				`Invalid CSV record ${index + 1}. Expected device_id and a supported source_model or legacy_model.`,
			)
		}
		return parsed.data
	})
	const reviewed = rows.filter((row) => row.source_model !== 'custom')
	if (reviewed.length === 0) {
		throw new Error('The CSV has no legacy models to restore.')
	}
	if (new Set(rows.map((row) => row.device_id)).size !== rows.length) {
		throw new Error('The CSV contains duplicate device IDs.')
	}

	const databaseUrl = process.env.DATABASE_URL
	if (!databaseUrl)
		throw new Error('Set DATABASE_URL for the intended database.')
	const sql = postgres(databaseUrl, {
		max: 1,
		ssl: process.env.PG_CLIENT_SSL === 'true',
	})

	try {
		const results = await sql.begin(
			values.apply ? '' : 'read only',
			async (tx) => {
				const models = await tx<{ model: string }[]>`
				SELECT unnest(enum_range(NULL::public.model))::text AS model
			`
				const available = new Set(models.map(({ model }) => model))
				const missing = [
					...new Set(reviewed.map((row) => row.source_model)),
				].filter((model) => !available.has(model))
				if (missing.length > 0) {
					throw new Error(
						`Apply the enum migration first. Missing values: ${missing.join(', ')}`,
					)
				}

				const input = tx`
				SELECT device_id, source_model
				FROM jsonb_to_recordset(${tx.json(reviewed)}::jsonb)
				AS reviewed(device_id text, source_model text)
			`
				if (values.apply) {
					return tx`
					UPDATE public.device AS device
					SET model = reviewed.source_model::public.model
					FROM (${input}) AS reviewed
					WHERE device.id = reviewed.device_id AND device.model = 'custom'
					RETURNING device.id AS device_id, 'custom' AS previous_model,
						device.model::text AS restored_model
				`
				}

				return tx`
				SELECT reviewed.device_id, device.model::text AS current_model,
					reviewed.source_model AS proposed_model,
					CASE
						WHEN device.id IS NULL THEN 'missing'
						WHEN device.model = 'custom' THEN 'ready'
						WHEN device.model::text = reviewed.source_model THEN 'already_restored'
						ELSE 'different_model'
					END AS status
				FROM (${input}) AS reviewed
				LEFT JOIN public.device AS device ON device.id = reviewed.device_id
				ORDER BY reviewed.device_id
			`
			},
		)
		console.log(
			JSON.stringify(
				{
					mode: values.apply ? 'applied' : 'dry-run',
					reviewed: reviewed.length,
					...(values.apply && { updated: results.length }),
					results,
				},
				null,
				2,
			),
		)
	} finally {
		await sql.end()
	}
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error)
	process.exitCode = 1
})
