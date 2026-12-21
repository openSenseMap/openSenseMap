import 'dotenv/config'
import { setTimeout as delay } from 'node:timers/promises'
import { pg } from '../app/db.server'
import { runThresholdWorker } from '../app/services/threshold-worker.server'

const once = process.argv.includes('--once')
try {
	do {
		try {
			await runThresholdWorker()
		} catch (error) {
			console.error(
				'Threshold evaluation failed',
				error instanceof Error ? error.name : 'Unknown error',
			)
			if (once) process.exitCode = 1
		}
		if (!once) await delay(60_000)
	} while (!once)
} finally {
	await pg.end()
}
