import { createId } from '@paralleldrive/cuid2'
import {
	boolean,
	doublePrecision,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	unique,
} from 'drizzle-orm/pg-core'
import { sensor } from './sensor'
import { user } from './user'
import { type Phase, type RuleInput } from '../../lib/threshold'

export const thresholdRule = pgTable(
	'threshold_rule',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => createId()),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		sensorId: text('sensor_id')
			.notNull()
			.references(() => sensor.id, { onDelete: 'cascade' }),
		unit: text('unit'),
		direction: text('direction').$type<RuleInput['direction']>().notNull(),
		threshold: doublePrecision('threshold').notNull(),
		margin: doublePrecision('margin').notNull(),
		confirm: boolean('confirm').notNull(),
		email: boolean('email').notNull(),
		enabled: boolean('enabled').notNull().default(true),
		phase: text('phase').$type<Phase>().notNull().default('normal'),
		cursor: timestamp('cursor', { withTimezone: true, precision: 3 })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		unique().on(t.userId, t.sensorId),
		index('threshold_sensor_idx').on(t.sensorId),
	],
)

// One subscriber per rule, with at most one pending email per event.
export const thresholdEvent = pgTable(
	'threshold_event',
	{
		id: text('id')
			.primaryKey()
			.$defaultFn(() => createId()),
		ruleId: text('rule_id')
			.notNull()
			.references(() => thresholdRule.id, { onDelete: 'cascade' }),
		kind: text('kind').$type<'triggered' | 'recovered'>().notNull(),
		time: timestamp('time', { withTimezone: true, precision: 3 }).notNull(),
		value: doublePrecision('value').notNull(),
		direction: text('direction').$type<RuleInput['direction']>().notNull(),
		threshold: doublePrecision('threshold').notNull(),
		unit: text('unit'),
		readAt: timestamp('read_at', { withTimezone: true }),
		emailDue: timestamp('email_due', { withTimezone: true }),
		emailAttempts: integer('email_attempts').notNull().default(0),
		emailedAt: timestamp('emailed_at', { withTimezone: true }),
	},
	(t) => [
		unique().on(t.ruleId, t.time),
		index('threshold_email_idx').on(t.emailDue),
	],
)
