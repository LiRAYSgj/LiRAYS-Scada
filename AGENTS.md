# Agent Guide — LiRAYS-SCADA

## Scope

This file guides backend work. Another developer maintains the frontend, which
has its own instructions in `frontend/AGENTS.md` and architecture map in
`frontend/ARCHITECTURE.md`. Do not review or modify the frontend unless the task
explicitly requires it.

Also follow `/Users/alejandro/.codex/RTK.md` in this environment: prefix shell
commands with `rtk`; use `rtk proxy` when a command needs to run without filtering.

## Language

Use English for all future project work: code identifiers, comments, docstrings,
documentation, test descriptions, log and error messages, commit messages, pull
request titles and descriptions, and agent updates and responses. Follow this
convention even when a task is requested in Spanish, unless the user explicitly
requests another language. Preserve existing external contracts and identifiers
when translating would introduce a breaking change.

## Backend Architecture

LiRAYS-SCADA is a SCADA platform designed for hardware with limited resources.
The backend uses **Rust (edition 2024)**, **Tokio** for asynchronous execution,
and **Axum** for HTTP and WebSocket. The Cargo package is named `scada`.

| Location | Responsibility |
| --- | --- |
| `src/main.rs`, `src/app/mod.rs` | Entry point for the `lirays-scada` server, configuration, logging, and data directories. |
| `src/http/mod.rs`, `src/http/state.rs` | Storage and service initialization, shared state, route mounting, TLS, and graceful shutdown. |
| `src/http/resources/` | HTTP resources for authentication, views, WebSocket, documentation, and static files; also user and personal access token models and services. |
| `src/rtdata/variable.rs` | `VariableManager`: namespace tree, metadata, values, commands, cache, persistence, and event distribution. |
| `src/rtdata/store.rs` | `VariableStore` trait for namespace items and values, `WriteBatch`, the fjall implementation (`FjallStore`, one instance per directory), and `open_database`, shared with sessions. |
| `src/rtdata/{parser,utils,events,metrics}.rs` | Name parsing, namespace utilities, event construction, and metrics. |
| `src/inbound/` | Compile-time inbound connection traits, registry, and the optional waveform simulator. |
| `src/plugin_form.rs`, `src/http/resources/plugin_collections.rs` | Declarative plugin configuration forms and the endpoint listing instance collections with their forms. |
| `src/http/resources/plugin_instances.rs` | Generic `PluginManager<K: PluginKind>`: SQLite instances, partial updates, validation, worker lifecycle, and runtime status shared by every plugin kind. |
| `src/http/resources/inbound/` | Inbound `PluginKind` (batch loop) and admin routes. |
| `src/outbound/` | Compile-time outbound plugin traits, registry, and the optional UDP example. |
| `src/http/resources/outbound/` | Outbound `PluginKind`, admin routes, and the subscription/polling runner with retries. |
| `src/transform/` | Compile-time transform traits (`TransformPlugin`, `Transform`), registry, and the built-ins, each behind its own feature: `aggregate`, `linear_scale`, `threshold`, `pid`. |
| `src/http/resources/transform/` | Transform `PluginKind` (ports, params, trigger), admin routes, the on-change/periodic runner, and cycle detection between transforms. |
| `src/http/resources/namespace.rs` | Admin namespace queries for forms: variable paths below a folder, filtered by type. |
| `src/http/resources/relations.rs` | `GET /api/relations`: static lineage snapshot (instance bindings and status, view widget bindings by key, namespace paths and types); never values. |
| `src/rtdata/pattern.rs` | Namespace path patterns with `*` and `**` wildcards. |
| `src/db.rs` | Database selection from settings, connection, and portable table helpers. |
| `src/settings/` | YAML configuration and environment variables; precedence: environment, file, defaults. |
| `src/tls/` | TLS configuration and certificates. |
| `src/bin/liraysctl.rs`, `src/liraysctl/` | The `lirays` administration binary: users, tokens, configuration, service management, and metrics. |
| `Makefile`, `Dockerfile`, `packaging/`, `.github/workflows/` | Builds, distribution, installers, and CI. |

### Data and Communication

- The server handles HTTP and WebSocket on the same port (8245 by default).
  WebSocket is exposed at `/ws`; authentication and views have HTTP resources.
- Namespace commands pass from the WebSocket service to
  `VariableManager::exec_cmd`. Subscriptions receive value events and tree
  changes; do not assume a polling-only model.
- Messages use types from `lirays-scada-proto` and Protobuf encoding through
  `prost`. SDKs, proto definitions, and full documentation are maintained in
  separate repositories.
- **fjall** stores the namespace and values in `data_dir/rt_data`, accessed only
  through `VariableStore` (`src/rtdata/store.rs`); keep fjall types out of
  `VariableManager`. Namespace changes are fsynced on commit. Values are cached in memory, and pending changes are
  persisted periodically. Graceful shutdown also requests a flush.
- **SeaORM** stores users, personal access tokens, views, inbound and outbound connections, and transforms
  in SQLite (`data_dir/static.db`, default), PostgreSQL, or MySQL/MariaDB,
  selected by the `database` settings in `src/db.rs`. Schema initialization lives
  in the corresponding resources through `ensure_schema`; build tables and
  queries with SeaORM/sea-query instead of raw SQL so every backend works.
- Sessions have separate storage in `data_dir/sessions`. Optional metrics are
  written to `data_dir/metrics`.
- `AppState` shares managers through `Arc`. Authentication includes sessions,
  personal access tokens, and roles; preserve authorization checks in both
  routes and namespace commands.
- The backend embeds `frontend/build` at compile time through `include_dir!`
  and serves those files. This is a build dependency even for backend-only work.

