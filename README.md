![openSenseMap](https://github.com/openSenseMap/frontend/blob/dev/public/img/openSenseMap.png)

This repository contains the code of the
[_openSenseMap_](https://opensensemap.org).

<img width="1510" height="858" alt="Screenshot OSeM" src="https://github.com/user-attachments/assets/70da4cff-1751-4a13-89e8-607a5198df37">

![](https://status.opensensemap.org/api/badge/2/uptime?style=for-the-badge)
![](https://status.opensensemap.org/api/badge/13/uptime?labelPrefix=Staging+&style=for-the-badge)

## Project setup

If you do need to set the project up locally yourself, feel free to follow these
instructions:

### System Requirements

- [Vite+](https://viteplus.dev/guide/) (global `vp` CLI)
- [git](https://git-scm.com/) >= 2.38.0
- [Docker](https://www.docker.com) >= 27.0.0

This project uses [Vite+](https://viteplus.dev/) as its single entry point for
runtime management, package management and running tasks (dev server, tests,
linting, formatting). Vite+ automatically installs and uses the Node.js version
pinned in [.node-version](./.node-version) and the package manager of the
project (npm), so you do not need to install Node.js, npm or a Node version
manager such as nvm separately.

Install the global `vp` CLI:

```bash
# macOS / Linux
curl -fsSL https://vite.plus | bash

# Windows (PowerShell)
irm https://vite.plus/ps1 | iex
```

Afterwards open a new shell and verify the installation with `vp help`. You can
check the resolved Node.js version with `vp env current`. See the
[Vite+ guide](https://viteplus.dev/guide/) for further details.

### Variables

You can configure the API endpoint using the following environmental variables:

| ENV          | Default value                                            |
| ------------ | -------------------------------------------------------- |
| OSEM_API_URL | https://api.opensensemap.org                             |
| DATABASE_URL | `postgresql://postgres:postgres@localhost:5432/postgres` |
| GPXZ_API_URL | `https://api-eu.gpxz.io/v1/elevation/points`             |
| GPXZ_API_KEY | `YOUR_GPXZ_API_KEY`                                      |

You can create a copy of `.env.example`, rename it to `.env` and set the values.
To run a local development version, adjust `OSEM_API_URL` to the one given
above. Elevation lookup additionally requires a GPXZ API key.

### Setup Steps

1. Clone the repo: `git clone https://github.com/openSenseMap/openSenseMap`
2. Copy `.env.example` into `.env`
3. Run `vp install` to install dependencies. This also sets up the Git commit
   hooks (see [Linting and formatting](#linting-and-formatting)).
4. Optionally run `docker compose up` to start a docker container running your
   local postgres DB (`docker compose up -d` for running container in
   background)
   - If it is the first time doing this, you may need to bootstrap the database
     by running `vp run db:setup`
   - If you want some example data run `vp run db:seed`. **WARNING**: Do not run
     this on a production database. It will delete all existing data.
5. Run `vp run dev` to start the local server

### Optional read-only MCP endpoint

Set `MCP_PUBLIC_ORIGIN=http://localhost:3000` in your local `.env` and restart
the app. Leave it unset to disable MCP. In a client that supports Streamable
HTTP, add `http://localhost:3000/api/mcp` as a server. Select **Model Context
Protocol (MCP)** at `/docs` for the configured URL and tool descriptions. The
client supplies the model. The endpoint needs no API key and only returns
station data for boxes marked public that have not been archived.

Try asking “Which outdoor stations within 5 km of 51.96° N, 7.63° E measured
PM2.5 in the past hour?” The corresponding `search_boxes` arguments are

```json
{
	"near": { "latitude": 51.96, "longitude": 7.63, "radiusMeters": 5000 },
	"phenomenon": "pm25",
	"exposure": "outdoor",
	"maxAgeMinutes": 60,
	"limit": 5
}
```

- `search_boxes` accepts a name, tag, exposure, phenomenon ID or alias,
  freshness threshold, and either `near` or `bbox` (west, south, east, north).
  Use `mode: "count"` for the exact number of matching stations. List mode
  returns up to 20 stations and previews five matching sensors per station. When
  `hasMoreSensors` is true, use `get_box_info` for the full sensor list.
- `get_box_info` takes a `boxId`. It returns 20 sensors at a time. Pass
  `nextSensorOffset` as `sensorOffset` for the next page. A reading older than
  `maxAgeMinutes` (default 1440) is marked stale.
- `get_sensor_data` takes a `boxId`, `sensorId`, optional ISO timestamps `from`
  (inclusive) and `to` (exclusive), and `resolution`. The default is hourly
  buckets for the past 24 hours. Choose `raw` for individual measurements (up to
  48 hours), `10m`, `1h`, `1d` for UTC buckets or `summary` for one summary over
  retained raw measurements (up to 31 days). Requests over 200 points return an
  error. Empty buckets appear in `missingBuckets`. Buckets available only as
  continuous aggregates have unknown observation times and sample counts. Values
  retain the original sensor unit.
- `get_platform_stats` reports estimated device and measurement totals across
  the platform and the last minute's measurement count.
- `export_data` takes a `boxId`, `sensorId`, inclusive `from`, exclusive `to`
  and `format` (`csv` by default, or `json`). It returns a download URL, unit,
  retained row count and first and last row timestamps. No rows means a null
  URL. Split requests longer than 31 days or larger than 100,000 rows.

Open the returned URL to stream `observedAt` and `value` from
`GET /api/mcp/download`. A missing value appears as an empty CSV cell or JSON
null. Each request checks current public access and reads the database again.
New readings or retention can change the result. Check the response against
`X-Row-Count` and discard interrupted downloads. Each process permits two
simultaneous downloads for up to 30 seconds each. No export files are stored.

#### Historical archive

Set `MCP_ARCHIVE_ORIGIN` to the origin of a trusted public daily archive for
this instance and restart to enable two additional tools. Use HTTPS or a local
HTTP preview such as `http://127.0.0.1:8080`. The archive will receive the
public box ID, sanitized current name, date and requested sensor ID. No archive
requests are made when this setting is absent.

- `archive_get_box_data` takes a `boxId` and a completed UTC `date` such as
  `2025-01-01`. It lists up to 20 sensor IDs and units per page. Continue with
  `sensorOffset` as for `get_box_info`.
- `archive_get_sensor_data` takes a `boxId`, `sensorId`, inclusive `from` and
  exclusive `to` over at most seven completed UTC days. Both IDs must match the
  local public station and the daily metadata. Results include daily and overall
  statistics for available readings. Set `includeReadings` to true for up to 200
  individual observations. Each `fullDayCsv` link covers its entire UTC day even
  if the requested interval is shorter.

For example, after checking the IDs, ask “Compare the daily PM2.5 averages for
this sensor from 2025-01-01T00:00:00Z to 2025-01-04T00:00:00Z. Identify any
missing files and include links to the daily CSVs.”

Check `fileCoverage` and each day's status before interpreting the summary.
Missing metadata can also mean the box was renamed. The reader uses the current
station name for the directory and never guesses a different ID. When metadata
includes a count, the reader checks it against the full daily CSV. A count
mismatch, changed units, ambiguous ID or upstream failure returns a tool error.
Each call reads one file at a time with a 15-second deadline, 128 KiB per
metadata file, 1 MiB per CSV and 4 MiB total after decompression.

#### Limits and tests

Use the external origin including scheme and port, without a path. Requests with
a different Origin are denied. The endpoint accepts POST bodies up to 16 KiB,
allows four concurrent tool calls per process and cancels local queries after
five seconds. MCP requests and downloads share a limit of 600 requests per
minute per process, with 60 per client. All callers share one anonymous quota
unless `MCP_TRUST_PROXY=true`. Only enable that setting if all traffic comes
through a trusted proxy that overwrites `X-Real-IP`. Monitor
`osem_mcp_tool_duration_seconds` at `/metrics`.

Run `vp test run --config tests/mcp/vitest.config.ts` for the SDK and download
tests with isolated fixtures. With the local test database configured, run
`vp test run tests/db/models/public-observations.server.spec.ts` to exercise
PostGIS, TimescaleDB and the measurement cursor.

### Linting and formatting

This project uses [Vite+](https://viteplus.dev/) to run
[Oxlint](https://oxc.rs/docs/guide/usage/linter.html) and
[Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) too. Their configuration
lives in `vite.config.ts` and extends
[@epic-web/config/](https://github.com/epicweb-dev/config).

Check formatting, linting and types (route types need to be generated first for
the type check to work):

```bash
vp run typegen
vp check
```

`vp check` runs the format check first and stops if there are formatting issues;
linting only runs once formatting passes. To fix formatting issues run:

```bash
vp fmt . --write
```

A pre-commit hook installed by `vp install` (via `vp config`) runs these checks
on your staged files and fixes what it can. You can manage it with
`vp hooks status`, `vp hooks disable` and `vp hooks enable`.

Editor integration is provided by the recommended Vite Plus Extension Pack and
Oxc extension listed in `.vscode/extensions.json`.

Exemplary VSCode config:

```JSON
{
  "editor.formatOnSave": true,
  "editor.formatOnSaveMode": "file",
  "editor.codeActionsOnSave": {
    "source.fixAll.oxc": "always"
  },
  "oxc.enable": true,
  "oxc.fmt.configPath": "./vite.config.ts",
  "oxc.fmt.disableNestedConfig": true,
  "oxc.configPath": "./vite.config.ts",
  "oxc.disableNestedConfig": true,
  "[typescript]": {
    "editor.defaultFormatter": "oxc.oxc-vscode"
  },
  "[typescriptreact]": {
    "editor.defaultFormatter": "oxc.oxc-vscode",
    "editor.tabSize": 2
  },
}
```

### Contributing

We welcome all kind of constructive contributions to this project. If you have
ideas, suggestions or plan to implement a new feature, please open a new
[GitHub discussion](https://github.com/openSenseMap/frontend/discussions) to
connect to us and other contributers.

If you implement a new feature or change something, please create an issue.

Afterwards follow these steps:

1. Fork this repository
2. Create your feature branch (`git checkout -b feat/my-new-feature`)
3. Make and commit your changes
4. Push to the branch (`git push origin feat/my-new-feature`)
5. Create a new pull request against this repository's `dev` branch, linking
   your issue.

#### Phenomenon metadata

Sensor records and device schemas may include `sensorWikiType` (sensor type
metadata), `sensorWikiPhenomenon` (canonical phenomenon ID), and
`sensorWikiUnit` (canonical unit ID). Despite their historical names, new-device
matching can fill the latter two from the bundled
[phenomenon catalog](./app/lib/sensor-wiki/aliases.json) (see its
[contribution guide](./app/lib/sensor-wiki/PHENOMENON_CATALOG.md)), and Explore
uses the same catalog for filtering.

#### How the repository is organized

```shell
├frontend
├── .github
├── app/
│   ├── components/                 reusable UI components like buttons, alerts, etc.
│   |	├── routes/					follows the structure of app/routes for route-specific components (use sparingly!)
│   ├── emails/                     email templates
│   ├── routes/                     pages and layouts making up the application using the components
│   |   ├── ...
│   ├── lib/                        shared utility / 3rd party code that "does stuff"™️
│   ├── services/                   domain-specific stuff, business logic like a measurement service
│   ├── models/                     mostly plain types, interfaces, classes, schemas (not database)
│   ├── db/                         app-related database specifics
│   |   ├── drizzle/
│   |   |   ├── meta/
│   |   |   ├── 0000_xyz.sql
│   └── index.js.map
├── public							public assets (favicons, etc.)
├── scripts
│   ├── db/                         database utility scripts (e.g. seed)
│   |   ├── migrate.ts
│   |   ├── seed.ts
│   |   ├── ...
├── tests/                          follows the structure of app/ for tests of corresponding file(s)
│   ├── components
│   ├── routes
│   |   ├── api
│   |   ├── ...
│   ├── lib
│   ├── ...
└── ...
```

#### openSenseMap API

The api is implemented using
[Remix resource routes](https://remix.run/docs/en/main/guides/resource-routes).
Resource routes may not export a component but only
[loaders](https://remix.run/docs/en/main/route/loader) (for `GET` requests) and
[actions](https://remix.run/docs/en/main/route/action) (for `POST`, `PUT`,
`DELETE` etc) and therefore live in `.ts` (not `.tsx`) files. All resource
routes start with `api` (e.g. `api.user.ts` for `/api/user`).

The api logic is shared with the frontend. Therefore api routes should not
implement the actual business logic of an endpoint. They are responsible for
checking the request for validity and for transforming the data into the correct
output format. Logic should be implemented in corresponding services, that may
be used by loaders/ actions of page routes that access the same functionality.

For example: User registration is possible from both the api and the frontend.
The logic for it is implemented in `lib/user.service.ts` and it is being used by
both `api.user.ts` (resource route) as well as `explore.register.tsx` (page
route), preventing duplication of common logic while also providing the
flexibility to adjust the outputs to the needs of the respective use case.

##### Documenting an API Route

API route documentation is generated from route-local `zod-openapi` definitions.
Each API route can export an `openapi` object that describes the route's OpenAPI
path item. Request bodies, response bodies, path parameters, query parameters,
and headers should be described with Zod schemas wherever possible.

The main benefit of this approach is that schemas can be shared between
validation and documentation. This keeps the OpenAPI documentation closer to the
actual implementation and reduces the risk of outdated docs.

The generated OpenAPI specification is rendered using
[Swagger UI](https://swagger.io/tools/swagger-ui/). When testing the API during
development, do not forget to change the server to the
[Development Server](http://localhost:3000). To authorize a user, provide the
token obtained after sign-in. You can copy and paste the token into the value
field and then hit the authorize button.

##### zod-openapi Example

Here's an example of how to document an API route using `zod-openapi`:

```typescript
import { z } from 'zod'
import { type ZodOpenApiPathItemObject } from 'zod-openapi'
import { type Route } from './+types/api.users.$id'

const UserPathParamsSchema = z.object({
	id: z.string().min(1).meta({
		description: 'Unique identifier of the user',
		example: '12345',
	}),
})

const UserSchema = z
	.object({
		id: z.string().meta({
			description: 'Unique identifier of the user',
			example: '12345',
		}),
		name: z.string().meta({
			description: "User's display name",
			example: 'John Doe',
		}),
		email: z.string().email().meta({
			description: "User's email address",
			example: 'john.doe@example.com',
		}),
		createdAt: z.string().datetime().meta({
			description: 'Account creation timestamp',
			example: '2023-01-15T10:30:00.000Z',
		}),
	})
	.meta({
		id: 'User',
		description: 'User information object',
	})

const NotFoundErrorSchema = z
	.object({
		code: z.literal('Not Found'),
		message: z.literal('User not found'),
		error: z.literal('User not found'),
	})
	.meta({ id: 'NotFoundError' })

const InternalServerErrorSchema = z
	.object({
		code: z.literal('Internal Server Error'),
		message: z.literal('Internal server error'),
		error: z.literal('Internal server error'),
	})
	.meta({ id: 'InternalServerError' })

export const openapi: ZodOpenApiPathItemObject = {
	get: {
		tags: ['Users'],
		summary: 'Get user by ID',
		description: 'Retrieve a single user by their unique identifier',

		requestParams: {
			path: UserPathParamsSchema,
		},

		responses: {
			200: {
				description: 'User retrieved successfully',
				content: {
					'application/json': {
						schema: UserSchema,
					},
				},
			},
			404: {
				description: 'User not found',
				content: {
					'application/json': {
						schema: NotFoundErrorSchema,
					},
				},
			},
			500: {
				description: 'Internal server error',
				content: {
					'application/json': {
						schema: InternalServerErrorSchema,
					},
				},
			},
		},
	},
}

export async function loader({ params }: Route.LoaderArgs) {
	const { id } = params

	try {
		const user = await getUserById(id)

		if (!user) {
			return StandardResponse.notFound('User not found')
		}

		const parsed = await UserSchema.safeParseAsync(user)

		if (!parsed.success) {
			return StandardResponse.internalServerError()
		}

		return StandardResponse.ok(parsed.data)
	} catch (error) {
		return StandardResponse.internalServerError('Internal server error')
	}
}
```

The exported `openapi` object is picked up automatically when generating the
OpenAPI specification. Prefer defining reusable Zod schemas for request bodies,
response bodies, path parameters, query parameters, and shared error responses.

Use `.meta(...)` to add OpenAPI-specific metadata such as descriptions,
examples, component ids, and formatting hints. For route parameters, prefer
`requestParams` over manually writing OpenAPI `parameters`, because it allows
the parameters to be described directly with Zod schemas.

#### Testing

Tests are placed in the [tests/](./tests/) folder whose structure is similar to
the [app/](./app/) folder. When adding a test, use the same name as the file you
are testing but change the file extension to `.spec.ts`, e.g. when creating
tests for [`./app/utils`](./app/utils.ts) name the test file
[`./tests/utils.spec.ts`](./tests/utils.spec.ts).

To run the tests, make sure you have a working database connection (e.g. by
running `docker compose up` with the corresponding environment variables to use
your local database). Then simply run `vp test`.

## License

[MIT](LICENSE) - openSenseLab 2026
