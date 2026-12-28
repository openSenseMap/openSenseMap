import 'dotenv/config'
import { setTimeout as sleep } from 'node:timers/promises'
import { refreshDwd } from '../app/services/dwd/import.server'

const watch = process.argv.includes('--watch')
do {
	const started = Date.now()
	try {
		const result = await refreshDwd()
		console.info(new Date().toISOString(), result)
		if (!watch && result.errors.length) process.exitCode = 1
	} catch (error) {
		console.error('DWD import failed', error)
		if (!watch) process.exitCode = 1
	}
	if (watch) await sleep(Math.max(1000, 3600000 - (Date.now() - started)))
} while (watch)
