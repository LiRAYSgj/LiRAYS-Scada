//! Read-only data lineage between plugin instances, view widgets, and namespace variables.
//! The snapshot comes from saved instance configurations and view canvases, instance status,
//! and namespace metadata (paths and data types); variable values are never read.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::Arc,
};

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    middleware::from_fn_with_state,
    response::{IntoResponse, Response},
    routing::get,
};
use serde::Serialize;
use serde_json::Value;
use utoipa::ToSchema;

use super::plugin_instances::{InstanceBindings, InstanceStatus};
use crate::{
    http::{ApiResponse, ApiResponseEmpty, AppState, resources::auth::middleware::admin_only},
    plugin_form::VariableType,
    rtdata::pattern::PathPattern,
};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum InstanceKind {
    Inbound,
    Transform,
    Outbound,
}

#[derive(Serialize, ToSchema)]
pub struct RelationInstance {
    pub id: String,
    pub kind: InstanceKind,
    pub name: String,
    pub plugin_type: String,
    /// Runtime status when the snapshot was taken.
    pub status: InstanceStatus,
    /// Sorted indices into `variables` of the variables this instance reads.
    pub inputs: Vec<usize>,
    /// Sorted indices into `variables` of the variables this instance writes.
    pub outputs: Vec<usize>,
}

#[derive(Serialize, ToSchema)]
pub struct RelationVariable {
    pub path: String,
    /// Missing for paths a configuration names before the variable exists.
    pub data_type: Option<VariableType>,
}

#[derive(Serialize, ToSchema)]
pub struct RelationWidget {
    /// Node id inside the view canvas.
    pub id: String,
    /// Widget type; whether each binding reads or writes comes from the widget manifest,
    /// which only the frontend knows.
    pub widget_type: String,
    pub label: String,
    /// Sorted indices into `variables` bound under each binding key.
    pub bindings: BTreeMap<String, Vec<usize>>,
}

