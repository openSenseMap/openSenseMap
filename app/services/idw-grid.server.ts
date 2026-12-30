import { earthRadius } from '@turf/helpers'
import { type IdwQuery } from '~/lib/api-schemas/statistics'
import { StandardResponse } from '~/lib/responses'

const radians = Math.PI / 180
const radiusKm = earthRadius / 1000
const kmPerDegree = radiusKm * radians
type Point = [number, number]

export function distanceKm([x, y]: Point, lon: number, lat: number) {
	const a =
		Math.sin(((lat - y) * radians) / 2) ** 2 +
		Math.cos(y * radians) *
			Math.cos(lat * radians) *
			Math.sin(((lon - x) * radians) / 2) ** 2
	return 2 * radiusKm * Math.asin(Math.min(1, Math.sqrt(a)))
}

// Define the tiling in local km at the middle latitude. Both counting and
// generation use the same integer dimensions, including staggered hex columns.
export function planGrid({ bbox, cellWidth: side, gridType }: IdwQuery) {
	const { west, south, east, north } = bbox
	const horizontal = kmPerDegree * Math.cos(((north + south) * radians) / 2)
	const width = (east - west) * horizontal
	const height = (north - south) * kmPerDegree
	const hex = gridType === 'hex'
	const dx = hex ? 1.5 * side : side
	const dy = hex ? Math.sqrt(3) * side : side
	const cols = hex
		? Math.floor((width - 2 * side) / dx) + 1
		: Math.floor(width / dx)
	const rows = Math.floor(height / dy)
	if (cols < 1 || rows < 1)
		throw StandardResponse.unprocessableContent(
			'No full cells fit. Decrease cellWidth or enlarge the area.',
		)
	const count = hex
		? cols * rows - Math.floor(cols / 2)
		: cols * rows * (gridType === 'triangle' ? 2 : 1)
	if (count > 2500)
		throw StandardResponse.unprocessableContent(
			'More than 2500 cells. Increase cellWidth or zoom in.',
		)
	const x0 = west + (width - (cols - 1) * dx) / (2 * horizontal)
	const y0 = south + (height - (rows - 1) * dy) / (2 * kmPerDegree)

	function* cells() {
		for (let col = 0; col < cols; col++) {
			const shift = hex ? col % 2 : 0
			for (let row = 0; row < rows - shift; row++) {
				const x = x0 + (col * dx) / horizontal
				const y = y0 + ((row + shift / 2) * dy) / kmPerDegree
				const point = (u: number, v: number): Point => [
					x + (u * side) / horizontal,
					y + (v * side) / kmPerDegree,
				]
				if (hex) {
					const h = Math.sqrt(3) / 2
					yield [
						point(1, 0),
						point(0.5, h),
						point(-0.5, h),
						point(-1, 0),
						point(-0.5, -h),
						point(0.5, -h),
					]
				} else {
					const corners = [
						point(-0.5, -0.5),
						point(0.5, -0.5),
						point(0.5, 0.5),
						point(-0.5, 0.5),
					]
					if (gridType === 'triangle') {
						if ((row + col) % 2 === 0) corners.push(corners.shift()!)
						const [a, b, c, d] = corners
						yield [a, b, c]
						yield [c, d, a]
					} else yield corners
				}
			}
		}
	}
	return { count, cells }
}

export function centroid(vertices: Point[]): Point {
	let x = 0,
		y = 0
	for (const [lon, lat] of vertices) {
		x += lon
		y += lat
	}
	return [x / vertices.length, y / vertices.length]
}
