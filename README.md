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

### DWD reference stations in Explore

The optional pilot covers ten German stations. Run `vp run dwd:import` once from
the project root, then reload `/explore`. Turn on **DWD** and select a station
from the list or use **Show all DWD stations** to find the purple markers. This
layer has its own clusters and leaves community counts and filters unchanged.
The switch stays hidden until a snapshot exists.

Run `vp run dwd:import --watch` in a separate terminal for an immediate refresh
followed by hourly updates. Stop it with Ctrl+C. Use one importer on the same
host as the app and point both at the same `DWD_CACHE_DIR` (default
`.cache/dwd`). The importer needs write access. The app only reads the validated
`stations.json` snapshot. No scheduler is installed.

The importer keeps seven days of
[DWD Climate Data Center observations](https://opendata.dwd.de/climate_environment/CDC/observations_germany/climate/10_minutes/air_temperature/)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It selects air
temperature at 2 m (`TT_10`, °C) and relative humidity (`RF_10`, %), normalizes
station IDs and timestamps, and preserves the DWD quality code (`QN`). It
refreshes station metadata and checks the recent archives daily for gaps and
corrections. Failed live downloads leave earlier observations available. Explore
flags a station if a live download fails, a field is missing or its latest
reading is over two hours old.

- `GET /resources/dwd/stations` returns GeoJSON with the latest readings.
- `GET /resources/dwd/stations/01766?field=TT_10` returns a series. Optional ISO
  timestamps `from` (inclusive) and `to` (exclusive) select up to seven days.
  Responses use UTC. Both resources return 503 without a usable snapshot.

#### Compare a community sensor with DWD

Open one outdoor sensor chart and select **Compare with DWD**. The map layer can
stay off. Choose an air temperature sensor in °C or relative humidity sensor in
%. For a generic temperature channel, confirm that it measures outdoor air. A
shared link such as `?dwd=01766` selects the station and still requires
confirmation for an ambiguous channel.

The selector lists stations with data in the visible sensor time range, nearest
first. Compare the distance, terrain elevation and mounting height before
interpreting differences. Both series share one scale. DWD diamonds keep their
own observation times on raw and ten-minute charts. Hourly and daily charts use
means of complete UTC intervals. Missing samples leave gaps. Monthly and yearly
charts exceed the seven-day pilot window.

Remove the comparison to restore the usual download and line controls. Adding a
second community sensor also clears the DWD selection.

With the test database configured locally, run
`vp test run dwd measurement-chart explore-loader-cache`. The tests use
synthetic DWD files and an isolated temporary directory.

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
