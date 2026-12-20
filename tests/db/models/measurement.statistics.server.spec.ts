import { type PendingQuery } from 'postgres'
import { expect, it } from 'vite-plus/test'
import { pg } from '~/db.server'
import {
	idwStatement,
	descriptiveStatement,
} from '~/db/models/measurement.statistics.server'
import {
	parseIdwQuery,
	parseDescriptiveQuery,
} from '~/lib/api-schemas/statistics'

// Shadow the four tables for this statement only, so neither the data in
// the database nor any other test affects the spatial and temporal fixtures.
function withReadings<T extends object>(statement: PendingQuery<T[]>) {
	return pg<T[]>`
 WITH device AS (
   SELECT id, id AS name, exposure, lon::float8 AS longitude, 1::float8 AS latitude,
     archived AS archived_at, 2 AS height_above_ground, 20 AS terrain_elevation
   FROM (VALUES ('fixed','outdoor',1,NULL::timestamptz), ('moved','outdoor',5,NULL),
     ('bike','mobile',1,NULL),('archived','outdoor',1,now()),
     ('negative','outdoor',5,NULL),('zero','outdoor',5,NULL)) d(id,exposure,lon,archived)
 ), sensor AS (
   SELECT id,id AS device_id,'Temperatur' AS title,'°C' AS unit,'test' AS sensor_type FROM device
 ), location AS (
   SELECT id,ST_SetSRID(ST_MakePoint(id,1),4326) AS location FROM generate_series(1,3) id
 ), measurement AS (
   SELECT sensor_id,timestamptz '2017-01-01T12:00:00Z' + n*interval '1 minute' AS time,
     value::float8,location_id
   FROM (VALUES
     ('fixed',0,99,NULL::integer), ('fixed',1,2,NULL), ('fixed',2,4,NULL),
     ('fixed',3,NULL,NULL),('fixed',4,99,3), ('fixed',6,6,NULL), ('fixed',12,100,NULL), ('fixed',13,999,NULL),
     ('moved',1,99,NULL), ('moved',2,8,2), ('archived',1,99,NULL),
     ('negative',1,-1,NULL),('zero',1,0,NULL),
     ('bike',1,99,NULL),('bike',2,1,1),('bike',3,2,2),('bike',4,99,3)
   ) m(sensor_id,n,value,location_id)
 )
 SELECT * FROM (${statement}) results ORDER BY "sensorId",step
 `
}

const params =
	'phenomenon=Temperatur&from-date=2017-01-01T12:00:00Z&to-date=2017-01-01T12:12:00Z'

it('bounds by the historical point, rejects unlocated mobile readings and splits tracks', async () => {
	const q = parseIdwQuery(
		new URL('http://localhost/?' + params + '&bbox=0,0,2,2&numTimeSteps=2'),
	)
	const rows = await withReadings(idwStatement(q))
	expect(rows).toHaveLength(5)
	expect(rows).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ sensorId: 'bike', step: 0, lon: 1, mean: 1 }),
			expect.objectContaining({ sensorId: 'bike', step: 0, lon: 2, mean: 2 }),
			expect.objectContaining({ sensorId: 'moved', step: 0, lon: 2, mean: 8 }),
			expect.objectContaining({
				sensorId: 'fixed',
				step: 0,
				mean: 3,
				minimum: 2,
				maximum: 4,
			}),
			expect.objectContaining({ sensorId: 'fixed', step: 1, mean: 6 }),
		]),
	)
})

it('excludes mobile readings by default and includes the upper endpoint of each descriptive window', async () => {
	const q = parseDescriptiveQuery(
		new URL(
			'http://localhost/?' +
				params +
				'&bbox=0,0,2,2&operation=arithmeticMean&window=6m',
		),
	)
	const rows = await withReadings(descriptiveStatement(q))
	expect(rows.map((r) => [r.sensorId, r.step, r.value])).toEqual([
		['fixed', 0, 4],
		['fixed', 1, 100],
		['moved', 0, 8],
	])
})

it('leaves undefined geometric and harmonic means empty', async () => {
	for (const operation of ['geometricMean', 'harmonicMean']) {
		const q = parseDescriptiveQuery(
			new URL(
				'http://localhost/?' +
					params +
					'&boxId=zero,negative&window=6m&operation=' +
					operation,
			),
		)
		const rows = await withReadings(descriptiveStatement(q))
		expect(rows.map((r) => [r.sensorId, r.value])).toEqual([
			['negative', null],
			['zero', operation === 'geometricMean' ? 0 : null],
		])
	}
})

it.each([
	['arithmeticMean', 3],
	['geometricMean', Math.sqrt(8)],
	['harmonicMean', 8 / 3],
	['max', 4],
	['median', 3],
	['min', 2],
	['mode', 2],
	['rootMeanSquare', Math.sqrt(10)],
	['standardDeviation', 1],
	['sum', 6],
	['variance', 1],
] as const)(
	'computes %s over the original samples',
	async (operation, value) => {
		const q = parseDescriptiveQuery(
			new URL(
				'http://localhost/?' +
					params +
					'&boxId=fixed&window=3m&operation=' +
					operation,
			),
		)
		const rows = await withReadings(descriptiveStatement(q))
		expect(rows[0].value).toBeCloseTo(value)
		expect(rows[0].height).toBe(22)
	},
)