#[derive(Serialize, ToSchema)]
pub struct RelationView {
    pub id: String,
    pub name: String,
    /// Widgets bound to at least one variable.
    pub widgets: Vec<RelationWidget>,
    /// Why the saved canvas could not be read; `widgets` is then empty.
    pub error: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct RelationsSnapshot {
    pub instances: Vec<RelationInstance>,
    pub views: Vec<RelationView>,
    /// Every namespace variable plus the paths configurations and widgets name that do not
    /// exist yet, sorted by path.
    pub variables: Vec<RelationVariable>,
}

struct ViewSource {
    id: String,
    name: String,
    canvas_json: String,
}

struct CanvasWidget {
    id: String,
    widget_type: String,
    label: String,
    bindings: BTreeMap<String, Vec<String>>,
}

/// Path of a bound variable; folders and anything that is not an exact path are skipped.
fn tag_path(tag: &Value) -> Option<String> {
    let kind = tag.get("kind").and_then(Value::as_str);
    if kind.is_some_and(|kind| kind != "tag") {
        return None;
    }
    let path = tag.get("path")?.as_str()?;
    matches!(parse_ref(path)?, PathRef::Exact(_)).then(|| path.to_string())
}

/// Widgets of a canvas saved by the frontend (`SerializedCanvasState`): nodes whose `data`
/// names an `assetKind`, with the variable paths bound under each key. Malformed nodes and
/// entries are skipped, and so are widgets left without variables; only JSON that does not
/// parse is an error.
fn canvas_widgets(canvas_json: &str) -> Result<Vec<CanvasWidget>, String> {
    let canvas: Value =
        serde_json::from_str(canvas_json).map_err(|error| format!("Invalid canvas: {error}"))?;
    let nodes = canvas
        .get("nodes")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let widgets = nodes.iter().filter_map(|node| {
        let data = node.get("data")?;
        let widget_type = data.get("assetKind")?.as_str()?.to_string();
        let mut bindings: BTreeMap<String, Vec<String>> = data
            .get("bindings")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .map(|(key, tags)| {
                let tags = tags.as_array().map(Vec::as_slice).unwrap_or_default();
                (key.clone(), tags.iter().filter_map(tag_path).collect())
            })
            .collect();
        // Older canvases keep the primary variable only in `sourceNode`, which the widget
        // runtime still honors when the primary binding is empty.
        if let Some(primary) = data.get("primaryBindingKey").and_then(Value::as_str) {
            let paths = bindings.entry(primary.to_string()).or_default();
            if paths.is_empty() {
                paths.extend(data.get("sourceNode").and_then(tag_path));
            }
        }
        bindings.retain(|_, paths| !paths.is_empty());
        (!bindings.is_empty()).then(|| CanvasWidget {
            id: node
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .into(),
            widget_type,
            label: data
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .into(),
            bindings,
        })
    });
    Ok(widgets.collect())
}

enum PathRef {
    Exact(String),
    Pattern(PathPattern),
}

fn parse_ref(entry: &str) -> Option<PathRef> {
    let pattern = PathPattern::parse(entry).ok()?;
    Some(if pattern.is_exact() {
        PathRef::Exact(entry.to_string())
    } else {
        PathRef::Pattern(pattern)
    })
}

/// Resolves instance and widget bindings against the namespace. Patterns match namespace
/// variables and the exact paths anything names; unparsable entries are ignored, as saved
/// configurations were validated, and widgets bind exact paths only.
fn build_snapshot(
    instances: Vec<(InstanceKind, InstanceBindings)>,
    views: Vec<ViewSource>,
    namespace: Vec<(String, Option<VariableType>)>,
) -> RelationsSnapshot {
    let parse_all = |entries: &[String]| -> Vec<PathRef> {
        entries
            .iter()
            .filter_map(|entry| parse_ref(entry))
            .collect()
    };
    let instances: Vec<_> = instances
        .into_iter()
        .map(|(kind, instance)| {
            let reads = parse_all(&instance.bindings.reads);
            let writes = parse_all(&instance.bindings.writes);
            (kind, instance, reads, writes)
        })
        .collect();
    let views: Vec<_> = views
        .into_iter()
        .map(|view| {
            let widgets = canvas_widgets(&view.canvas_json);
            (view, widgets)
        })
        .collect();

    let mut known: BTreeMap<String, Option<VariableType>> = namespace.into_iter().collect();
    let instance_refs = instances
        .iter()
        .flat_map(|(_, _, reads, writes)| reads.iter().chain(writes));
    let widget_refs = views
        .iter()
        .filter_map(|(_, widgets)| widgets.as_ref().ok())
        .flatten()
        .flat_map(|widget| widget.bindings.values().flatten());
    let exact_paths = instance_refs.filter_map(|reference| match reference {
        PathRef::Exact(path) => Some(path),
        PathRef::Pattern(_) => None,
    });
    for path in exact_paths.chain(widget_refs) {
        known.entry(path.clone()).or_insert(None);
    }
    let variables: Vec<RelationVariable> = known
        .into_iter()
        .map(|(path, data_type)| RelationVariable { path, data_type })
        .collect();
    let index: HashMap<&str, usize> = variables
        .iter()
        .enumerate()
        .map(|(position, variable)| (variable.path.as_str(), position))
        .collect();

    let resolve = |references: &[PathRef]| -> Vec<usize> {
        let mut found = BTreeSet::new();
        for reference in references {
            match reference {
                PathRef::Exact(path) => found.extend(index.get(path.as_str())),
                PathRef::Pattern(pattern) => {
                    // Variables are sorted, so the candidates sharing the literal prefix are contiguous.
                    let prefix = pattern.literal_prefix();
                    let start = variables.partition_point(|v| v.path.as_str() < prefix);
                    found.extend(
                        variables
                            .iter()
                            .enumerate()
                            .skip(start)
                            .take_while(|(_, v)| v.path.starts_with(prefix))
                            .filter(|(_, v)| pattern.matches(&v.path))
                            .map(|(position, _)| position),
                    );
                }
            }
        }
        found.into_iter().collect()
    };

    let instances = instances
        .iter()
        .map(|(kind, instance, reads, writes)| RelationInstance {
            id: instance.id.clone(),
            kind: *kind,
            name: instance.name.clone(),
            plugin_type: instance.plugin_type.clone(),
            status: instance.status.clone(),
            inputs: resolve(reads),
            outputs: resolve(writes),
        })
        .collect();
    let views = views
        .into_iter()
        .map(|(view, widgets)| {
            let (widgets, error) = match widgets {
                Ok(widgets) => (widgets, None),
                Err(error) => (Vec::new(), Some(error)),
            };
            let widgets = widgets
                .into_iter()
                .map(|widget| RelationWidget {
                    id: widget.id,
                    widget_type: widget.widget_type,
                    label: widget.label,
                    bindings: widget
                        .bindings
                        .into_iter()
                        .map(|(key, paths)| {
                            let mut found: Vec<usize> = paths
                                .iter()
                                .filter_map(|path| index.get(path.as_str()).copied())
                                .collect();
                            found.sort_unstable();
                            found.dedup();
                            (key, found)
                        })
                        .collect(),
                })
                .collect();
            RelationView {
                id: view.id,
                name: view.name,
                widgets,
                error,
            }
        })
        .collect();
    RelationsSnapshot {
        instances,
        views,
        variables,
    }
}

#[utoipa::path(get, operation_id = "get_relations", path = "/api/relations", tag = "Relations", security(("bearerAuth" = [])),
    responses((status = 200, description = "Which variables every inbound connection, transform and outbound connection reads and writes, and which variables every view widget binds, from saved configurations, view canvases and namespace metadata; never values", body = ApiResponse<RelationsSnapshot>),
        (status = 500, description = "Instances or views could not be read", body = ApiResponseEmpty)))]
