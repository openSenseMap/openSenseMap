import { useEffect, useEffectEvent, useState } from 'react'

const REFRESH_INTERVAL = 60_000

// The route loader supplies the first snapshot. Never let a late response from
// another device or a previous date selection replace a newer loader result.
export function useLiveRefresh<T>(
	initial: T,
	enabled: boolean,
	load: (current: T, signal: AbortSignal) => Promise<T>,
): T {
	const [snapshot, setSnapshot] = useState<{ initial: T; value: T }>()
	const current =
		snapshot && snapshot.initial === initial ? snapshot.value : initial
	const refresh = useEffectEvent(async (signal: AbortSignal) => {
		try {
			const value = await load(current, signal)
			if (!signal.aborted && value !== current) setSnapshot({ initial, value })
		} catch {
			// Keep the last successful snapshot and retry on the next tick.
		}
	})

	useEffect(() => {
		if (!enabled) return

		let interval: number | undefined
		let request: AbortController | undefined

		function tick() {
			if (document.visibilityState !== 'visible') return
			request?.abort()
			request = new AbortController()
			void refresh(request.signal)
		}

		function stop() {
			window.clearInterval(interval)
			request?.abort()
		}

		function schedule(immediate: boolean) {
			if (document.visibilityState !== 'visible') return
			if (immediate) tick()
			interval = window.setInterval(tick, REFRESH_INTERVAL)
		}

		function onVisibilityChange() {
			stop()
			schedule(true)
		}

		schedule(false)
		document.addEventListener('visibilitychange', onVisibilityChange)
		return () => {
			stop()
			document.removeEventListener('visibilitychange', onVisibilityChange)
		}
	}, [initial, enabled])

	return current
}
