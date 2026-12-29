export const apiDescription = `
Use the REST API to find weather stations and other devices (called **boxes**),
read their sensors, upload measurements and manage your account.

### Read your first measurement

1. Use \`GET /api/boxes?full=true\` to find a device. Copy its \`_id\` and the \`_id\` of one of its sensors.
2. Replace \`{deviceId}\` and \`{sensorId}\` in \`GET /api/boxes/{deviceId}/sensors/{sensorId}\` with those IDs.
3. Use **Try it out** and **Execute** to request the latest reading. Check the selected server before sending requests. Changes to live data take effect immediately.

### Request conventions

- **IDs** are public strings. Copy them exactly. Sensor IDs are 24 hexadecimal characters, for example \`5bdbe70f55d0ad001a04edc9\`. Device IDs can also contain letters beyond \`f\`.
- **Timestamps** use UTC. Send RFC 3339 values ending in \`Z\`, such as \`2026-05-22T12:00:00Z\` or \`2026-05-22T12:00:00.123Z\`.
- **Request bodies** generally use \`Content-Type: application/json\`. Each operation lists the formats it accepts. Put query parameters after \`?\` in the URL.

### Authentication

- **User accounts** — Send your email address or username in \`email\` and your password in \`password\` to \`POST /api/users/sign-in\`. In **Authorize**, paste the returned \`token\` into **bearerAuth**. Swagger adds the \`Bearer\` prefix. In your own client, send \`Authorization: Bearer <token>\`.
- **Token renewal** — Send the current bearer token to \`POST /api/users/refresh-auth\` with \`{"token":"<refreshToken>"}\` in the body. Save both new tokens. Use \`POST /api/sign-out\` to revoke the session.
- **Measurement uploads** — If the device has authentication enabled, enter its key from the device security settings in **deviceApiKey**. Clients send the raw key as \`Authorization: <device-key>\` without a prefix.

Device and sensor data are available under the [PDDL 1.0](https://opendatacommons.org/licenses/pddl/summary/).
The [source code](https://github.com/openSenseMap/openSenseMap) is MIT licensed.
[Report a documentation issue](https://github.com/openSenseMap/openSenseMap/issues/new).
`

export const measurementUploadDescription = `
Send readings for one device. Replace the example sensor IDs with IDs from
\`GET /api/boxes/{deviceId}\`. If device authentication is enabled, send the raw device
key in \`Authorization\`. You can also use \`x-osem-device-api-key\` when \`Authorization\` is absent.

Omit the timestamp to use server time. For recorded readings, send the original UTC
timestamp. The server rejects readings more than 30 seconds in the future.
Locations use longitude first, then latitude and optionally height in meters above sea level.

### JSON

Select an example under **Request body**. Use \`Content-Type: application/json\`.

- **Array** — Each entry needs a \`sensor_id\` (legacy alias \`sensor\`) and a numeric \`value\`. Add \`createdAt\` and \`location\` as needed. This format supports multiple readings for the same sensor.
- **Object** — Use sensor IDs as keys. Each value can be a number, a numeric string, or an array of the form \`[value, createdAt, location]\`. You can omit trailing fields.
- **Sensor.Community (Luftdaten)** — Add \`?luftdaten=true\` to match each \`sensordatavalues\` entry by \`value_type\`. For an SDS011, \`SDS_P1\` maps to PM10 and \`SDS_P2\` to PM2.5. Only the first matching value per sensor is used.
- **hackAIR** — Add \`?hackair=true\` to map \`reading\` keys such as \`PM10_AirPollutantValue\` and \`PM2.5_AirPollutantValue\` to the corresponding sensors.

Leave both query flags out for regular JSON. Even a value of \`false\` activates a flag.
The two specialized decoders use server time and skip unmatched values.
If none of the values match a sensor and decode successfully, the request returns \`422\`.

### CSV

Use \`text/csv\` with one reading per line and no header row. The columns are
\`sensorId,value,createdAt,longitude,latitude,height\`. Only the first two are required.
Leave the third column empty to send coordinates with server time.

### senseBox binary

Send raw bytes. Concatenate up to 2,500 complete records per request.

- \`application/sbx-bytes\` uses 16 bytes per record. Decode the 24 hex digits of the sensor ID into 12 bytes in order, then append the value as a little-endian IEEE 754 float32.
- \`application/sbx-bytes-ts\` uses 20 bytes per record. Append the Unix timestamp in seconds as a little-endian unsigned 32-bit integer.

For sensor \`5bdbe70f55d0ad001a04edc9\`, a value of \`21.5\` at \`2026-05-22T12:00:00Z\`
has the following byte representation. Omit the final four bytes for the 16-byte format.

\`\`\`text
5b db e7 0f 55 d0 ad 00 1a 04 ed c9  00 00 ac 41  40 45 10 6a
\`\`\`
`