pub async fn snapshot(State(state): State<Arc<AppState>>) -> Response {
    let mut instances = Vec::new();
    let sources = [
        (InstanceKind::Inbound, state.inbound.bindings().await),
        (InstanceKind::Transform, state.transforms.bindings().await),
        (InstanceKind::Outbound, state.outbound.bindings().await),
    ];
    for (kind, bindings) in sources {
        match bindings {
            Ok(list) => instances.extend(list.into_iter().map(|instance| (kind, instance))),
            Err(error) => return error.into_response(),
        }
    }
    let views = match state.views.list_all().await {
        Ok(views) => views
            .into_iter()
            .map(|view| ViewSource {
                id: view.id,
                name: view.name,
                canvas_json: view.canvas_json,
            })
            .collect(),
        Err(error) => {
            log::error!("Reading views for the relations snapshot failed: {error}");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ApiResponseEmpty::error("Failed to read views".into())),
            )
                .into_response();
        }
    };
    let namespace: Vec<_> = state
        .var_manager
        .values_cache
        .read()
        .await
        .iter()
        .map(|(path, cached)| (path.clone(), VariableType::of(cached.dtype)))
        .collect();
    match tokio::task::spawn_blocking(move || build_snapshot(instances, views, namespace)).await {
        Ok(snapshot) => Json(ApiResponse::success(snapshot)).into_response(),
        Err(error) => {
            log::error!("Building the relations snapshot failed: {error}");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ApiResponseEmpty::error("Failed to build relations".into())),
            )
                .into_response()
        }
    }
}