- Inbound connections yield typed values at canonical namespace paths. `VariableManager::apply_values`
  validates a whole `ValueBatch`, creates missing folders/variables, and uses existing
  persistence and events; inbound connections and transforms write through it. Numeric variables it creates take the `min` and `max`
  entries (exactly those names) of `InboundConnection::variable_params` as limits. Stop inbound connections before the shutdown flush.
- Outbound connections select variables by path patterns, read them by event
  subscription or polling, and delegate publishing to plugins. Stop them after
  transforms and before the shutdown flush.
- Transforms bind ports to exact paths, run on change (trailing-edge window) and/or
  periodically, always read inputs with `VariableManager::snapshot` (events only
  trigger), and write outputs with `apply_values`. Saves that close a cycle between
  transforms are rejected through `PluginKind::validate_with_others`, which runs under
  the manager's lifecycle lock. Stop transforms after inbound connections.
- Swagger UI at `/swagger` documents inbound, outbound, and transform CRUD and the
  namespace variables query. The simulator, the UDP outbound example, and each built-in
  transform are selected by default Cargo features of the same name: `simulator`,
  `udp`, `aggregate`, `linear_scale`, `pid`, and `threshold`.
- Plugins describe their configuration form with `descriptor()` using
  `src/plugin_form.rs`; `GET /api/plugin-collections` exposes every instance
  collection and its forms, and the frontend renders them generically, so new
  plugins need no frontend changes. A descriptor's optional `summary` template (`with_summary`,
  such as `{target.host}:{target.port}`) names the configuration values that tell
  instances apart in the frontend tables; `PluginManager::new` rejects templates
  that point to missing, secret, or non-scalar fields.
- The relations map (`/api/relations`) reads only configuration and namespace
  metadata. Each kind reports read and written paths through `PluginKind::bindings`;
  inbound plugins whose configuration names their variables override
  `InboundPlugin::written_paths`, which must not connect or start work. View widgets
  are read generically from each saved canvas (`assetKind`, `title`, and the paths
  under each `bindings` key, plus the legacy `sourceNode`); the backend does not know
  widget manifests, so the frontend classifies bindings as reads or writes.

## Programming Style

These are the maintainer's preferences, especially for Rust:

- Keep code clean, direct, and readable. Prefer clear names and explicit control
  flow over unnecessary abstractions.
- Add comments only when strictly necessary to explain decisions, constraints,
  or behavior that the code does not explain on its own. Do not comment on
  obvious operations or narrate each step.
- Add documentation (`///` in Rust) when it provides a useful contract,
  especially for public functions used in multiple places. Do not document
  every function by default or repeat its name or signature.
- Do not extract one- or two-line helpers used in a single place merely for
  organization. Extraction makes sense when the function is reused or
  encapsulates a specific, well-defined behavior and meaningfully improves
  readability. Length alone does not justify creating a function.
- Do not add layers, traits, wrappers, or generalizations for hypothetical
  requirements. Follow the existing structure and keep changes focused on
  the task.
- Reuse before adding. Before writing new code for a feature, look for existing
  code that already does the job or can do it with a small change that breaks
  nothing else (an extra parameter, a widened type, a hook with a default, a
  helper moved to a shared module), and prefer that refactor over a parallel
  implementation. A feature should grow the code base only by what is truly new.
  If a refactor would change an external contract (API, configuration format,
  proto), say so and ask before doing it.
- Add tests when they provide real value: regressions, domain rules, validation,
  permissions, persistence, or relevant asynchronous behavior. Avoid trivial
  tests that merely reproduce the implementation, and do not automatically
  test every helper. Extend existing tests when sufficient.
- This is robust software that must not fail arbitrarily. Panics (`unwrap`,
  `expect`, `panic!`, `unreachable!`, unchecked indexing or slicing, arithmetic
  that can overflow or divide by zero) are allowed only for critical startup or
  configuration errors, before the service starts serving. Every other failure,
  including invalid client input, plugin errors, storage errors, and values
  derived from runtime data, must be handled gracefully inside the service flow:
  return an error, log it, report it in the instance status, and keep the
  service running. Validate untrusted sizes, ranges, and durations before using
  them. If an invariant truly makes a failure impossible, prefer restructuring
  the code so the type system expresses it; otherwise document the invariant
  next to the call. Tests may keep `unwrap` and `expect`.
- When changing asynchronous logic, consider lock duration and blocking work.
  Preserve consistency between the namespace, cache, persistence, and events,
  and keep slow clients isolated during event distribution.

## Workflow and Validation

- Start with the README, this map, and the affected modules; there is no need
  to read the entire repository for every task. If documentation differs from
  the code, verify the implementation and update the relevant documentation.
- `docs/architecture/content.js` holds the interactive architecture map. When a
  change moves or renames a file it links, adds a major component, or changes a
  behavior it describes, update it in the same change.
- Run `rtk git status --short` before editing and preserve others' changes.
- To run the server from the repository root:
  `rtk cargo run --bin lirays-scada -- --config settings-dev.yaml`.
  Use local development data; do not reuse production databases for tests.
- Before compiling or testing Rust, check that `frontend/build` exists.
  If missing, the UI must be built: using Node 24, run `rtk npm ci` and
  `rtk npm run build` from `frontend/`. Do not modify frontend code for a
  backend task; if this dependency fails, report the specific blocker.
- Depending on the change, use `rtk cargo fmt --check`, `rtk cargo check`, and
  `rtk cargo test <filter>`; run `rtk cargo test` when the scope warrants the
  full suite. Existing Rust tests live alongside the code in `#[cfg(test)]`
  modules. CI also collects coverage with `cargo llvm-cov`.
- Documentation-only changes do not require builds or tests. Report what
  changed and which checks were actually performed.
