import { onTestFinished, describe, expect, it, vi } from 'vite-plus/test'
import { runThresholdWorker } from '~/services/threshold-worker.server'
import { markRead, saveRule } from '~/db/models/threshold.server'
import { sendThresholdEmail } from '~/emails/threshold-alert'

const query = vi.hoisted(() =>
	vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: unknown[][] }>>(),
)
// Exercise the real Drizzle query builders without touching the application database.
vi.mock('~/db.server', async () => {
	const { drizzle } = await import('drizzle-orm/pg-proxy')
	const db = drizzle(query)
	return {
		drizzleClient: Object.assign(db, {
			transaction: (work: (tx: typeof db) => unknown) => work(db),
		}),
	}
})
vi.mock('~/emails/threshold-alert', () => ({
	sendThresholdEmail: vi.fn<typeof sendThresholdEmail>(),
}))

const now = new Date('2026-01-03T11:00:00Z')
const cursor = '2026-01-03T10:57:00Z'
const reading = '2026-01-03T10:58:00Z'
const input = {
	sensorId: 's',
	direction: 'above',
	threshold: 30,
	margin: 1,
	confirm: false,
	email: true,
} as const

function setup() {
	vi.stubEnv('DISABLE_MAILING', 'false')
	query.mockResolvedValue({ rows: [] })
	onTestFinished(() => {
		vi.unstubAllEnvs()
		vi.restoreAllMocks()
		vi.clearAllMocks()
	})
}

describe('threshold worker', () => {
	it('queries a shared sensor once, records both rules, and queues only opted-in trigger emails', async () => {
		setup()
		const r = (id: string, email: boolean) => [
			id,
			id,
			's',
			'°C',
			'above',
			30,
			1,
			false,
			email,
			true,
			'normal',
			cursor,
		]
		query
			.mockResolvedValueOnce({ rows: [r('one', true), r('two', false)] })
			.mockResolvedValueOnce({
				rows: [
					['s', reading, 32],
					['s', now.toISOString(), 29],
				],
			})
		await runThresholdWorker(now)
		const reads = query.mock.calls.filter(([sql]) =>
			sql.includes('from "measurement"'),
		)
		expect(reads).toHaveLength(1)
		expect(reads[0][1].filter((param) => param === 's')).toHaveLength(1)
		const writes = query.mock.calls.filter(([sql]) =>
			sql.startsWith('insert into "threshold_event"'),
		)
		expect(writes).toHaveLength(2)
		for (const [, params] of writes)
			expect(params).toEqual(expect.arrayContaining(['triggered', 'recovered']))
		// The trigger email is due now. Both rules have a recovery observation at the same time.
		expect(
			writes[0][1].filter((param) => param === now.toISOString()),
		).toHaveLength(2)
		expect(
			writes[1][1].filter((param) => param === now.toISOString()),
		).toHaveLength(1)
	})
	it('leases emails before sending, groups per user and isolates delivery failures', async () => {
		setup()
		const item = (id: string, user: string) => [
			id,
			user,
			user + '@example.invalid',
			'en',
			reading,
			32,
			'°C',
			'above',
			30,
			'Station',
			'Temp',
			'd',
			's',
		]
		query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
			rows: [item('a', 'first'), item('b', 'second'), item('c', 'second')],
		})
		vi.mocked(sendThresholdEmail).mockRejectedValueOnce(
			new Error('SMTP failed'),
		)
		vi.spyOn(console, 'error').mockImplementation(() => {})
		await runThresholdWorker(now)
		expect(query.mock.calls[1][0]).toContain('skip locked')
		expect(query.mock.calls[1][0]).toContain('"email_is_confirmed"')
		expect(query.mock.calls[2][1]).toContain(
			new Date(now.getTime() + 300_000).toISOString(),
		)
		expect(sendThresholdEmail).toHaveBeenCalledTimes(2)
		expect(vi.mocked(sendThresholdEmail).mock.calls[1][2]).toHaveLength(2)
		const [, params] = query.mock.calls[3]
		expect(params).toEqual(expect.arrayContaining(['b', 'c']))
		expect(params).not.toContain('a')
	})
	it('does not claim or mark email sent when mailing is disabled', async () => {
		setup()
		vi.stubEnv('DISABLE_MAILING', 'true')
		await runThresholdWorker(now)
		expect(query).toHaveBeenCalledTimes(1)
		expect(sendThresholdEmail).not.toHaveBeenCalled()
	})
})

describe('subscriber access', () => {
	it('rejects unconfirmed email before saving', async () => {
		setup()
		query.mockResolvedValueOnce({ rows: [[false]] })
		expect(await saveRule('me', input)).toBe('unconfirmed')
		expect(query).toHaveBeenCalledTimes(1)
	})
	it('requires an accessible, unarchived device', async () => {
		setup()
		query.mockResolvedValueOnce({ rows: [[true]] })
		expect(await saveRule('me', input)).toBe('unavailable')
		const [sql, params] = query.mock.calls[1]
		expect(sql).toContain('"archived_at" is null')
		expect(sql).toContain('"public"')
		expect(params).toContain('me')
	})
	it('scopes read updates to rules owned by the session', async () => {
		setup()
		await markRead('me', 'event')
		const [sql, params] = query.mock.calls[0]
		expect(sql).toContain('"threshold_rule"."user_id"')
		expect(params).toEqual(expect.arrayContaining(['me', 'event']))
	})
})
