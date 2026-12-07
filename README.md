# LiRAYS-SCADA

[![Docker Release](https://github.com/LiRAYSgj/LiRAYS-Scada/actions/workflows/publish-and-release.yml/badge.svg)](https://github.com/LiRAYSgj/LiRAYS-Scada/actions/workflows/publish-and-release.yml)
[![Frontend tests](https://img.shields.io/github/actions/workflow/status/LiRAYSgj/LiRAYS-Scada/frontend-tests.yml?branch=main&label=frontend%20tests)](https://github.com/LiRAYSgj/LiRAYS-Scada/actions/workflows/frontend-tests.yml)
[![Backend tests](https://img.shields.io/github/actions/workflow/status/LiRAYSgj/LiRAYS-Scada/backend-tests.yml?branch=main&label=backend%20tests)](https://github.com/LiRAYSgj/LiRAYS-Scada/actions/workflows/backend-tests.yml)
[![GitHub release](https://img.shields.io/github/v/release/LiRAYSgj/LiRAYS-Scada?display_name=tag&sort=semver)](https://github.com/LiRAYSgj/LiRAYS-Scada/releases)
[![Docs](https://img.shields.io/badge/docs-help.lirays.com-0A7B83)](https://help.lirays.com)
[![Docker image](https://img.shields.io/badge/ghcr.io-lirays--scada-2496ED?logo=docker&logoColor=white)](https://ghcr.io/liraysgj/lirays-scada)
[![PyPI SDK](https://img.shields.io/pypi/v/lirays?logo=pypi&logoColor=white)](https://pypi.org/project/lirays)
[![crates.io SDK](https://img.shields.io/crates/v/lirays?logo=rust&logoColor=white)](https://crates.io/crates/lirays)
Frontend coverage: [![Coverage](https://codecov.io/gh/LiRAYSgj/LiRAYS-Scada/graph/badge.svg?flag=frontend)](https://app.codecov.io/gh/LiRAYSgj/LiRAYS-Scada?flags%5B0%5D=frontend)
Backend coverage: [![Coverage](https://codecov.io/gh/LiRAYSgj/LiRAYS-Scada/graph/badge.svg?flag=backend)](https://app.codecov.io/gh/LiRAYSgj/LiRAYS-Scada?flags%5B0%5D=backend)

LiRAYS-SCADA is a compact SCADA platform built to run on low-resource hardware while providing a friendly interface to model, visualize, and control industrial processes.

<img width="960" height="485" alt="LiRAYS-SCADA preview" src="https://github.com/user-attachments/assets/d0c77c34-0952-4852-b04f-a4b2c109c0d9" /><br>

This repository contains the SCADA backend and frontend.

SDK/client packages, proto definitions, and full documentation are maintained in separate repositories.

Visit https://help.lirays.com for full documentation.

Developers new to the codebase can start with the interactive architecture map in
[`docs/architecture/`](docs/architecture/README.md): open `docs/architecture/index.html`
in a browser to explore the system from an overview down to individual modules,
with links to the source and suggested reading paths.

## Database

Users, access tokens, views, inbound and outbound connections, and transforms are stored in a relational
database. By default it is the embedded SQLite file `{data_dir}/static.db`, so a
single binary runs without external services. Larger deployments can point the
`database` settings section at PostgreSQL, MySQL, or MariaDB instead:

```yaml
database:
  url: postgres://db.example.com:5432/lirays?sslmode=require
  user: lirays
  password: null          # prefer DATABASE_PASSWORD
  max_connections: 10
```

Use `mysql://host:3306/lirays` for MySQL and MariaDB. Each key has an environment
override: `DATABASE_URL`, `DATABASE_USER`, `DATABASE_PASSWORD`, and
`DATABASE_MAX_CONNECTIONS`. The user and password are inserted into the URL with
percent-encoding, so special characters need no escaping. TLS is configured with
the driver's URL options, for example `sslmode=verify-full&sslrootcert=/path/ca.pem`
for PostgreSQL or `ssl-mode=VERIFY_IDENTITY&ssl-ca=/path/ca.pem` for MySQL/MariaDB.

The database must exist before startup and the user needs permission to create
tables; LiRAYS creates its tables when they are missing. Real-time values,
the namespace, and sessions always stay in `data_dir`, stored with the embedded
fjall engine. Existing SQLite data is not migrated automatically when switching
to an external server.

## Inbound connection plugins

The backend includes a compile-time `simulator` plugin. Open `/swagger` on the
running server to create and manage instances; the OpenAPI document is available
at `/api-docs/openapi.json`. Swagger UI currently loads its assets from a CDN,
so the browser needs internet access. With authentication enabled, sign in as an
admin in the same browser, or use Swagger's **Authorize** button with an admin
personal access token.

Use `POST /api/inbound` with:

```json
{
  "name": "Waveform simulator",
  "plugin_type": "simulator",
  "enabled": true,
  "config": {
    "interval_ms": 100,
    "variables": [
      {
        "path": "/plant/random",
        "waveform": "random",
        "min": 0,
        "max": 100
      },
      {
        "path": "/plant/sine",
        "waveform": "sine",
        "min": 0,
        "max": 100,
        "period_ms": 5000,
        "phase_degrees": 0
      },
      {
        "path": "/plant/square",
        "waveform": "square",
        "min": 0,
        "max": 100,
        "period_ms": 5000,
        "phase_degrees": 90
      },
      {
        "path": "/plant/ramp",
        "waveform": "ramp",
        "min": 0,
        "max": 100,
        "period_ms": 10000,
        "phase_degrees": 0
      }
    ]
  }
}
```

The simulator emits one batch containing all configured variables immediately,
then every `interval_ms` milliseconds (a positive integer, default `1000`). The
interval is shared by the entire instance. Each variable defines its own absolute
namespace `path`, `waveform`, and inclusive `min` and `max`.
Equal bounds generate a constant. The list must be nonempty; paths must be
canonical, unique within the instance, and cannot be parents of other variables.
Missed ticks are skipped instead of replayed in a burst.

A `path` can expand into many variables with the namespace bulk ADD syntax in
any segment: a numeric range `[start:end]` or `[start:end:step]` (inclusive,
`start` defaults to 1) or a list of options `[A,B,C]`, with optional text before
and after the brackets. The expansion is the combination of every segment, and
each resulting variable shares the rest of the entry's configuration. For
example, `"/plant/line[1:4]/ramp[1:100]"` creates folders `line1` to `line4`
with variables `ramp1` to `ramp100` in each one. The rules above apply to the
expanded paths, and an instance can expand to at most 100,000 variables.

Bounds control generation, not constraints on the SCADA variable. Missing folders
and variables are created with an inferred type and no optional metadata.
Existing variables retain their metadata and use the normal SCADA value
validation/conversion rules. Removing a path from the configuration stops updates
to that path but does not delete its variable. Earlier flat simulator configurations
must be updated to the `variables` list format.

Supported waveforms are `random` (the default when omitted), `sine`, `square`,
and `ramp` (an ascending sawtooth). Periodic variables require a positive integer
`period_ms` and accept `phase_degrees` (default `0`; negative angles are allowed).
The sampling interval is independent of each variable's waveform period.

At phase zero, sine starts at the midpoint and rises, square starts at `max`
with a fixed 50% duty cycle, and ramp starts at `min`, rises toward `max`, then
resets to `min`. Positive phase advances the waveform. All variables share an
elapsed-time origin at the first sample; restarting an instance resets that
origin. Delayed samples use actual elapsed monotonic time, so the waveform does
not slow down when ticks are missed. Choose an interval much shorter than the
period to observe the waveform; sampling once per period can appear constant.

Values are unrounded floats. How many decimals are shown is a display setting of
the view widgets that show a numeric value (gauge, thermometer, level indicator,
slider, and 7-segment display): `Decimal Places`, default 2, from 0 to 10; integer
variables show no decimals. Simulator configurations saved with the former
`decimal_places` key still load, and the key is ignored.

- `GET /api/inbound/plugins`: compiled-in plugin types.
- `GET /api/inbound` and `GET /api/inbound/{id}`: configuration and status.
- `PUT /api/inbound/{id}`: merge only the supplied fields; set `enabled` to
  `false` to stop or `true` to start/restart the instance.
- `DELETE /api/inbound/{id}`: stop and delete the instance. Generated namespace
  variables and their last values remain available.

Updates are generic across all inbound plugins. For example,
`{"config":{"interval_ms":500}}` changes only the sampling interval, and
`{"enabled":false}` stops an instance without resending its configuration.
Configuration objects merge recursively; arrays such as `variables` are replaced
as a whole (they are not merged by index or path). A `null` value removes a key
inside `config`. Required instance fields cannot be null or removed. An empty
update `{}` is a no-op. The selected plugin validates the complete merged
configuration before anything is saved or its worker is replaced; invalid
updates leave the stored configuration and running worker unchanged.

All inbound endpoints require admin access when authentication is enabled.
Instances persist in the configured database and enabled instances resume on startup. A source or
batch-processing error stops that instance and appears in `status.last_error`;
a valid update restarts it. Plugins omitted from a subsequent build leave their
instances persisted with an error status.

The plugin contract is in `src/inbound/mod.rs`: implement `InboundPlugin` to
validate configuration and create an `InboundConnection` whose asynchronous `next_batch`
returns paths and typed values. Register factories in `builtin_plugins()` (or
supply a registry to `InboundManager`). The engine applies one batch before
requesting the next, without an unbounded queue.

**Variable limits on creation (special case).** When a batch creates a numeric
variable, the engine calls `InboundConnection::variable_params(path)` and applies the
entries named exactly `min` and `max` (numbers) as the variable's limits. Any
other name, such as `minimum` or `maximo`, is ignored, and text or boolean
variables get no limits. Limits are applied only on creation: later changes to
the plugin configuration do not update existing variables, so values outside
the original limits are rejected (edit the variable metadata instead). The
simulator returns each variable's configured `min` and `max`. Pending reads must support
cancellation. Plugins are trusted code compiled into the server, not runtime
loads. Build with `rtk cargo build --no-default-features` to omit the simulator;
the inbound interface and endpoints remain available.

## Outbound connection plugins

Outbound connections publish namespace values to external destinations. The backend
includes a compile-time `udp` plugin as an example. Use `POST /api/outbound` with:

```json
{
  "name": "UDP stream",
  "plugin_type": "udp",
  "enabled": true,
  "config": {
    "variables": ["/plant/**"],
    "mode": { "type": "subscription" },
    "target": { "host": "127.0.0.1", "port": 9000 }
  }
}
```

`variables` lists canonical paths or patterns. `*` matches any characters within
one path segment (`/plant/*/temp`, `/line*/temp`) and a whole `**` segment matches
any depth (`/plant/**`, or `/**` for the entire namespace). Patterns resolve to
existing variables by scanning only the stored subtree below their literal prefix,
and they are resolved again when folders under that prefix change, so new
variables are picked up automatically.

`mode` selects how values are read:

- `{"type": "subscription"}` sends the current values once, then every change
  of a selected variable.
- `{"type": "polling", "interval_ms": 1000}` sends the current values of all
  selected variables every interval. Missed ticks are skipped.

Values are collected while a publish is in progress and only the latest value of
each variable is kept, so a slow destination delays values without unbounded
memory. A failed publish sets `status.state` to `error` with `status.last_error`,
keeps the instance running, and retries the unsent values with a backoff of up to
30 seconds. On shutdown, inbound connections stop first, then transforms, and outbound
connections get one last short attempt to publish pending values.

`target` belongs to the plugin. The `udp` plugin sends JSON datagrams of at most
1400 bytes, splitting larger batches, without authentication or delivery
guarantees. Listen with `nc -ul 9000` to see them:

```json
{"ts":1764211200000,"values":[{"path":"/plant/temp","value":21.4}]}
```

The endpoints mirror the inbound ones (`/api/outbound`, `/api/outbound/plugins`,
`/api/outbound/{id}`), including partial updates, admin-only access, persistence
in the configured database, and restoration on startup.

The plugin contract is in `src/outbound/mod.rs`: implement `OutboundPlugin` to validate
`target` and create an `OutboundConnection` whose asynchronous `publish` sends one batch.
The engine handles variable selection, read mode, batching, and retries, and runs
at most one publish per instance at a time. Register factories in
`builtin_plugins()`. Build with `--no-default-features` to omit the `udp` example.

## Transforms

Transforms compute values from namespace variables and write the results to other
variables, for example scaling a raw signal or averaging several sensors. They were
called processors before; on startup an existing `processors` table is renamed to
`transforms` unless `transforms` already exists, so saved instances are kept. Four
built-in plugins ship, each behind a Cargo feature of the same name, all on by
default:

- `aggregate`: sum, average, minimum or maximum of a list of numeric variables.
  Variables without a value are ignored; with none, nothing is written.
- `linear_scale`: maps `in_min..in_max` onto `out_min..out_max`, optionally clamped.
- `threshold`: turns a number into a boolean that turns on at `threshold` and off
  at `threshold - hysteresis`.
- `pid`: a PID controller (`pv`, `sp` → `out`) with output limits, derivative on
  the measurement, and anti-windup. It runs periodically only and takes `dt` from
  the time between runs.

To ship only some of them, build with `--no-default-features` and list the ones to
keep, for example `--features simulator,udp,pid`. Without any, the transform engine
and its routes remain, with no plugins to choose from.

Use `POST /api/transforms` with:

```json
{
  "name": "Tank level %",
  "plugin_type": "linear_scale",
  "enabled": true,
  "config": {
    "inputs": { "input": "/plant/tank/level_raw" },
    "outputs": { "output": "/plant/tank/level_pct" },
    "params": { "in_min": 4, "in_max": 20, "out_min": 0, "out_max": 100, "clamp": true },
    "trigger": {
      "on_change": { "enabled": true, "min_interval_ms": 500 },
      "periodic": { "enabled": false }
    }
  }
}
```

- `inputs` and `outputs` bind the plugin's ports to exact paths (no `*` or `**`).
  A port holds one path (`tag`) or a list of paths (`tag_list`).
- `params` belongs to the plugin.
- `trigger` enables `on_change`, `periodic`, or both; at least one is required and
  both intervals are at least 100 ms. On change, value changes of the inputs
  inside `min_interval_ms` cause one run at the end of the window with the latest
  values, so the last change is never lost. The periodic timer is independent of
  changes. An on-change transform also runs once when it starts.

Each run reads the current input values; events only trigger runs. Missing
variables or values reach the plugin as `None`, and the plugin decides what to do.
Outputs are written as one batch through the same path as inbound values: missing
output variables, and their folders, are created with the port's type (`float`,
`integer` or `boolean`) on the first write, and created again if deleted while the
transform runs. A failed computation writes nothing; it and write errors (for
example an output path that is a folder) set `status.state` to `error` with
`status.last_error`, and the transform keeps running and recovers on a later run.

Saving a transform whose outputs feed its own inputs, directly or through other
saved transforms, is rejected with the cycle, for example
`Transform cycle: A -> B -> A`. The check runs under the same lock as every save,
so concurrent saves cannot form a cycle together. Several writers to one variable
(transforms, inbound connections, or the HMI) are allowed; the last write wins.

The endpoints mirror the inbound ones (`/api/transforms`, `/api/transforms/plugins`,
`/api/transforms/{id}`).

The plugin contract is in `src/transform/mod.rs`: implement `TransformPlugin` to
declare the input and output ports as `tag`/`tag_list` form fields (each output
accepting exactly one variable type), the `params` form, and the supported
triggers, and to create a `Transform` whose synchronous `compute` turns a `Context`
(port values and `dt`) into outputs. `reset` clears internal state; the engine
calls it after a failed computation. Register factories in `builtin_plugins()`.

`GET /api/namespace/variables?under=/plant&types=float,integer` (admin only) lists the
paths of the variables below a folder, at any depth, optionally filtered by type.

## Relations map

The **Relations** section of the designer draws which variables each inbound
connection, transform and outbound connection reads and writes, and which variables
the widgets of each view show or set: a view appears as its controls (widgets with
`write` or `readwrite` bindings, sources like inbound connections) and its displays
(`read` bindings, consumers like outbound connections). The access comes from each
widget manifest, so new widgets need no changes to the map. Orphan groups only claim
what the configuration shows, since SDK clients and scripts are invisible to it:
**No known writer**, **No known reader**, and **Not referenced**. The map is
conceptual and static: `GET /api/relations` (admin only) builds it from saved
configurations, view canvases, instance status and namespace metadata, never from
values, and the UI only requests it when the section opens or on **Refresh**.

Each kind reports its paths through `PluginKind::bindings`: transforms their bound
ports, outbound connections their `variables` patterns (resolved against the
namespace), and inbound connections `InboundPlugin::written_paths`, which returns
nothing by default. An inbound plugin whose configuration names its variables
should override it (the simulator expands its path patterns) so its outputs appear.

## Plugin configuration forms

The UI manages instances under **Integrations** without plugin-specific code.
Each plugin declares its form next to its configuration struct by overriding
`descriptor()` on `InboundPlugin`, `OutboundPlugin` or `TransformPlugin`, built from the types in
`src/plugin_form.rs`:

- Field types: `text`, `textarea`, `secret`, `number`, `boolean`, `select`,
  `tag` (a namespace path or pattern), `tag_list`, `json`, `group` (a nested
  object) and `list` (an array of objects).
- Per field: `required`, `default`, `description`, `placeholder`,
  `visible_when` (shown only while a sibling holds one of the listed values;
  hidden fields are not submitted, so plugins can keep `deny_unknown_fields`),
  `folder_drop` (for `tag`/`tag_list`: what a folder dragged from the namespace
  tree becomes: `pattern` enters `folder/**`, used by the outbound `variables`
  field, and `expand` enters the paths of the variables currently below it, used
  by transform input lists) and `accepts` (for `tag`/`tag_list`: the variable
  types that can be dropped).
- A `tag_list` with more than 50 entries is shown as a count; editing it opens a
  searchable, virtualized list.
- Without a descriptor the UI edits the configuration as raw JSON.
- For outbound plugins the form describes `target`; the engine adds `variables`
  and `mode`. For transforms it describes `params`; the engine adds `inputs` and
  `outputs` from the declared ports, and `trigger`.
- `secret` values are never returned by the instance endpoints; an update that
  omits them keeps the stored value. Secrets are supported at the top level and
  inside groups, not inside lists.

The form only guides input: the plugin's `create` remains the authoritative
validation. Add a test that the form defaults produce a valid configuration, as
the simulator and UDP plugins do.

`create` returns a `ConfigError`. Use `ConfigError::at("host", "...")` to name the
form field at fault by its dotted path (list items by index, such as
`variables.2.max`); a plain string is an error about the configuration as a whole.
The engine prefixes its sections (`target`, `params`), and a rejected save answers
`400` with `message` and, when known, `field` relative to the request body, such
as `config.target.host` or `name`. The UI shows that message under the field until
it changes, and other errors below the form.

`GET /api/plugin-collections` (admin only) lists every kind of plugin instances
with its label, the base path of its CRUD routes, and the descriptors of its
compiled-in plugins. A new kind of plugin instances (`PluginKind`) appears in the
UI by adding its manager's `collection()` to that endpoint.
