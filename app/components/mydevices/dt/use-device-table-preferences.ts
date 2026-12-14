import {
	functionalUpdate,
	type SortingState,
	type Updater,
} from '@tanstack/react-table'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'

export const deviceTablePageSizes = [5, 10, 20, 30, 40, 50] as const

const sortingSchema = z.array(
	z.object({
		id: z.enum([
			'name',
			'createdAt',
			'exposure',
			'lastMeasurementAt',
			'sensorCount',
		]),
		desc: z.boolean(),
	}),
)
const pageSizeSchema = z.literal(deviceTablePageSizes)
const nameFilterSchema = z
	.object({ loginId: z.string().nullable(), name: z.string() })
	.nullable()
const defaultSorting: SortingState = [{ id: 'createdAt', desc: true }]
const preferencesChanged = 'osem:device-table-preferences'

function subscribe(onChange: () => void) {
	window.addEventListener('storage', onChange)
	window.addEventListener(preferencesChanged, onChange)
	return () => {
		window.removeEventListener('storage', onChange)
		window.removeEventListener(preferencesChanged, onChange)
	}
}

function readStorage(key: string | null) {
	if (key === null) return null
	try {
		return window.localStorage.getItem(key)
	} catch {
		return null
	}
}

function parseValue<T>(raw: string | null, schema: z.ZodType<T>, fallback: T) {
	if (raw === null) return fallback
	try {
		const result = schema.safeParse(JSON.parse(raw))
		return result.success ? result.data : fallback
	} catch {
		return fallback
	}
}

function useStoredPreference<T>(
	key: string | null,
	schema: z.ZodType<T>,
	fallback: T,
) {
	const [inMemory, setInMemory] = useState<{ value: T }>()
	const raw = useSyncExternalStore(
		subscribe,
		() => readStorage(key),
		() => null,
	)
	const stored = useMemo(
		() => parseValue(raw, schema, fallback),
		[raw, schema, fallback],
	)

	function setValue(update: Updater<T>) {
		if (key !== null && !inMemory) {
			try {
				const next = functionalUpdate(
					update,
					parseValue(readStorage(key), schema, fallback),
				)
				window.localStorage.setItem(key, JSON.stringify(next))
				window.dispatchEvent(new Event(preferencesChanged))
				return
			} catch {
				// The table remains usable when browser storage is unavailable.
			}
		}
		setInMemory((previous) => ({
			value: functionalUpdate(update, previous ? previous.value : stored),
		}))
	}

	return [inMemory ? inMemory.value : stored, setValue] as const
}

export function useDeviceTablePreferences(
	ownerId: string | undefined,
	loginId: string | null,
) {
	const prefix = ownerId ? `osem:device-table:${ownerId}` : null
	const [sorting, setSorting] = useStoredPreference<SortingState>(
		prefix && `${prefix}:sorting`,
		sortingSchema,
		defaultSorting,
	)
	const [pageSize, setPageSize] = useStoredPreference<number>(
		prefix && `${prefix}:page-size`,
		pageSizeSchema,
		deviceTablePageSizes[0],
	)
	const [filter, setFilter] = useStoredPreference(
		prefix && `${prefix}:filter`,
		nameFilterSchema,
		null,
	)
	const nameFilter = filter?.loginId === loginId ? filter.name : ''

	return {
		sorting,
		setSorting,
		pageSize,
		setPageSize,
		nameFilter,
		setNameFilter: (name: string) => setFilter({ loginId, name }),
	}
}
