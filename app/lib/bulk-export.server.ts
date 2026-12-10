export const MAX_BULK_EXPORT_ROWS = 100_000

let exportInProgress = false

export function tryAcquireBulkExport() {
	if (exportInProgress) return undefined
	exportInProgress = true

	let released = false
	return () => {
		if (released) return
		released = true
		exportInProgress = false
	}
}
