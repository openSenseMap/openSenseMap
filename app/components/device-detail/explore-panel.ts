export const compactExploreQuery =
	'(width < 48rem), (pointer: coarse) and (height < 32rem)'

export const compactExplorePanelClass =
	'pointer-events-auto absolute inset-x-0 bottom-0 z-40 flex h-[min(72dvh,calc(100dvh-3.5rem))] min-h-0 flex-col rounded-t-2xl border-t bg-background text-foreground shadow-lg pb-[env(safe-area-inset-bottom)]'

export function compactExploreMapPadding({ clientHeight }: HTMLElement) {
	const panelHeight = Math.max(
		0,
		Math.floor(Math.min(clientHeight * 0.72, clientHeight - 56)),
	)
	const remainingMapHeight = clientHeight - panelHeight

	return {
		top: Math.min(56, Math.floor(remainingMapHeight / 2)),
		bottom: panelHeight + 8,
		left: 16,
		right: 16,
	}
}