pub fn mount(router: Router<Arc<AppState>>, state: Arc<AppState>) -> Router<Arc<AppState>> {
    router.merge(
        Router::new()
            .route("/api/relations", get(snapshot))
            .route_layer(from_fn_with_state(state, admin_only)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::resources::plugin_instances::{InstanceState, PathBindings};

    fn instance(id: &str, reads: &[&str], writes: &[&str]) -> InstanceBindings {
        InstanceBindings {
            id: id.into(),
            name: id.to_uppercase(),
            plugin_type: "test".into(),
            status: InstanceStatus {
                state: InstanceState::Running,
                last_error: None,
            },
            bindings: PathBindings {
                reads: reads.iter().map(|s| s.to_string()).collect(),
                writes: writes.iter().map(|s| s.to_string()).collect(),
            },
        }
    }

    fn namespace(paths: &[&str]) -> Vec<(String, Option<VariableType>)> {
        paths
            .iter()
            .map(|path| (path.to_string(), Some(VariableType::Float)))
            .collect()
    }

    fn paths<'a>(snapshot: &'a RelationsSnapshot, indices: &[usize]) -> Vec<&'a str> {
        indices
            .iter()
            .map(|&i| snapshot.variables[i].path.as_str())
            .collect()
    }

    #[test]
    fn readers_and_writers_resolve_exact_paths_and_patterns() {
        let snapshot = build_snapshot(
            vec![
                (
                    InstanceKind::Inbound,
                    instance("sim", &[], &["/plant/a/temp", "/plant/b/temp"]),
                ),
                (
                    InstanceKind::Transform,
                    instance("avg", &["/plant/a/temp", "/plant/b/temp"], &["/calc/avg"]),
                ),
                (
                    InstanceKind::Outbound,
                    instance("udp", &["/plant/*/temp", "/calc/**", "/bad pattern/"], &[]),
                ),
            ],
            Vec::new(),
            namespace(&[
                "/plant/a/temp",
                "/plant/b/temp",
                "/plant/b/pressure",
                "/plantx/temp",
            ]),
        );
        let [sim, avg, udp] = &snapshot.instances[..] else {
            panic!("three instances expected");
        };
        assert_eq!(sim.kind, InstanceKind::Inbound);
        assert_eq!(
            paths(&snapshot, &sim.outputs),
            ["/plant/a/temp", "/plant/b/temp"]
        );
        assert_eq!(
            paths(&snapshot, &avg.inputs),
            ["/plant/a/temp", "/plant/b/temp"]
        );
        // A transform output that does not exist yet is still a variable, without a type.
        assert_eq!(paths(&snapshot, &avg.outputs), ["/calc/avg"]);
        let created = avg.outputs[0];
        assert_eq!(snapshot.variables[created].data_type, None);
        // Patterns match it too, but never variables that only share a name prefix.
        assert_eq!(
            paths(&snapshot, &udp.inputs),
            ["/calc/avg", "/plant/a/temp", "/plant/b/temp"]
        );
        let sorted: Vec<_> = snapshot.variables.iter().map(|v| v.path.as_str()).collect();
        assert!(sorted.is_sorted());
    }

    #[test]
    fn view_widgets_bind_exact_paths_by_key() {
        let canvas = serde_json::json!({
            "version": 1,
            "nodes": [
                { "id": "g1", "type": "plantAsset", "data": {
                    "assetKind": "gauge", "title": "Pressure", "primaryBindingKey": "value",
                    "bindings": { "value": [{ "kind": "tag", "path": "/plant/a/temp" }] } } },
                { "id": "s1", "type": "plantAsset", "data": {
                    "assetKind": "slider", "title": "Setpoint", "primaryBindingKey": "command",
                    "bindings": { "command": [] },
                    "sourceNode": { "kind": "tag", "path": "/hmi/setpoint" } } },
                { "id": "t1", "type": "plantAsset", "data": {
                    "assetKind": "trend", "title": "Folder only",
                    "bindings": { "series": [{ "kind": "folder", "path": "/plant" }, { "kind": "tag", "path": "/plant/*" }] } } },
                { "id": "x1", "type": "label", "data": { "text": "No widget" } },
                "not a node"
            ]
        });
        let snapshot = build_snapshot(
            Vec::new(),
            vec![
                ViewSource {
                    id: "v1".into(),
                    name: "Boiler".into(),
                    canvas_json: canvas.to_string(),
                },
                ViewSource {
                    id: "v2".into(),
                    name: "Broken".into(),
                    canvas_json: "{".into(),
                },
            ],
            namespace(&["/plant/a/temp", "/plant/b/temp"]),
        );
        let [boiler, broken] = &snapshot.views[..] else {
            panic!("two views expected");
        };
        assert_eq!(broken.widgets.len(), 0);
        assert!(broken.error.is_some());
        assert_eq!(boiler.error, None);
        // Folders, patterns and nodes without a widget type bind nothing.
        let [gauge, slider] = &boiler.widgets[..] else {
            panic!("two widgets expected");
        };
        assert_eq!(
            (gauge.widget_type.as_str(), gauge.label.as_str()),
            ("gauge", "Pressure")
        );
        assert_eq!(
            paths(&snapshot, &gauge.bindings["value"]),
            ["/plant/a/temp"]
        );
        // A legacy primary variable kept only in `sourceNode` still counts, untyped until it exists.
        assert_eq!(
            paths(&snapshot, &slider.bindings["command"]),
            ["/hmi/setpoint"]
        );
        assert_eq!(
            snapshot.variables[slider.bindings["command"][0]].data_type,
            None
        );
    }
}
