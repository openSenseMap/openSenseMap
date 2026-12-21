import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite-plus'

// Exercise the SDK, route handlers and fixtures without the app's database setup.
export default defineConfig({
	resolve: {
		alias: { '~': fileURLToPath(new URL('../../app', import.meta.url)) },
	},
	test: {
		globals: true,
		environment: 'node',
		include: ['tests/mcp/**/*.spec.ts'],
	},
})
