// Content of the interactive architecture map.
//
// Every diagram is a "view". Nodes may drill into another view through `drill`.
// Coordinates are in a 1200 x 700 canvas; `w`/`h` default to 200 x 64.
// File paths are relative to the repository root. Keep them in sync with the code:
// when a file moves, update its path here (the page flags nothing automatically).
//
// Node `kind` picks the color: ui, server, core, storage, plugin, external, tooling.

window.ARCH = {
  repo: {
    github: "https://github.com/LiRAYSgj/LiRAYS-Scada/blob/main/",
    // Relative path from this page to the repository root, for "local" links.
    local: "../../",
  },

  views: {
    // =====================================================================
    // LEVEL 0
    // =====================================================================
    overview: {
      title: "System overview",
      level: 0,
      intro:
        "LiRAYS-SCADA is a single Rust binary (<code>lirays-scada</code>) that serves an embedded SvelteKit SPA, " +
        "an HTTP API and a WebSocket on the same port (8245 by default). The heart of the system is the " +
        "<b>real-time core</b>: a namespace tree of folders and typed variables whose values live in memory, " +
        "are persisted to fjall, and are pushed as events to every subscriber. Everything else either feeds it, " +
        "reads from it, or administers it. Click a box to read about it; boxes with a <b>⤵</b> open a deeper diagram.",
      groups: [
        { label: "Clients", x: 20, y: 20, w: 270, h: 660 },
        { label: "lirays-scada process (Rust · Tokio · Axum)", x: 310, y: 20, w: 625, h: 660 },
        { label: "Outside the process", x: 955, y: 20, w: 225, h: 660 },
      ],
      nodes: [
        {
          id: "frontend", label: "Web UI (SvelteKit SPA)", sub: "frontend/", kind: "ui", x: 45, w: 220, y: 110, drill: "frontend",
          summary: "Designer (views, namespace tree, integrations) and runtime screens for operators.",
          details:
            "<p>A client-only SvelteKit 2 + Svelte 5 app compiled with <code>adapter-static</code> into <code>frontend/build</code>. " +
            "The backend embeds that folder at compile time and serves it, so the UI and API share one origin.</p>" +
            "<p>It talks to the backend through two channels: <b>REST</b> for views, auth and plugin instances, and the " +
            "<b>WebSocket</b> for everything about the namespace (browse, create, read, write, subscribe).</p>",
          files: ["frontend/ARCHITECTURE.md", "frontend/src/routes/(app)/+layout.svelte", "frontend/src/lib/core/ws/tag-stream-client.ts"],
        },
        {
          id: "sdk", label: "SDK & external clients", sub: "Python / Rust SDKs, scripts", kind: "external", x: 45, w: 220, y: 300,
          summary: "Programs that speak the same WebSocket protocol as the UI.",
          details:
            "<p>The SDKs (<code>lirays</code> on PyPI and crates.io) and the Protobuf definitions (<code>lirays-scada-proto</code>) live in separate repositories. " +
            "They connect to <code>/ws</code> and send the same <code>Command</code> messages as the browser, authenticating with a " +
            "personal access token (<code>Authorization: Bearer pat_…</code>).</p>",
          files: ["Cargo.toml", "src/http/resources/ws/service.rs"],
        },
        {
          id: "cli", label: "Admin CLI (lirays)", sub: "src/bin/liraysctl.rs", kind: "tooling", x: 45, w: 220, y: 490, drill: "tooling",
          summary: "Local administration binary: users, tokens, settings, service restart, metrics.",
          details:
            "<p>A second binary in the same crate. It does <b>not</b> call the HTTP API: it reads the same settings file and opens the " +
            "relational database directly to manage admin/operator users and personal access tokens, edits the settings file, restarts the OS service and tails the metrics files.</p>",
          files: ["src/bin/liraysctl.rs", "src/liraysctl/mod.rs", "src/liraysctl/args.rs"],
        },
        {
          id: "startup", label: "Startup & settings", sub: "src/app, src/settings", kind: "server", x: 340, w: 230, y: 80, drill: "startup",
          summary: "Reads configuration, creates data directories, wires every manager, starts and stops the server.",
          details:
            "<p><code>main.rs</code> → <code>app::run()</code> → <code>http::run_http_server()</code>. Configuration comes from a YAML file " +
            "(<code>--config</code>) with environment-variable overrides; the order of initialization and shutdown matters and is described one level down.</p>",
          files: ["src/main.rs", "src/app/mod.rs", "src/settings/mod.rs", "src/http/mod.rs"],
        },
        {
          id: "http", label: "HTTP & WebSocket server", sub: "src/http (Axum)", kind: "server", x: 340, y: 230, w: 230, drill: "http",
          summary: "One Axum router: REST resources, /ws, Swagger, and the embedded SPA as fallback.",
          details:
            "<p>All routes are mounted in <code>run_http_server</code>. Each resource folder under <code>src/http/resources/</code> exposes a " +
            "<code>mount()</code> function and its handlers. Handlers reach the managers through the shared <code>AppState</code>.</p>",
          files: ["src/http/mod.rs", "src/http/state.rs", "src/http/resources/mod.rs"],
        },
        {
          id: "auth", label: "Auth & roles", sub: "sessions · PATs · admin/operator", kind: "server", x: 690, y: 230, w: 220, drill: "auth",
          summary: "Middlewares that resolve the caller's role from a session cookie or a bearer token.",
          details:
            "<p>Two roles exist: <b>admin</b> and <b>operator</b>. Route layers <code>authenticated_only</code> and <code>admin_only</code> guard REST routes; " +
            "the WebSocket receives the role and <code>VariableManager::exec_cmd</code> rejects structural commands from operators. " +
            "With <code>auth.enabled = false</code> every caller is treated as admin.</p>",
          files: ["src/http/resources/auth/middleware.rs", "src/http/resources/auth/service.rs"],
        },
        {
          id: "rtcore", label: "Real-time core", sub: "VariableManager · src/rtdata", kind: "core", x: 340, y: 400, w: 230, h: 72, drill: "rtcore",
          summary: "Namespace tree, value cache, validation, persistence and event fan-out.",
          details:
            "<p><code>VariableManager</code> is the single owner of the namespace and its values. Every read and write — from the UI, SDKs or plugins — goes through it. " +
            "Values are kept in an in-memory cache, marked dirty, flushed periodically to fjall, and broadcast as <code>EventBatch</code>es to listeners.</p>" +
            "<p>If you only read one backend file, read <code>src/rtdata/variable.rs</code>.</p>",
          files: ["src/rtdata/variable.rs", "src/rtdata/store.rs", "src/rtdata/mod.rs"],
        },
        {
          id: "integrations", label: "Integrations engine", sub: "inbound & outbound plugins", kind: "plugin", x: 690, y: 400, w: 220, h: 72, drill: "integrations",
          summary: "Compiled-in plugins that bring data in (inbound) or send it out (outbound).",
          details:
            "<p>A generic <code>PluginManager&lt;K: PluginKind&gt;</code> stores instances in the relational DB, validates their configuration, and runs each enabled instance as a Tokio task with a live status. " +
            "Inbound instances push batches into the real-time core; outbound instances subscribe to or poll it and publish elsewhere.</p>" +
            "<p>Built-in examples: the waveform <b>simulator</b> (inbound) and <b>UDP</b> (outbound), behind Cargo features.</p>",
          files: ["src/http/resources/plugin_instances.rs", "src/inbound/mod.rs", "src/outbound/mod.rs"],
        },
        {
          id: "fjall", label: "Real-time store (fjall)", sub: "data_dir/rt_data", kind: "storage", x: 340, y: 570, w: 230,
          summary: "Embedded LSM key-value store for the namespace and last values.",
          details:
            "<p>Accessed only through the <code>VariableStore</code> trait; <code>FjallStore</code> keeps two keyspaces: <b>items</b> (namespace metadata) and <b>values</b>. " +
            "Login sessions use a separate fjall database in <code>data_dir/sessions</code>.</p>",
          files: ["src/rtdata/store.rs"],
        },
        {
          id: "reldb", label: "Relational DB (SeaORM)", sub: "SQLite · PostgreSQL · MySQL", kind: "storage", x: 690, y: 570, w: 220, drill: "reldb",
          summary: "Users, tokens, views (canvas JSON) and plugin instances.",
          details:
            "<p>Used by the HTTP resources (views CRUD, users, tokens) and the plugin managers. Defaults to the embedded SQLite file <code>data_dir/static.db</code>; the <code>database</code> settings section can point to PostgreSQL or MySQL/MariaDB. " +
            "Tables are created at startup when missing, with SeaORM / sea-query (no raw SQL) so every backend works.</p>",
          files: ["src/db.rs"],
        },
        {
          id: "sources", label: "Field data sources", sub: "PLCs, devices, simulators", kind: "external", x: 970, w: 195, y: 330,
          summary: "Whatever an inbound plugin reads from.",
          details: "<p>Today only the built-in simulator exists, which generates data instead of reading a device. Real protocol drivers would be new inbound plugins.</p>",
          files: ["src/inbound/simulator.rs"],
        },
        {
          id: "sinks", label: "Data destinations", sub: "UDP listeners, brokers, historians…", kind: "external", x: 970, w: 195, y: 470,
          summary: "Whatever an outbound plugin publishes to.",
          details: "<p>The built-in UDP plugin sends JSON datagrams to one host/port. Other destinations would be new outbound plugins.</p>",
          files: ["src/outbound/udp.rs"],
        },
      ],
      edges: [
        { from: "frontend", to: "http", label: "REST + WS", text: "The browser loads the SPA from the server, calls <code>/api/*</code> (views, auth, plugin instances) and opens one shared WebSocket on <code>/ws</code>." },
        { from: "sdk", to: "http", label: "WS (Protobuf/JSON)", text: "External clients open <code>/ws</code> and send binary Protobuf <code>Command</code>s, or JSON text messages (answers then come back as JSON)." },
        { from: "cli", to: "reldb", label: "direct DB access", text: "The CLI opens the same relational database the server uses (resolved from the settings file) to manage users and tokens. It also edits settings and restarts the service.", curve: 0.25 },
        { from: "startup", to: "http", label: "builds", text: "<code>run_http_server</code> creates the managers, the <code>AppState</code> and the router, then serves until a shutdown signal." },
        { from: "http", to: "auth", label: "route layers", text: "Every protected route has an <code>authenticated_only</code> or <code>admin_only</code> layer. For <code>/ws</code> the middleware also attaches the resolved role." },
        { from: "http", to: "rtcore", label: "exec_cmd()", text: "Each WebSocket session registers as an event listener and forwards every decoded <code>Command</code> to <code>VariableManager::exec_cmd</code>." },
        { from: "http", to: "integrations", label: "/api/inbound, /api/outbound", text: "Admin-only CRUD endpoints delegate to the inbound and outbound <code>PluginManager</code>s." },
        { from: "integrations", to: "rtcore", label: "push / subscribe", text: "Inbound instances call <code>apply_inbound_with_params</code>; outbound instances call <code>register_listener</code>, <code>resolve_patterns</code> and <code>snapshot</code>." },
        { from: "rtcore", to: "fjall", label: "VariableStore", text: "Namespace changes are written (fsynced) on commit; values are flushed in batches by the flush loop and on shutdown." },
        { from: "integrations", to: "reldb", label: "instances table", text: "Instance rows (<code>inbound</code> and <code>outbound</code> tables): id, name, plugin_type, enabled, config_json." },
        { from: "sources", to: "integrations", label: "inbound", text: "An inbound connection waits for data and yields <code>InboundBatch</code>es." },
        { from: "integrations", to: "sinks", label: "outbound", text: "An outbound connection publishes <code>OutboundBatch</code>es; failures are retried with backoff." },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Startup
    // =====================================================================
    startup: {
      title: "Startup, settings & shutdown",
      level: 1, parent: "overview",
      intro:
        "The process lifecycle, in the order it happens. Reading this first explains where every manager comes from and why plugins are stopped before the final flush.",
      nodes: [
        { id: "main", label: "main.rs", sub: "#[tokio::main]", kind: "server", x: 30, y: 60, w: 170,
          summary: "Entry point: calls scada::app::run().", details: "<p>The crate is a library (<code>src/lib.rs</code>) with two thin binaries: <code>lirays-scada</code> (this one) and <code>lirays</code> (the CLI).</p>",
          files: ["src/main.rs", "src/lib.rs"] },
        { id: "app", label: "app::run()", sub: "src/app/mod.rs", kind: "server", x: 240, y: 60, w: 190,
          summary: "Parses --config, loads RuntimeConfig, sets up logging and data directories.",
          details: "<p>Creates <code>data_dir/rt_data</code> and <code>data_dir/sessions</code>, configures <code>env_logger</code> (quieting sqlx/fjall), then calls <code>run_http_server</code> with the resolved settings. Exits with status 1 on startup errors.</p>",
          files: ["src/app/mod.rs"] },
        { id: "settings", label: "Settings loader", sub: "src/settings", kind: "server", x: 240, y: 220, w: 190,
          summary: "YAML file + environment variables + defaults → RuntimeConfig.",
          details: "<p>Precedence is <b>environment → file → default</b>, per key (<code>SettingSpec</code>). Highlights: <code>persistence.flush_ms</code> is clamped to 5 s … 24 h; TLS can auto-generate a self-signed certificate under <code>data_dir/certificates</code>; <code>auth.enabled</code> requires <code>auth.secret</code>.</p><p>See <code>settings-dev.yaml</code> for every key with its env-var name.</p>",
          files: ["src/settings/mod.rs", "src/settings/settings.rs", "settings-dev.yaml", "src/tls/mod.rs", "src/db.rs"] },
        { id: "init", label: "run_http_server()", sub: "src/http/mod.rs", kind: "server", x: 560, y: 60, w: 210, h: 72,
          summary: "Creates storage and managers in dependency order, then mounts routes.",
          details: "<ol><li>Connect relational DB and <code>ensure_schema</code> (outbound, inbound, users, patokens, views).</li><li><code>Metrics</code>, then <code>VariableManager</code> (opens fjall, loads cache) and its flush loop.</li><li><code>ViewManager</code>, <code>UserManager</code>, <code>PATokenManager</code>, <code>SessionManager</code> (+ purge loop).</li><li>Inbound and outbound <code>PluginManager</code>s with the compiled-in plugin registries.</li><li><code>AppState</code> and the router.</li><li>Bind the port, then <code>restore()</code> enabled plugin instances.</li><li>Serve (TLS optional) with graceful shutdown.</li></ol>",
          files: ["src/http/mod.rs", "src/http/state.rs"] },
        { id: "state", label: "AppState", sub: "Arc-shared managers", kind: "server", x: 900, y: 60, w: 190,
          summary: "The bag of managers every handler receives.",
          details: "<p>Fields: <code>var_manager</code>, <code>inbound</code>, <code>outbound</code>, <code>views</code>, <code>users</code>, <code>patoken_manager</code>, <code>session_manager</code>, and <code>auth</code> (<code>AuthConfig</code>). All are <code>Arc</code>s so handlers clone cheaply.</p>",
          files: ["src/http/state.rs"] },
        { id: "restore", label: "restore()", sub: "PluginManager", kind: "plugin", x: 560, y: 260, w: 210,
          summary: "Starts every enabled instance stored in the DB.",
          details: "<p>Runs after the port is bound. An instance whose plugin is not compiled into this binary, or whose config no longer validates, is kept in the DB and shown with an <b>error</b> status instead of failing startup.</p>",
          files: ["src/http/resources/plugin_instances.rs"] },
        { id: "serve", label: "axum::serve", sub: "HTTP or HTTPS", kind: "server", x: 900, y: 260, w: 190,
          summary: "Serves until SIGTERM / SIGINT (or Ctrl-C).",
          details: "<p>With TLS enabled a small <code>TlsIncoming</code> listener wraps rustls; failed handshakes are logged and skipped.</p>",
          files: ["src/http/mod.rs", "src/tls/mod.rs"] },
        { id: "shutdown", label: "Graceful shutdown", sub: "order matters", kind: "core", x: 650, y: 450, w: 240, h: 72,
          summary: "Stop inbound → stop outbound → flush dirty values.",
          details: "<p>Inbound stops first so no new values arrive; outbound then gets a last chance (≤ 1 s) to publish what is queued; finally <code>flush_dirty_now()</code> persists the cache. Keep this order when adding new background components.</p>",
          files: ["src/http/mod.rs", "src/http/resources/outbound/runner.rs", "src/rtdata/variable.rs"] },
      ],
      edges: [
        { from: "main", to: "app", label: "calls", text: "Single call; all logic lives in the library." },
        { from: "app", to: "settings", label: "load_runtime_config", text: "Settings are resolved once at startup into a <code>RuntimeConfig</code>." },
        { from: "app", to: "init", label: "run_http_server(...)", text: "Receives host, port, directories, DB config, TLS, metrics, flush interval and auth parameters." },
        { from: "init", to: "state", label: "builds", text: "All managers are wrapped in <code>Arc</code> and stored in <code>AppState</code>." },
        { from: "init", to: "restore", label: "after bind", text: "Instances start only once the listener is bound, so a port conflict never leaves plugins running." },
        { from: "restore", to: "serve", label: "then", text: "Serving starts after restoration." },
        { from: "serve", to: "shutdown", label: "on signal", text: "<code>with_graceful_shutdown</code> runs the shutdown sequence; it is repeated defensively after <code>serve</code> returns." },
      ],
    },

    // =====================================================================
    // LEVEL 1 — HTTP
    // =====================================================================
    http: {
      title: "HTTP & WebSocket server",
      level: 1, parent: "overview",
      intro:
        "One Axum <code>Router</code> built in <code>run_http_server</code>. Each resource folder contributes routes through its own <code>mount()</code>; unknown paths fall back to the embedded SPA.",
      nodes: [
        { id: "router", label: "Router", sub: "src/http/mod.rs", kind: "server", x: 480, y: 30, w: 220,
          summary: "Mount order: ws, views, inbound, outbound, plugin-collections, auth, docs, static fallback.",
          details: "<p>Every resource is mounted with a clone of <code>Arc&lt;AppState&gt;</code>. Response envelopes (<code>ApiResponse</code>, <code>ApiResponseEmpty</code>) live in <code>src/http/response.rs</code>.</p>",
          files: ["src/http/mod.rs", "src/http/response.rs"] },
        { id: "ws", label: "/ws", sub: "resources/ws", kind: "server", x: 20, y: 200, w: 200,
          summary: "WebSocket session: commands in, responses and events out.",
          details: "<p><code>handle_ws_session</code> registers a listener on the <code>VariableManager</code>, then <code>select!</code>s between client messages and event batches. Binary frames are Protobuf; text frames are JSON and switch the session to JSON replies. Each session keeps its own <code>subscribed_set</code> and <code>get_tree_changes</code> flag, and <code>should_send()</code> filters events per session.</p>",
          files: ["src/http/resources/ws/mod.rs", "src/http/resources/ws/service.rs", "src/rtdata/mod.rs"] },
        { id: "views", label: "/api/views", sub: "resources/views", kind: "server", x: 250, y: 200, w: 200,
          summary: "Canvas views CRUD, paging, and the runtime entry-point view.",
          details: "<p>Reads require any authenticated role; writes are admin-only. A view stores its whole canvas as <code>canvas_json</code>; one view can be flagged <code>is_entry_point</code> (what operators see first).</p>",
          files: ["src/http/resources/views/mod.rs", "src/http/resources/views/service.rs", "src/http/resources/views/model.rs"] },
        { id: "plugins", label: "/api/inbound · /api/outbound · /api/plugin-collections", sub: "admin-only", kind: "plugin", x: 490, y: 200, w: 260, h: 72,
          summary: "Generic instance CRUD per plugin kind plus form descriptors.",
          details: "<p>Same handlers shape for both kinds: list, get, create, update (recursive JSON merge), delete, and <code>/plugins</code>. <code>/api/plugin-collections</code> returns every collection with its plugins' form descriptors so the UI can render forms generically.</p>",
          files: ["src/http/resources/inbound/mod.rs", "src/http/resources/inbound/service.rs", "src/http/resources/outbound/mod.rs", "src/http/resources/outbound/service.rs", "src/http/resources/plugin_collections.rs"],
          drill: "integrations" },
        { id: "authr", label: "/api/auth/*", sub: "setup · login · status · logout", kind: "server", x: 900, y: 200, w: 220,
          summary: "First-admin setup, login (session cookie), status and logout.",
          details: "<p>Public routes. <code>status</code> tells the SPA whether auth is enabled, whether setup is needed and the current role.</p>",
          files: ["src/http/resources/auth/mod.rs", "src/http/resources/auth/service.rs"], drill: "auth" },
        { id: "docs", label: "/swagger · /api-docs/openapi.json", sub: "resources/docs (utoipa)", kind: "server", x: 140, y: 30, w: 240,
          summary: "OpenAPI document and Swagger UI.",
          details: "<p>Built with <code>utoipa</code> from the <code>#[utoipa::path]</code> attributes on the handlers. Covers inbound, outbound, plugin collections and views, with a bearer security scheme. Swagger UI assets load from a CDN.</p>",
          files: ["src/http/resources/docs/mod.rs", "src/http/resources/docs/service.rs"] },
        { id: "static", label: "Static fallback", sub: "include_dir!(frontend/build)", kind: "ui", x: 820, y: 30, w: 250,
          summary: "Serves the compiled SPA embedded in the binary.",
          details: "<p><b>Build dependency:</b> <code>frontend/build</code> must exist before <code>cargo build</code>, even for backend-only work. Unknown paths resolve to <code>index.html</code> so client routes deep-link correctly.</p>",
          files: ["src/http/resources/static_files/mod.rs", "src/http/resources/static_files/service.rs"] },
        { id: "mw", label: "Auth middlewares", sub: "authenticated_only · admin_only", kind: "server", x: 560, y: 400, w: 240,
          summary: "Route layers that resolve the role and reject unauthorized calls.", drill: "auth",
          details: "<p>Bearer PAT first, otherwise the <code>lirays_session</code> cookie, refreshing the session transparently when the access part expired.</p>",
          files: ["src/http/resources/auth/middleware.rs"] },
        { id: "vm", label: "VariableManager", sub: "real-time core", kind: "core", x: 20, y: 400, w: 200, drill: "rtcore",
          summary: "Executes namespace commands and emits events.", details: "<p>See the real-time core diagram.</p>", files: ["src/rtdata/variable.rs"] },
      ],
      edges: [
        { from: "router", to: "ws", label: "mount", text: "<code>GET /ws</code> with <code>authenticated_only</code>." },
        { from: "router", to: "views", label: "mount", text: "Mixed per-method layers: GET → authenticated, POST/PUT/DELETE → admin." },
        { from: "router", to: "plugins", label: "mount", text: "Whole sub-router guarded by <code>admin_only</code>." },
        { from: "router", to: "authr", label: "mount", text: "Public endpoints." },
        { from: "router", to: "docs", label: "mount", text: "Public endpoints." },
        { from: "router", to: "static", label: "fallback", text: "Anything not matched above." },
        { from: "ws", to: "vm", label: "exec_cmd · events", text: "Commands are executed with the session's role; event batches are filtered by <code>should_send</code> before being written to the socket." },
        { from: "views", to: "mw", label: "layers", text: "" },
        { from: "plugins", to: "mw", label: "admin_only", text: "" },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Auth
    // =====================================================================
    auth: {
      title: "Authentication & roles",
      level: 1, parent: "overview",
      intro:
        "Auth is optional (<code>auth.enabled</code>). When it is off, every request is treated as <b>admin</b>. When it is on, a caller is identified by a personal access token or a session cookie, and gets one of two roles.",
      nodes: [
        { id: "mw", label: "Middlewares", sub: "auth/middleware.rs", kind: "server", x: 420, y: 40, w: 220,
          summary: "authenticated_only / admin_only route layers.",
          details: "<p><code>_extract_role</code>: if there is an <code>Authorization: Bearer</code> header it must be a valid PAT; otherwise the <code>lirays_session</code> cookie is checked, and when its access claims expired the session is refreshed and a new cookie is returned with the response. For <code>/ws</code> the role is stored in an <code>AuthContext</code> request extension.</p>",
          files: ["src/http/resources/auth/middleware.rs", "src/http/state.rs"] },
        { id: "endpoints", label: "Auth endpoints", sub: "setup · login · status · logout", kind: "server", x: 60, y: 40, w: 230,
          summary: "Create the first admin, log in/out, report status.",
          details: "<p>On a fresh install with auth enabled, the SPA is redirected to <code>/auth/setup</code> until an admin exists.</p>",
          files: ["src/http/resources/auth/service.rs", "frontend/src/routes/(app)/+layout.ts", "frontend/src/routes/(guest)/auth/setup/+page.svelte"] },
        { id: "sessions", label: "SessionManager", sub: "fjall · data_dir/sessions", kind: "storage", x: 320, y: 250, w: 240,
          summary: "Server-side sessions with access/refresh TTLs, revocation and purge.",
          details: "<p>Sessions are stored in their own fjall database (keys <code>user_session:*</code> and a per-user index). Tokens inside are signed with <code>auth.secret</code>; TTLs come from <code>auth.access_ttl</code> / <code>auth.refresh_ttl</code>. A loop purges expired sessions every 12 h. Cookies are <code>Secure</code> when TLS is on.</p>",
          files: ["src/http/resources/auth/session/mod.rs", "src/http/resources/auth/session/session.rs", "src/http/resources/auth/session/token.rs"] },
        { id: "pat", label: "PATokenManager", sub: "patoken/", kind: "server", x: 640, y: 250, w: 220,
          summary: "Personal access tokens for SDKs and scripts.",
          details: "<p>Format <code>pat_&lt;id&gt;.&lt;secret&gt;</code>. Only an Argon2 hash of the secret is stored, with an expiry and a role. Created and revoked from the CLI.</p>",
          files: ["src/http/resources/patoken/service.rs", "src/http/resources/patoken/model.rs", "src/liraysctl/tokens.rs"] },
        { id: "users", label: "UserManager", sub: "user/", kind: "server", x: 40, y: 250, w: 220,
          summary: "Users table with Argon2 password hashes and a role.",
          details: "<p><code>Role</code> is <code>admin</code> or <code>operator</code>. Operators are managed from the CLI.</p>",
          files: ["src/http/resources/user/model.rs", "src/http/resources/user/service.rs", "src/liraysctl/users.rs"] },
        { id: "roles", label: "Role checks in exec_cmd", sub: "rtdata/variable.rs", kind: "core", x: 820, y: 40, w: 230, drill: "rtcore",
          summary: "Operators can read, write values and subscribe, but not change the namespace.",
          details: "<p>ADD, ADD_BULK, DEL and EDIT_META return <i>Unauthorized</i> for operators. LIST, GET, SET, SUB and UNSUB are allowed. Keep authorization checks in both the routes and the namespace commands.</p>",
          files: ["src/rtdata/variable.rs"] },
        { id: "reldb", label: "Relational DB", sub: "users · patokens", kind: "storage", x: 340, y: 450, w: 220, drill: "reldb",
          summary: "Where users and tokens live.", details: "", files: ["src/db.rs"] },
      ],
      edges: [
        { from: "endpoints", to: "sessions", label: "create / revoke", text: "Login verifies the password with <code>UserManager</code> and creates a session; logout revokes it." },
        { from: "endpoints", to: "users", label: "verify password", text: "" },
        { from: "mw", to: "pat", label: "Bearer pat_…", text: "<code>PATokenManager::verify</code> returns the token's role." },
        { from: "mw", to: "sessions", label: "cookie", text: "<code>session_claims</code>, or <code>refresh_session</code> when the access part expired." },
        { from: "mw", to: "roles", label: "role → /ws", text: "For WebSocket upgrades the role travels in <code>AuthContext</code> and is passed into every <code>exec_cmd</code> call." },
        { from: "pat", to: "reldb", label: "patokens table", text: "" },
        { from: "users", to: "reldb", label: "users table", text: "" },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Real-time core
    // =====================================================================
    rtcore: {
      title: "Real-time core (src/rtdata)",
      level: 1, parent: "overview",
      intro:
        "<code>VariableManager</code> owns the namespace (folders and typed variables), the latest value of each variable, and the event stream. It is generic over a <code>VariableStore</code> so tests can swap storage. Two deeper diagrams follow the life of a value and the layout of the namespace.",
      nodes: [
        { id: "vm", label: "VariableManager", sub: "rtdata/variable.rs", kind: "core", x: 470, y: 250, w: 240, h: 80,
          summary: "The central component. Start here.",
          details: "<p>Fields worth knowing: <code>values_cache</code> (RwLock&lt;HashMap&lt;path, CachedValue&gt;&gt;), <code>dirty_values</code>, <code>event_senders</code>, and two mutexes: <code>namespace_write</code> (serializes structural changes) and <code>persistence_write</code> (serializes flushes and deletes).</p><p>Public surface: <code>exec_cmd</code>, <code>apply_inbound(_with_params)</code>, <code>register_listener</code>, <code>resolve_patterns</code>, <code>snapshot</code>, <code>flush_dirty_now</code>, <code>start_flush_loop</code>.</p>",
          files: ["src/rtdata/variable.rs"] },
        { id: "cmds", label: "exec_cmd()", sub: "ADD · ADD_BULK · DEL · EDIT_META · LIST · GET · SET · SUB · UNSUB", kind: "core", x: 60, y: 60, w: 300, h: 72, drill: "rt-namespace",
          summary: "Dispatches one Protobuf Command and returns a Response.",
          details: "<p>One <code>match</code> on <code>CommandType</code>. Structural commands are admin-only and take <code>namespace_write</code>. SET validates against cached constraints, updates the cache, marks values dirty and broadcasts. SUB/UNSUB only mutate the caller's per-session subscription state.</p>",
          files: ["src/rtdata/variable.rs"] },
        { id: "cache", label: "Value cache", sub: "values_cache · CachedValue", kind: "core", x: 60, y: 260, w: 240, drill: "rt-write-path",
          summary: "Latest value + type + constraints for every variable, in memory.",
          details: "<p>Loaded from storage at startup (<code>load_cache_from_storage</code>). GET reads only from here. <code>CachedValue</code> carries dtype, min/max, options and max_len used by <code>validate_constraints</code>.</p>",
          files: ["src/rtdata/utils.rs", "src/rtdata/variable.rs"] },
        { id: "flush", label: "Dirty set & flush loop", sub: "flush_ms (≥ 5 s)", kind: "core", x: 60, y: 450, w: 240, drill: "rt-write-path",
          summary: "Coalesces writes; last value wins; retried on failure.",
          details: "<p>Every SET / inbound value is recorded in <code>dirty_values</code>. <code>start_flush_loop</code> calls <code>flush_dirty_now</code> every <code>persistence.flush_ms</code>; a failed write puts the pending values back without overwriting newer ones. Shutdown calls it once more.</p>",
          files: ["src/rtdata/variable.rs"] },
        { id: "events", label: "Event fan-out", sub: "register_listener · broadcast_batch", kind: "core", x: 840, y: 60, w: 260,
          summary: "Each listener gets a bounded queue (256 batches); slow ones drop batches.",
          details: "<p><code>broadcast_batch</code> uses <code>try_send</code>: a full queue drops the batch for that listener only, and closed listeners are removed. This keeps a slow client from blocking writers. Event constructors (<code>extract_add_event</code>, <code>extract_del_event</code>, <code>extract_edit_event</code>) live in <code>events.rs</code>.</p>",
          files: ["src/rtdata/variable.rs", "src/rtdata/events.rs", "src/rtdata/mod.rs"] },
        { id: "store", label: "VariableStore / FjallStore", sub: "rtdata/store.rs", kind: "storage", x: 470, y: 470, w: 240, drill: "rt-namespace",
          summary: "Storage trait with an items keyspace and a values keyspace.",
          details: "<p>Keep fjall types out of <code>VariableManager</code>: add methods to the trait instead. <code>apply_items</code> fsyncs namespace changes; <code>write_values</code> is async and durable; <code>apply_atomic</code> is used by deletes. <code>open_database</code> refuses directories left by the former sled engine.</p>",
          files: ["src/rtdata/store.rs"] },
        { id: "helpers", label: "Parser · pattern · utils", sub: "bulk names, wildcards, paths", kind: "core", x: 840, y: 260, w: 260,
          summary: "Pure helpers used by commands and plugins.",
          details: "<ul><li><code>parser.rs</code>: bulk-name syntax <code>name[1:10:2]</code>, <code>name[a,b]</code> (capped by <code>MAX_REPEATED_NAMES</code>).</li><li><code>pattern.rs</code>: <code>PathPattern</code> with <code>*</code> (one segment) and <code>**</code> (any depth).</li><li><code>utils.rs</code>: <code>normalize_path</code>, ancestors, parent/name split.</li></ul>",
          files: ["src/rtdata/parser.rs", "src/rtdata/pattern.rs", "src/rtdata/utils.rs"] },
        { id: "metrics", label: "Metrics", sub: "data_dir/metrics", kind: "tooling", x: 840, y: 450, w: 260,
          summary: "Optional timing counters per command type and event stats.",
          details: "<p>Enabled with <code>metrics.real_time</code> (rolling snapshot file) and/or <code>metrics.historic</code> (CSV). The CLI's <code>watch-metrics</code> reads them.</p>",
          files: ["src/rtdata/metrics.rs", "src/liraysctl/metrics.rs"] },
        { id: "clients", label: "WS sessions & plugins", sub: "callers", kind: "external", x: 470, y: 60, w: 240,
          summary: "Who calls into the core.", details: "<p>WebSocket sessions call <code>exec_cmd</code>; inbound plugins call <code>apply_inbound_with_params</code>; outbound plugins call <code>register_listener</code>, <code>resolve_patterns</code> and <code>snapshot</code>.</p>",
          files: ["src/http/resources/ws/service.rs", "src/http/resources/inbound/mod.rs", "src/http/resources/outbound/runner.rs"] },
      ],
      edges: [
        { from: "clients", to: "cmds", label: "commands", text: "" },
        { from: "clients", to: "vm", label: "apply_inbound / snapshot", text: "" },
        { from: "cmds", to: "vm", label: "part of", text: "<code>exec_cmd</code> is a method of <code>VariableManager</code>." },
        { from: "vm", to: "cache", label: "read/write", text: "All value reads and writes go through the cache." },
        { from: "cache", to: "flush", label: "mark dirty", text: "Changed values are inserted into <code>dirty_values</code> in the same critical section." },
        { from: "flush", to: "store", label: "write_values", text: "Batch of the latest value per variable." },
        { from: "vm", to: "store", label: "apply_items / apply_atomic", text: "Structural changes are written immediately and fsynced." },
        { from: "vm", to: "events", label: "broadcast", text: "Value and tree-change events are broadcast after the change is committed." },
        { from: "events", to: "clients", label: "EventBatch", text: "Each listener receives <code>Arc&lt;EventBatch&gt;</code> through its own mpsc channel." , curve: -0.2},
        { from: "vm", to: "helpers", label: "uses", text: "" },
        { from: "vm", to: "metrics", label: "record_*", text: "" },
      ],
    },

    "rt-write-path": {
      title: "Life of a value (write path)",
      level: 2, parent: "rtcore",
      intro:
        "What happens when a value changes, whether it comes from a WebSocket SET or an inbound plugin batch. Follow the arrows top to bottom.",
      nodes: [
        { id: "set", label: "SET command", sub: "WS client", kind: "external", x: 60, y: 40, w: 220,
          summary: "A client writes values to existing variables.", details: "<p>Allowed for operators too. Unknown variables fail the whole command.</p>", files: ["src/http/resources/ws/service.rs"] },
        { id: "inb", label: "Inbound batch", sub: "plugin task", kind: "plugin", x: 680, y: 40, w: 240,
          summary: "A plugin yields values for canonical paths.", details: "<p>Unlike SET, missing folders and variables are <b>created</b> with an inferred type. Numeric variables created this way take <code>min</code>/<code>max</code> from <code>variable_params()</code>.</p>", files: ["src/inbound/mod.rs", "src/http/resources/inbound/mod.rs"] },
        { id: "setvals", label: "set_vals()", sub: "validate → cache → dirty", kind: "core", x: 60, y: 180, w: 220,
          summary: "Validate every value first, then apply.",
          details: "<p>Holds the cache write lock, validates all values with <code>validate_constraints</code> (a failure leaves every value untouched and emits nothing), then updates the cache and the dirty set and returns an <code>EventBatch</code>.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "applyin", label: "apply_inbound_with_params()", sub: "validate → create → cache → dirty", kind: "core", x: 680, y: 180, w: 280,
          summary: "All-or-nothing batch application with auto-creation.",
          details: "<p>Takes <code>namespace_write</code>. Rejects non-canonical paths, non-finite floats, a variable used as a folder, and conflicts — before writing anything. New items are written with <code>apply_items</code>; then values go to the cache and dirty set. Tree-change events for created items precede the value events.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "validate", label: "validate_constraints()", sub: "dtype · min/max · options · max_len", kind: "core", x: 360, y: 180, w: 250,
          summary: "Normalizes the incoming value to the variable's type.",
          details: "<p>Numeric: checks min/max, keeps integer dtype (float input is cast). Text: checks options and max length. Boolean: accepts bool or non-zero numbers.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "cache", label: "values_cache", sub: "in memory", kind: "core", x: 370, y: 350, w: 220,
          summary: "Now holds the new value.", details: "<p>GET and <code>snapshot()</code> read from here immediately.</p>", files: ["src/rtdata/utils.rs"] },
        { id: "dirty", label: "dirty_values", sub: "path → latest", kind: "core", x: 680, y: 350, w: 220,
          summary: "Pending persistence, last write wins.", details: "", files: ["src/rtdata/variable.rs"] },
        { id: "bcast", label: "broadcast_batch()", sub: "events", kind: "core", x: 60, y: 350, w: 220,
          summary: "Pushes VarValue events to every listener.", details: "<p>Called after <code>set_vals</code> (from <code>exec_cmd</code>) and at the end of <code>apply_inbound_with_params</code>, which sends tree-change events for created items first, then the value events. Non-blocking; per-listener queues of 256 batches.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "flush", label: "flush_dirty_now()", sub: "every flush_ms + on shutdown", kind: "core", x: 680, y: 520, w: 220,
          summary: "Writes the dirty set to the values keyspace.", details: "<p>Takes <code>persistence_write</code>, swaps out the dirty map, writes it, and on error restores entries that were not overwritten meanwhile.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "fjall", label: "fjall values keyspace", sub: "key = full path", kind: "storage", x: 680, y: 660, w: 220, h: 54,
          summary: "Durable last value.", details: "<p>Read back into the cache at the next startup.</p>", files: ["src/rtdata/store.rs"] },
        { id: "subs", label: "Subscribers", sub: "WS sessions · outbound runners", kind: "external", x: 60, y: 520, w: 220,
          summary: "Filter and forward events.", details: "<p>WS sessions apply <code>should_send</code>; outbound runners keep the latest value per selected path.</p>", files: ["src/rtdata/mod.rs", "src/http/resources/outbound/runner.rs"] },
      ],
      edges: [
        { from: "set", to: "setvals", label: "exec_cmd", text: "The WebSocket session forwards the decoded SET command." },
        { from: "inb", to: "applyin", label: "run loop", text: "The inbound task applies each batch before asking for the next one." },
        { from: "setvals", to: "validate", label: "each value", text: "" },
        { from: "applyin", to: "validate", label: "each value", text: "" },
        { from: "setvals", to: "cache", label: "update", text: "Only after every value validated." },
        { from: "applyin", to: "cache", label: "update", text: "New items are written to storage first, then cache entries are added and values set." },
        { from: "cache", to: "dirty", label: "mark", text: "Same critical section as the cache update." },
        { from: "dirty", to: "flush", label: "periodic", text: "" },
        { from: "flush", to: "fjall", label: "write_values", text: "" },
        { from: "setvals", to: "bcast", label: "EventBatch", text: "<code>exec_cmd</code> broadcasts the batch returned by <code>set_vals</code>." },
        { from: "bcast", to: "subs", label: "mpsc", text: "" },
      ],
    },

    "rt-namespace": {
      title: "Namespace model & storage layout",
      level: 2, parent: "rtcore",
      intro:
        "The namespace is a tree of folders and variables addressed by absolute paths like <code>/plant/line1/temp</code>. Messages are defined in <code>lirays-scada-proto</code> (separate repo). This view shows how structural commands map to storage keys.",
      nodes: [
        { id: "proto", label: "Protobuf messages", sub: "lirays-scada-proto · namespace.v1", kind: "external", x: 40, y: 40, w: 260,
          summary: "Command, Response, Event, ItemMeta, Value…",
          details: "<p>Used by the backend through <code>prost</code> and by the frontend through <code>@lirays/scada-proto</code>. <code>ItemMeta</code> describes a folder or variable (type, unit, min/max, options, max_len).</p>",
          files: ["Cargo.toml", "frontend/package.json"] },
        { id: "add", label: "ADD / ADD_BULK", sub: "add_items · add_bulk", kind: "core", x: 40, y: 200, w: 260,
          summary: "Create items under a parent; bulk names expand.",
          details: "<p>Missing ancestors are created. Everything is staged (batch + pending cache) and committed only once the whole command validated, so a failing ADD leaves no trace. <code>ADD_BULK</code> takes a <code>NamespaceNode</code> tree (what the UI's Namespace Builder sends).</p>",
          files: ["src/rtdata/variable.rs", "src/rtdata/parser.rs"] },
        { id: "del", label: "DEL", sub: "del_items", kind: "core", x: 40, y: 480, w: 260,
          summary: "Delete items and their subtrees atomically.",
          details: "<p>Takes both <code>namespace_write</code> and <code>persistence_write</code> (so it waits for an in-flight flush), removes items and values with <code>apply_atomic</code>, and drops cache and dirty entries — re-creating a path never resurrects old values.</p>",
          files: ["src/rtdata/variable.rs"] },
        { id: "edit", label: "EDIT_META · LIST", sub: "edit_variables · list_path", kind: "core", x: 40, y: 340, w: 260,
          summary: "Change variable metadata; list one folder level.",
          details: "<p>LIST returns the direct children of a folder (the UI tree loads lazily). EDIT_META updates metadata and the cached constraints and emits a tree-change event.</p>",
          files: ["src/rtdata/variable.rs"] },
        { id: "items", label: "items keyspace", sub: "key = parent/\\0name → ItemMeta", kind: "storage", x: 470, y: 200, w: 280, h: 72,
          summary: "One entry per folder/variable.",
          details: "<p>Examples: <code>/\\0plant</code>, <code>/plant/\\0line1</code>, <code>/plant/line1/\\0temp</code>. The <code>\\0</code> separator makes a prefix scan of <code>/plant/</code> return the whole subtree, which DEL and wildcard pattern resolution rely on.</p>",
          files: ["src/rtdata/variable.rs", "src/rtdata/store.rs"] },
        { id: "values", label: "values keyspace", sub: "key = /full/path → Value", kind: "storage", x: 470, y: 380, w: 280,
          summary: "Last persisted value per variable.", details: "", files: ["src/rtdata/store.rs"] },
        { id: "tree", label: "TreeChanged events", sub: "events.rs", kind: "core", x: 860, y: 200, w: 260,
          summary: "Folder / variable added, removed or edited.",
          details: "<p>Clients that subscribed to <code>EVENT_TYPE_TREE_CHANGE</code> receive these; the UI tree reconciles incrementally from them.</p>",
          files: ["src/rtdata/events.rs", "frontend/src/lib/features/tree/tree-remote-reconcile.ts"] },
        { id: "patterns", label: "resolve_patterns()", sub: "PathPattern", kind: "core", x: 860, y: 380, w: 260,
          summary: "Expands * and ** to existing variable paths.",
          details: "<p>Exact patterns are checked directly; wildcard patterns scan only the subtree under their literal prefix. Used by outbound connections.</p>",
          files: ["src/rtdata/pattern.rs", "src/rtdata/variable.rs"] },
      ],
      edges: [
        { from: "proto", to: "add", label: "Command", text: "" },
        { from: "add", to: "items", label: "apply_items (fsync)", text: "" },
        { from: "del", to: "items", label: "apply_atomic", text: "" },
        { from: "del", to: "values", label: "apply_atomic", text: "" },
        { from: "edit", to: "items", label: "read / update", text: "" },
        { from: "add", to: "tree", label: "extract_add_event", text: "", curve: -0.2 },
        { from: "patterns", to: "items", label: "scan_items(prefix)", text: "" },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Integrations
    // =====================================================================
    integrations: {
      title: "Integrations engine (plugins)",
      level: 1, parent: "overview",
      intro:
        "Plugins are compiled into the binary (no dynamic loading). A <b>plugin</b> is a factory registered at startup; an <b>instance</b> is a stored configuration of a plugin that runs as a task. The same generic manager handles every <b>kind</b> of plugin (today: inbound and outbound).",
      nodes: [
        { id: "kind", label: "PluginKind trait", sub: "plugin_instances.rs", kind: "plugin", x: 460, y: 40, w: 240,
          summary: "What a family of plugins must define: table, label, prepare(), run().",
          details: "<p>Associated types <code>Plugin</code> (the factory trait object) and <code>Prepared</code> (a validated instance). <code>prepare</code> validates without side effects; <code>run</code> executes until cancelled and reports through a <code>watch</code> channel of <code>InstanceStatus</code>.</p>",
          files: ["src/http/resources/plugin_instances.rs"] },
        { id: "manager", label: "PluginManager<K>", sub: "persistence + lifecycle", kind: "plugin", x: 460, y: 200, w: 240, h: 76,
          summary: "CRUD in the DB, validation, one Tokio task per enabled instance.",
          details: "<ul><li><code>save</code>: merges partial updates recursively (arrays replace), validates with <code>prepare</code>, writes the row, restarts the task.</li><li><code>delete</code>: removes the row and stops the task; namespace variables are kept.</li><li><code>restore</code>/<code>shutdown</code>: at startup / exit.</li><li>Panics inside a plugin are caught and turned into an error status.</li><li>Secret fields are redacted in responses (<code>redact_secrets</code>).</li></ul>",
          files: ["src/http/resources/plugin_instances.rs", "src/plugin_form.rs"] },
        { id: "inkind", label: "InboundConnections", sub: "resources/inbound", kind: "plugin", x: 120, y: 360, w: 230, drill: "inbound-pipeline",
          summary: "Kind for sources: run loop = next_batch → apply_inbound.", details: "<p>Table <code>inbound</code>, routes under <code>/api/inbound</code>. Any error stops the instance with an error status.</p>",
          files: ["src/http/resources/inbound/mod.rs", "src/http/resources/inbound/service.rs"] },
        { id: "outkind", label: "OutboundConnections", sub: "resources/outbound", kind: "plugin", x: 810, y: 360, w: 230, drill: "outbound-pipeline",
          summary: "Kind for destinations: selection + read mode + retries.", details: "<p>Table <code>outbound</code>, routes under <code>/api/outbound</code>. The engine owns <code>variables</code> and <code>mode</code>; the plugin only sees <code>target</code>.</p>",
          files: ["src/http/resources/outbound/mod.rs", "src/http/resources/outbound/runner.rs", "src/http/resources/outbound/service.rs"] },
        { id: "inreg", label: "Inbound plugins", sub: "src/inbound · builtin_plugins()", kind: "plugin", x: 120, y: 520, w: 230,
          summary: "InboundPlugin factories + InboundConnection trait.", details: "<p>Only <code>simulator</code> today (feature <code>simulator</code>). Register new plugins in <code>builtin_plugins()</code>.</p>",
          files: ["src/inbound/mod.rs", "src/inbound/simulator.rs"] },
        { id: "outreg", label: "Outbound plugins", sub: "src/outbound · builtin_plugins()", kind: "plugin", x: 810, y: 520, w: 230,
          summary: "OutboundPlugin factories + OutboundConnection trait.", details: "<p>Only <code>udp</code> today (feature <code>udp</code>).</p>",
          files: ["src/outbound/mod.rs", "src/outbound/udp.rs"] },
        { id: "form", label: "Form descriptors", sub: "plugin_form.rs", kind: "plugin", x: 460, y: 520, w: 240,
          summary: "Plugins describe their config form declaratively.",
          details: "<p><code>PluginDescriptor</code> + <code>FormField</code> (<code>FieldKind</code>: text, textarea, secret, number, boolean, select, tag, tag list, JSON, group, list; plus <code>visible_when</code>, <code>folder_as_pattern</code>). The UI renders these generically, so <b>a new plugin needs no frontend change</b>. The form is guidance; <code>create()</code> is the authoritative validation.</p>",
          files: ["src/plugin_form.rs", "src/http/resources/plugin_collections.rs"], drill: "fe-integrations" },
        { id: "db", label: "inbound / outbound tables", sub: "relational DB", kind: "storage", x: 860, y: 40, w: 230, drill: "reldb",
          summary: "id, name, plugin_type, enabled, config_json.", details: "", files: ["src/http/resources/plugin_instances.rs"] },
        { id: "vm", label: "VariableManager", sub: "real-time core", kind: "core", x: 120, y: 40, w: 230, drill: "rtcore",
          summary: "Shared by every instance through Arc.", details: "", files: ["src/rtdata/variable.rs"] },
      ],
      edges: [
        { from: "kind", to: "manager", label: "K: PluginKind", text: "The manager is generic; each kind gets its own instance of it (<code>InboundManager</code>, <code>OutboundManager</code>)." },
        { from: "inkind", to: "kind", label: "implements", text: "" },
        { from: "outkind", to: "kind", label: "implements", text: "" },
        { from: "manager", to: "db", label: "rows", text: "" },
        { from: "inreg", to: "inkind", label: "Plugin = dyn InboundPlugin", text: "" },
        { from: "outreg", to: "outkind", label: "Plugin = dyn OutboundPlugin", text: "" },
        { from: "inreg", to: "form", label: "descriptor()", text: "", curve: 0.2 },
        { from: "outreg", to: "form", label: "descriptor() for target", text: "The outbound kind wraps the plugin's <code>target</code> form with the shared <code>variables</code> and <code>mode</code> fields.", curve: -0.2 },
        { from: "manager", to: "vm", label: "passes Arc to run()", text: "" },
      ],
    },

    "inbound-pipeline": {
      title: "Inbound pipeline",
      level: 2, parent: "integrations",
      intro: "From a configuration saved in the UI to values appearing in the namespace. The simulator is the reference implementation to copy.",
      nodes: [
        { id: "api", label: "POST/PUT /api/inbound", sub: "InstanceInput / InstanceUpdate", kind: "server", x: 40, y: 60, w: 230,
          summary: "Admin creates or updates an instance.", details: "<p>Body: <code>name</code>, <code>plugin_type</code>, <code>enabled</code>, <code>config</code>. Updates merge recursively.</p>", files: ["src/http/resources/inbound/service.rs"] },
        { id: "save", label: "PluginManager::save", sub: "under lifecycle lock", kind: "plugin", x: 400, y: 60, w: 240,
          summary: "Merge → prepare → write row → restart task.", details: "", files: ["src/http/resources/plugin_instances.rs"] },
        { id: "create", label: "InboundPlugin::create", sub: "e.g. SimulatorPlugin", kind: "plugin", x: 790, y: 60, w: 240,
          summary: "Validate config and build an InboundConnection.", details: "<p>Must not start background work. The simulator expands bulk paths (cap 100 000 variables), validates waveforms, bounds and decimals.</p>", files: ["src/inbound/mod.rs", "src/inbound/simulator.rs"] },
        { id: "task", label: "InboundConnections::run", sub: "Tokio task", kind: "plugin", x: 400, y: 250, w: 240,
          summary: "Loop: select!(cancel, next_batch).", details: "<p><code>biased</code> select so cancellation wins. One batch is fully applied before the next is requested.</p>", files: ["src/http/resources/inbound/mod.rs"] },
        { id: "next", label: "next_batch()", sub: "InboundConnection", kind: "plugin", x: 790, y: 250, w: 240,
          summary: "Waits for data; must be cancellation-safe.", details: "<p>Should not return empty batches in a busy loop. The simulator ticks on a Tokio interval and skips missed ticks.</p>", files: ["src/inbound/mod.rs", "src/inbound/simulator.rs"] },
        { id: "params", label: "variable_params(path)", sub: "optional", kind: "plugin", x: 790, y: 420, w: 240,
          summary: "min / max for variables the batch creates.", details: "<p>Only keys named exactly <code>min</code> and <code>max</code>, only for numeric variables, only on creation.</p>", files: ["src/inbound/mod.rs"] },
        { id: "apply", label: "apply_inbound_with_params", sub: "VariableManager", kind: "core", x: 400, y: 420, w: 240, drill: "rt-write-path",
          summary: "All-or-nothing apply; auto-creates items.", details: "", files: ["src/rtdata/variable.rs"] },
        { id: "status", label: "InstanceStatus", sub: "running · stopped · error", kind: "plugin", x: 40, y: 420, w: 230,
          summary: "Shown in GET /api/inbound and the UI.", details: "<p>An apply or source error sets <code>error</code> with <code>last_error</code> and ends the task; the admin fixes the config and saves again.</p>", files: ["src/http/resources/plugin_instances.rs"] },
      ],
      edges: [
        { from: "api", to: "save", label: "", text: "" },
        { from: "save", to: "create", label: "prepare()", text: "" },
        { from: "save", to: "task", label: "start_task", text: "" },
        { from: "task", to: "next", label: "await", text: "" },
        { from: "next", to: "task", label: "InboundBatch", text: "", curve: 0.3 },
        { from: "task", to: "apply", label: "", text: "" },
        { from: "apply", to: "params", label: "for new paths", text: "" },
        { from: "task", to: "status", label: "watch::Sender", text: "" },
      ],
    },

    "outbound-pipeline": {
      title: "Outbound pipeline",
      level: 2, parent: "integrations",
      intro: "How the engine selects variables, collects changes and hands batches to a plugin, without ever losing the latest value.",
      nodes: [
        { id: "cfg", label: "Outbound config", sub: "variables · mode · target", kind: "plugin", x: 40, y: 40, w: 240,
          summary: "Engine settings + plugin target.", details: "<p><code>variables</code>: paths or patterns (<code>*</code>, <code>**</code>). <code>mode</code>: <code>subscription</code> (on change) or <code>polling</code> with <code>interval_ms</code>. <code>target</code>: plugin-specific, validated by <code>OutboundPlugin::create</code>.</p>", files: ["src/http/resources/outbound/runner.rs", "src/http/resources/outbound/mod.rs"] },
        { id: "sel", label: "Selection", sub: "patterns → paths, pending values", kind: "plugin", x: 420, y: 200, w: 260,
          summary: "Tracks selected paths and the latest unsent value of each.", details: "<p>Re-resolves patterns at most once per event drain when the tree changes, so variables created later are picked up. <code>restore()</code> re-queues a failed batch without overwriting newer values.</p>", files: ["src/http/resources/outbound/runner.rs"] },
        { id: "events", label: "register_listener()", sub: "subscription mode", kind: "core", x: 40, y: 200, w: 240, drill: "rtcore",
          summary: "Event batches from the real-time core.", details: "<p>Queued batches are drained together each time.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "poll", label: "snapshot()", sub: "polling mode / initial read", kind: "core", x: 40, y: 420, w: 240,
          summary: "Current values of the selected paths.", details: "<p>In subscription mode it is also read once at start so destinations get initial values.</p>", files: ["src/rtdata/variable.rs"] },
        { id: "run", label: "runner::run", sub: "select! loop", kind: "plugin", x: 420, y: 420, w: 260,
          summary: "One publish in flight; events keep flowing meanwhile.", details: "<p>Branches: cancel, publish finished, retry timer, poll tick, new events. On failure: status <code>error</code>, backoff 1 s doubling up to 30 s. On cancel: one last publish attempt within 1 s.</p>", files: ["src/http/resources/outbound/runner.rs"] },
        { id: "publish", label: "OutboundConnection::publish", sub: "e.g. UdpConnection", kind: "plugin", x: 820, y: 420, w: 260,
          summary: "Send one OutboundBatch (timestamp + values).", details: "<p>Must be cancellation-safe. The UDP plugin splits batches into JSON datagrams below a typical MTU.</p>", files: ["src/outbound/mod.rs", "src/outbound/udp.rs"] },
        { id: "dest", label: "Destination", sub: "network, broker…", kind: "external", x: 820, y: 580, w: 260,
          summary: "", details: "", files: [] },
      ],
      edges: [
        { from: "cfg", to: "sel", label: "patterns", text: "" },
        { from: "events", to: "sel", label: "apply()", text: "" },
        { from: "poll", to: "sel", label: "read_current()", text: "" },
        { from: "sel", to: "run", label: "take_batch()", text: "", curve: -0.35 },
        { from: "run", to: "publish", label: "", text: "" },
        { from: "publish", to: "dest", label: "", text: "" },
        { from: "run", to: "sel", label: "restore() on error", text: "", curve: -0.35 },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Relational DB
    // =====================================================================
    reldb: {
      title: "Relational database",
      level: 1, parent: "overview",
      intro: "Configuration-like data that is not real-time. Selected by the <code>database</code> settings in <code>src/db.rs</code>; each resource creates its own table when missing (<code>ensure_schema</code>).",
      nodes: [
        { id: "dbrs", label: "DatabaseConfig", sub: "src/db.rs", kind: "storage", x: 460, y: 40, w: 240,
          summary: "SQLite by default, or PostgreSQL / MySQL / MariaDB.", details: "<p>Builds the connection URL (credentials percent-encoded), connects, and provides portable helpers such as <code>create_table_if_missing</code> and <code>large_text</code>.</p>", files: ["src/db.rs"] },
        { id: "views", label: "views", sub: "ViewManager", kind: "storage", x: 60, y: 260, w: 200,
          summary: "id, name, description, is_entry_point, canvas_json, timestamps.", details: "<p>The canvas is opaque JSON produced by the frontend editor.</p>", files: ["src/http/resources/views/model.rs", "src/http/resources/views/service.rs"] },
        { id: "users", label: "users", sub: "UserManager", kind: "storage", x: 300, y: 260, w: 200,
          summary: "username, password_hash, role.", details: "", files: ["src/http/resources/user/model.rs"] },
        { id: "pat", label: "patokens", sub: "PATokenManager", kind: "storage", x: 540, y: 260, w: 200,
          summary: "id, token_hash, role, expiry.", details: "", files: ["src/http/resources/patoken/model.rs"] },
        { id: "inst", label: "inbound / outbound", sub: "PluginManager<K>", kind: "storage", x: 780, y: 260, w: 220,
          summary: "One table per plugin kind, same columns.", details: "<p>The table name is <code>PluginKind::TABLE</code>, built with sea-query.</p>", files: ["src/http/resources/plugin_instances.rs"] },
        { id: "cli", label: "lirays CLI", sub: "liraysctl/db.rs", kind: "tooling", x: 300, y: 450, w: 200, drill: "tooling",
          summary: "Opens the same DB for users and tokens.", details: "", files: ["src/liraysctl/db.rs"] },
      ],
      edges: [
        { from: "dbrs", to: "views", label: "", text: "" },
        { from: "dbrs", to: "users", label: "", text: "" },
        { from: "dbrs", to: "pat", label: "", text: "" },
        { from: "dbrs", to: "inst", label: "", text: "" },
        { from: "cli", to: "users", label: "", text: "" },
        { from: "cli", to: "pat", label: "", text: "" },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Frontend
    // =====================================================================
    frontend: {
      title: "Web UI (frontend/)",
      level: 1, parent: "overview",
      intro:
        "SvelteKit 2 + Svelte 5 + TypeScript + Tailwind 4, client-only (<code>ssr = false</code>), built to <code>frontend/build</code>. The designer is orchestrated by one large layout component; the operator runtime is a separate route. <code>frontend/ARCHITECTURE.md</code> is the detailed companion of this diagram.",
      nodes: [
        { id: "routes", label: "Routes & auth guards", sub: "src/routes", kind: "ui", x: 470, y: 20, w: 240,
          summary: "(guest) login/setup, (app) designer, runtime/[id].",
          details: "<p><code>(app)/+layout.ts</code> fetches <code>/api/auth/status</code> and redirects: unauthenticated → login, setup needed → setup, operators → <code>/runtime/:entryPointId</code> (or <code>/runtime/no-entry</code>).</p>",
          files: ["frontend/src/routes/(app)/+layout.ts", "frontend/src/routes/(guest)/+layout.ts", "frontend/src/routes/runtime/+page.ts", "frontend/src/lib/core/http/api-fetch.ts"] },
        { id: "designer", label: "Designer workspace", sub: "(app)/+layout.svelte", kind: "ui", x: 150, y: 150, w: 260, h: 72,
          summary: "The orchestrator: toolbar, tree, views list, canvas editor, integrations panel.",
          details: "<p>Placeholder pages (<code>/views</code>, <code>/views/[id]</code>, <code>/integrations</code>) only set the route; the state lives here. It derives <code>rightPaneMode</code> from the route and uses request serials to ignore stale async results.</p>",
          files: ["frontend/src/routes/(app)/+layout.svelte", "frontend/src/lib/features/workspace/components/PageToolbar.svelte", "frontend/src/lib/features/workspace/layout-graph-history.ts"] },
        { id: "runtime", label: "Runtime view", sub: "runtime/[id]/+page.svelte", kind: "ui", x: 850, y: 150, w: 240,
          summary: "Read-only canvas with live values for operators.",
          details: "<p>Loads the view, hydrates the graph, subscribes to the tags it uses, applies live values and handles widget actions (navigate, context menu, writes).</p>",
          files: ["frontend/src/routes/runtime/[id]/+page.svelte", "frontend/src/routes/runtime/+layout.svelte"] },
        { id: "tree", label: "Variable tree", sub: "features/tree", kind: "ui", x: 820, y: 330, w: 220,
          summary: "Lazy, virtualized namespace browser with multi-select.",
          details: "<p><code>server-adapter.ts</code> loads children with LIST; <code>tree-remote-reconcile.ts</code> applies tree-change events incrementally; <code>tree-cache.ts</code> snapshots state.</p>",
          files: ["frontend/src/lib/features/tree/components/VariableTree.svelte", "frontend/src/lib/features/tree/tree-store.ts", "frontend/src/lib/features/tree/server-adapter.ts", "frontend/src/lib/features/tree/tree-remote-reconcile.ts"] },
        { id: "nsb", label: "Namespace Builder", sub: "features/namespace-builder", kind: "ui", x: 880, y: 500, w: 220,
          summary: "YAML editor (Monaco) to create many folders/variables at once.",
          details: "<p>Parses YAML into a namespace tree and submits it with <code>tagStreamClient.addBulkNamespace(...)</code> (an ADD_BULK command).</p>",
          files: ["frontend/src/lib/features/namespace-builder/components/NamespaceBuilder.svelte", "frontend/src/lib/features/namespace-builder/namespace-yaml.ts"] },
        { id: "canvas", label: "Canvas & widgets", sub: "features/graph · scada/plugins", kind: "ui", x: 490, y: 330, w: 250, drill: "fe-widgets",
          summary: "SvelteFlow canvas of SCADA widgets bound to variables.", details: "", files: ["frontend/src/lib/features/graph/assets/registry.ts", "frontend/src/lib/scada/plugins/internal-widgets-plugin.ts"] },
        { id: "views", label: "Views API", sub: "features/views/api", kind: "ui", x: 240, y: 330, w: 190,
          summary: "REST wrapper for /api/views.", details: "<p>Views are saved as serialized canvas JSON; runtime callbacks are stripped before saving.</p>", files: ["frontend/src/lib/features/views/api/views-api.ts", "frontend/src/lib/features/views/types.ts"] },
        { id: "integ", label: "Integrations panel", sub: "features/plugin-instances", kind: "ui", x: 20, y: 330, w: 200, drill: "fe-integrations",
          summary: "Generic forms for inbound/outbound instances.", details: "", files: ["frontend/src/lib/features/plugin-instances/components/PluginInstancesPanel.svelte"] },
        { id: "ws", label: "WS client & live values", sub: "core/ws · features/realtime", kind: "ui", x: 560, y: 500, w: 240, h: 72, drill: "fe-realtime",
          summary: "One shared WebSocket for commands, values and tree changes.", details: "", files: ["frontend/src/lib/core/ws/tag-stream-client.ts", "frontend/src/lib/features/realtime/page-tag-realtime-provider.ts"] },
        { id: "backend", label: "Backend", sub: "/ws and /api/*", kind: "server", x: 420, y: 660, w: 380,
          summary: "", details: "", files: ["src/http/mod.rs"] },
      ],
      edges: [
        { from: "routes", to: "designer", label: "admin", text: "" },
        { from: "routes", to: "runtime", label: "operator", text: "" },
        { from: "designer", to: "tree", label: "left pane", text: "" },
        { from: "designer", to: "canvas", label: "view editor", text: "" },
        { from: "designer", to: "integ", label: "/integrations", text: "" },
        { from: "designer", to: "views", label: "load/save", text: "" },
        { from: "runtime", to: "canvas", label: "play mode", text: "" },
        { from: "tree", to: "ws", label: "LIST · tree events", text: "" },
        { from: "nsb", to: "ws", label: "ADD_BULK", text: "" },
        { from: "canvas", to: "ws", label: "SUB · SET", text: "" },
        { from: "ws", to: "backend", label: "/ws", text: "" },
        { from: "views", to: "backend", label: "/api/views", text: "" },
        { from: "integ", to: "backend", label: "/api/plugin-collections …", text: "" },
        { from: "tree", to: "canvas", label: "drag variable", text: "Dragging a tree path onto the canvas creates or binds a widget." },
      ],
    },

    "fe-realtime": {
      title: "WebSocket client & live values",
      level: 2, parent: "frontend",
      intro: "How the UI keeps a single connection, routes responses to pending requests and pushes values into widgets.",
      nodes: [
        { id: "client", label: "TagStreamClient", sub: "core/ws/tag-stream-client.ts", kind: "ui", x: 440, y: 60, w: 280, h: 72,
          summary: "Singleton (tagStreamClient) for every namespace command and event.",
          details: "<p>Encodes Protobuf <code>Command</code>s, tracks pending requests by <code>cmd_id</code> (timeout 60 s), decodes incoming frames as <code>Event</code> or <code>Response</code>, reconnects automatically and re-sends its app-lifetime SUB to tree changes.</p>",
          files: ["frontend/src/lib/core/ws/tag-stream-client.ts", "frontend/src/lib/core/ws/types.ts"] },
        { id: "builders", label: "Command builders", sub: "command-ws-client.ts", kind: "ui", x: 40, y: 60, w: 260,
          summary: "createGetCommand, createSetCommand, createSubscribeCommand…", details: "<p>Also converts between UI scalars and backend <code>Value</code>s.</p>", files: ["frontend/src/lib/core/ws/command-ws-client.ts"] },
        { id: "endpoint", label: "resolve-ws-endpoint.ts", sub: "same origin /ws", kind: "ui", x: 860, y: 60, w: 260,
          summary: "Where to connect.", details: "<p>In dev, Vite proxies <code>/ws</code> and <code>/api</code> to <code>127.0.0.1:8245</code>.</p>", files: ["frontend/src/lib/core/ws/resolve-ws-endpoint.ts", "frontend/vite.config.ts"] },
        { id: "provider", label: "Page realtime provider", sub: "features/realtime", kind: "ui", x: 40, y: 250, w: 260,
          summary: "setActive / setDesiredIds → SUB / UNSUB diffs.", details: "<p>Deduplicates IDs and only sends commands when the set changes. When switching views, IDs are cleared first.</p>", files: ["frontend/src/lib/features/realtime/page-tag-realtime-provider.ts"] },
        { id: "live", label: "live-utils.ts", sub: "dependency index", kind: "ui", x: 440, y: 420, w: 280,
          summary: "Which graph nodes depend on which tag; update only those.", details: "<p><code>buildGraphLiveDependencyIndex</code> + <code>applyLiveValuesToGraphNodesAtIndexes</code>.</p>", files: ["frontend/src/lib/features/graph/live-utils.ts"] },
        { id: "pages", label: "Designer / runtime pages", sub: "", kind: "ui", x: 40, y: 420, w: 260,
          summary: "Own a provider per page.", details: "", files: ["frontend/src/routes/runtime/[id]/+page.svelte", "frontend/src/routes/(app)/+layout.svelte"] },
        { id: "ws", label: "Backend /ws", sub: "", kind: "server", x: 860, y: 250, w: 260, drill: "http",
          summary: "", details: "", files: ["src/http/resources/ws/service.rs"] },
      ],
      edges: [
        { from: "builders", to: "client", label: "Command", text: "" },
        { from: "client", to: "endpoint", label: "connect", text: "" },
        { from: "client", to: "ws", label: "binary frames", text: "" },
        { from: "pages", to: "provider", label: "desired IDs", text: "" },
        { from: "provider", to: "client", label: "SUB/UNSUB", text: "" },
        { from: "client", to: "live", label: "value events", text: "" },
        { from: "pages", to: "live", label: "graph nodes", text: "" },
      ],
    },

    "fe-widgets": {
      title: "Canvas & widgets",
      level: 2, parent: "frontend",
      intro: "Widgets are web components declared by an internal plugin and placed on a SvelteFlow canvas. Each widget folder holds its <code>.widget.ts</code>, HTML template and CSS.",
      nodes: [
        { id: "plugin", label: "internalWidgetsPlugin", sub: "scada/plugins/internal-widgets-plugin.ts", kind: "ui", x: 60, y: 60, w: 300,
          summary: "Contributes the list of internal widget declarations.", details: "<p>Types such as <code>WidgetManifest</code>, config fields, thresholds and events are in <code>scada/plugins/types.ts</code>.</p>", files: ["frontend/src/lib/scada/plugins/internal-widgets-plugin.ts", "frontend/src/lib/scada/plugins/types.ts"] },
        { id: "decls", label: "Widget folders", sub: "internal-widgets/widgets/*", kind: "ui", x: 60, y: 230, w: 300,
          summary: "gauge, tank, pump, valve, fan, slider, light, alarm, markdown…", details: "<p>Registered in <code>widgets/index.ts</code>. Each declares bindings, a config schema and supported events, and renders through <code>declareInternalCustomElementWidget</code>.</p>", files: ["frontend/src/lib/scada/plugins/internal-widgets/widgets/index.ts", "frontend/src/lib/scada/plugins/internal-widgets/widgets/gauge/gauge.widget.ts"] },
        { id: "runtime", label: "widget-runtime.ts", sub: "helpers & handler bridge", kind: "ui", x: 470, y: 230, w: 280,
          summary: "Template rendering, binding/config access, resolveWidgetHandlers.", details: "", files: ["frontend/src/lib/scada/plugins/internal-widgets/runtime/widget-runtime.ts"] },
        { id: "registry", label: "Asset registry", sub: "features/graph/assets", kind: "ui", x: 470, y: 60, w: 280,
          summary: "registerInternalPlugin → asset definitions by kind.", details: "", files: ["frontend/src/lib/features/graph/assets/registry.ts", "frontend/src/lib/features/graph/assets/types.ts"] },
        { id: "nodes", label: "Graph nodes & edges", sub: "PlantAssetNode · connectors", kind: "ui", x: 860, y: 60, w: 280,
          summary: "SvelteFlow node host and pipe/arrow connectors.", details: "", files: ["frontend/src/lib/features/graph/components/PlantAssetNode.svelte", "frontend/src/lib/features/graph/components/CustomElementAssetHost.svelte", "frontend/src/lib/features/graph/connectors.ts"] },
        { id: "handlers", label: "widget-handlers.ts", sub: "per-symbol callbacks", kind: "ui", x: 860, y: 230, w: 280,
          summary: "Runtime callbacks are registered by symbolId, never saved.", details: "<p>Invariant: do not store functions in <code>canvas_json</code>; unregister handlers when a graph is unloaded.</p>", files: ["frontend/src/lib/features/graph/widget-handlers.ts"] },
        { id: "history", label: "Workspace helpers", sub: "history · order · metadata", kind: "ui", x: 470, y: 420, w: 280,
          summary: "Pure modules for undo/redo, z-order and metadata propagation.", details: "", files: ["frontend/src/lib/features/workspace/layout-graph-history.ts", "frontend/src/lib/features/workspace/layout-graph-order.ts", "frontend/src/lib/features/workspace/layout-graph-metadata.ts"] },
      ],
      edges: [
        { from: "plugin", to: "decls", label: "contains", text: "" },
        { from: "plugin", to: "registry", label: "registerInternalPlugin", text: "" },
        { from: "decls", to: "runtime", label: "uses", text: "" },
        { from: "registry", to: "nodes", label: "resolveAssetDefinition", text: "" },
        { from: "runtime", to: "handlers", label: "resolveWidgetHandlers", text: "" },
        { from: "nodes", to: "history", label: "edited by", text: "" },
      ],
    },

    "fe-integrations": {
      title: "Integrations UI",
      level: 2, parent: "frontend",
      intro: "A generic UI driven entirely by backend form descriptors. Adding a plugin or a plugin kind on the backend needs no change here.",
      nodes: [
        { id: "api", label: "plugin-instances-api.ts", sub: "REST", kind: "ui", x: 60, y: 60, w: 260,
          summary: "GET /api/plugin-collections + CRUD under each base_path.", details: "", files: ["frontend/src/lib/features/plugin-instances/api/plugin-instances-api.ts"] },
        { id: "panel", label: "PluginInstancesPanel", sub: "owns all state", kind: "ui", x: 460, y: 60, w: 260,
          summary: "Collections, instances, editor draft, dialogs, 3 s status polling.", details: "<p>Has its own unsaved-changes guard.</p>", files: ["frontend/src/lib/features/plugin-instances/components/PluginInstancesPanel.svelte"] },
        { id: "section", label: "PluginCollectionSection", sub: "one per collection", kind: "ui", x: 860, y: 60, w: 260,
          summary: "Collapsible list of instances of one kind.", details: "", files: ["frontend/src/lib/features/plugin-instances/components/PluginCollectionSection.svelte"] },
        { id: "editor", label: "PluginInstanceEditor + DynamicFields", sub: "recursive renderer", kind: "ui", x: 460, y: 240, w: 300,
          summary: "Renders FormField trees; JSON editor when no form.", details: "", files: ["frontend/src/lib/features/plugin-instances/components/PluginInstanceEditor.svelte", "frontend/src/lib/features/plugin-instances/components/DynamicFields.svelte"] },
        { id: "schema", label: "form-schema.ts", sub: "pure + tested", kind: "ui", x: 60, y: 240, w: 260,
          summary: "Defaults, visible_when, zod validation, submit payload, update patch.", details: "<p>Only declared, visible, non-empty keys are submitted; removed keys are sent as <code>null</code> on update; empty secrets are omitted so the stored value is kept.</p>", files: ["frontend/src/lib/features/plugin-instances/form-schema.ts", "frontend/src/lib/features/plugin-instances/form-schema.spec.ts", "frontend/src/lib/features/plugin-instances/types.ts"] },
        { id: "drag", label: "tree-path-drag.ts", sub: "drop tree paths into tag fields", kind: "ui", x: 860, y: 240, w: 260,
          summary: "folder_as_pattern turns a dropped folder into folder/**.", details: "", files: ["frontend/src/lib/features/plugin-instances/tree-path-drag.ts"] },
        { id: "backend", label: "plugin_form.rs", sub: "backend descriptors", kind: "plugin", x: 60, y: 430, w: 260, drill: "integrations",
          summary: "Source of truth for the form shape (types.ts mirrors it).", details: "", files: ["src/plugin_form.rs"] },
      ],
      edges: [
        { from: "panel", to: "api", label: "", text: "" },
        { from: "panel", to: "section", label: "", text: "" },
        { from: "panel", to: "editor", label: "draft", text: "" },
        { from: "editor", to: "schema", label: "", text: "" },
        { from: "drag", to: "editor", label: "drop", text: "" },
        { from: "backend", to: "schema", label: "mirrored in types.ts", text: "The descriptors arrive through <code>GET /api/plugin-collections</code>; <code>types.ts</code> mirrors their shape." },
      ],
    },

    // =====================================================================
    // LEVEL 1 — Tooling
    // =====================================================================
    tooling: {
      title: "CLI, build, packaging & CI",
      level: 1, parent: "overview",
      intro: "Everything around the server binary: the admin CLI, how the two halves are built together, installers and pipelines.",
      nodes: [
        { id: "cli", label: "lirays CLI", sub: "src/liraysctl", kind: "tooling", x: 60, y: 60, w: 260,
          summary: "users · tokens · settings · restart-service · watch-metrics.",
          details: "<p>Commands: create/remove admin and operator, update passwords, generate admin/operator tokens, list/revoke tokens, show/update settings, restart the service, watch metrics. Each command has its own module.</p>",
          files: ["src/liraysctl/args.rs", "src/liraysctl/mod.rs", "src/liraysctl/users.rs", "src/liraysctl/tokens.rs", "src/liraysctl/settings.rs", "src/liraysctl/service.rs", "src/liraysctl/metrics.rs"] },
        { id: "fe", label: "Frontend build", sub: "npm ci && npm run build (Node 24)", kind: "ui", x: 460, y: 60, w: 280,
          summary: "Produces frontend/build.", details: "", files: ["frontend/package.json", "frontend/svelte.config.js"] },
        { id: "cargo", label: "cargo build", sub: "features: simulator, udp", kind: "server", x: 460, y: 220, w: 280,
          summary: "Embeds frontend/build into lirays-scada.", details: "<p>Default features enable the built-in plugins. Tests live next to the code in <code>#[cfg(test)]</code> modules.</p>", files: ["Cargo.toml", "src/http/resources/static_files/service.rs"] },
        { id: "make", label: "Makefile", sub: "deb · rpm · mac · docker · win", kind: "tooling", x: 860, y: 220, w: 260,
          summary: "Cross builds and installers.", details: "", files: ["Makefile", "Dockerfile"] },
        { id: "pkg", label: "packaging/", sub: "debian · rpm · macos", kind: "tooling", x: 860, y: 400, w: 260,
          summary: "Service files and default settings per platform.", details: "", files: ["packaging/debian", "packaging/rpm", "packaging/macos"] },
        { id: "ci", label: "GitHub Actions", sub: ".github/workflows", kind: "tooling", x: 460, y: 400, w: 280,
          summary: "Backend tests, frontend tests, publish & release.", details: "<p>Coverage is collected with <code>cargo llvm-cov</code> and uploaded to Codecov.</p>", files: [".github/workflows/backend-tests.yml", ".github/workflows/frontend-tests.yml", ".github/workflows/publish-and-release.yml"] },
      ],
      edges: [
        { from: "fe", to: "cargo", label: "include_dir!", text: "The backend cannot compile without <code>frontend/build</code>." },
        { from: "cargo", to: "make", label: "", text: "" },
        { from: "make", to: "pkg", label: "", text: "" },
        { from: "ci", to: "cargo", label: "tests", text: "" },
      ],
    },
  },

  // =======================================================================
  // Reading paths
  // =======================================================================
  tours: [
    {
      id: "first-day", title: "First day: the big picture",
      audience: "Anyone new to the codebase (≈ 1–2 hours).",
      steps: [
        { view: "overview", node: "rtcore", note: "Understand that everything revolves around the namespace and its values." },
        { view: "startup", node: "init", note: "See how every component is created and wired. Read <code>src/http/mod.rs</code> top to bottom." },
        { view: "http", node: "ws", note: "Follow one WebSocket session: decode → exec_cmd → reply, and events in the other direction." },
        { view: "rtcore", node: "vm", note: "Skim <code>VariableManager</code>: fields first, then <code>exec_cmd</code>." },
        { view: "rt-write-path", node: "setvals", note: "Trace a SET to the cache, the dirty set, the flush and the events." },
        { view: "integrations", node: "manager", note: "See how plugins plug into the same core." },
        { view: "frontend", node: "designer", note: "Then open the UI side and its ARCHITECTURE.md." },
      ],
    },
    {
      id: "core", title: "Work on the real-time core",
      audience: "Namespace, values, persistence, events.",
      steps: [
        { view: "rtcore", node: "vm", note: "Locks and their order: <code>namespace_write</code> → <code>persistence_write</code> → cache → dirty." },
        { view: "rt-namespace", node: "items", note: "Key layout <code>parent/\\0name</code> and why prefix scans work." },
        { view: "rt-namespace", node: "add", note: "Staging and all-or-nothing commits." },
        { view: "rt-write-path", node: "flush", note: "Durability guarantees and retry." },
        { view: "rtcore", node: "events", note: "Back-pressure: drop per slow listener, never block writers." },
        { view: "rtcore", node: "store", note: "Add storage operations to the trait, not fjall calls in the manager." },
      ],
    },
    {
      id: "plugin", title: "Write a new inbound or outbound plugin",
      audience: "Adding a protocol driver or a destination.",
      steps: [
        { view: "integrations", node: "kind", note: "Know the difference between plugin, instance and kind." },
        { view: "integrations", node: "inreg", note: "Implement <code>InboundPlugin</code> + <code>InboundConnection</code> (or the outbound pair) in a new module, behind a Cargo feature, and register it in <code>builtin_plugins()</code>." },
        { view: "inbound-pipeline", node: "next", note: "Cancellation safety and waiting for data. Copy patterns from <code>simulator.rs</code>." },
        { view: "outbound-pipeline", node: "publish", note: "For outbound: only <code>target</code> is yours; the engine handles selection, retries and shutdown. Copy <code>udp.rs</code>." },
        { view: "integrations", node: "form", note: "Describe the config with <code>descriptor()</code> so the UI renders a form with no frontend work." },
        { view: "integrations", node: "manager", note: "Errors become instance status; never panic in a running plugin." },
      ],
    },
    {
      id: "api", title: "Add or change an HTTP endpoint",
      audience: "REST resources, auth, OpenAPI.",
      steps: [
        { view: "http", node: "router", note: "Pick or create a resource folder with a <code>mount()</code> function." },
        { view: "auth", node: "mw", note: "Choose <code>authenticated_only</code> or <code>admin_only</code>." },
        { view: "reldb", node: "dbrs", note: "Persist with SeaORM / sea-query and an <code>ensure_schema</code>, never raw SQL." },
        { view: "http", node: "docs", note: "Annotate with <code>#[utoipa::path]</code> and list it in the OpenAPI doc." },
      ],
    },
    {
      id: "widget", title: "Create or change a widget",
      audience: "Frontend: SCADA visual elements.",
      steps: [
        { view: "fe-widgets", node: "decls", note: "Copy a similar widget folder (e.g. <code>light</code> or <code>gauge</code>) and register it in <code>widgets/index.ts</code>." },
        { view: "fe-widgets", node: "runtime", note: "Use the runtime helpers for bindings, config and templates." },
        { view: "fe-realtime", node: "live", note: "How live values reach your widget." },
        { view: "fe-widgets", node: "handlers", note: "Respect the invariant: no functions in persisted canvas JSON." },
      ],
    },
    {
      id: "fe-integrations", title: "Change the integrations UI",
      audience: "Frontend: plugin instance forms.",
      steps: [
        { view: "fe-integrations", node: "backend", note: "The backend descriptor defines the form; <code>types.ts</code> mirrors it." },
        { view: "fe-integrations", node: "schema", note: "All submission rules are pure functions with specs." },
        { view: "fe-integrations", node: "editor", note: "Recursive rendering of fields." },
        { view: "fe-integrations", node: "panel", note: "State, polling and the unsaved-changes guard." },
      ],
    },
  ],
};
