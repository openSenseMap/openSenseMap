import { fromDateTimeLocalValue } from '~/lib/date-ranges'

test.each(['0002', '0020', '0202', '2025', '10000'])(
	'preserves the local date and time while editing year %s',
	(year) => {
		const date = fromDateTimeLocalValue(`${year}-05-14T09:30`)

		expect(date?.getFullYear()).toBe(Number(year))
		expect(date?.getMonth()).toBe(4)
		expect(date?.getDate()).toBe(14)
		expect(date?.getHours()).toBe(9)
		expect(date?.getMinutes()).toBe(30)
	},
)

test('preserves February 29 in a leap year below 100', () => {
	const date = fromDateTimeLocalValue('0004-02-29T15:45')

	expect([date?.getFullYear(), date?.getMonth(), date?.getDate()]).toEqual([
		4, 1, 29,
	])
})

test('leaves a cleared date filter unset', () => {
	expect(fromDateTimeLocalValue('')).toBeUndefined()
})
