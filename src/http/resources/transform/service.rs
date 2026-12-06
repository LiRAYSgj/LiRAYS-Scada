use std::sync::Arc;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
};

use super::Transforms;
use crate::http::{
    ApiResponse, ApiResponseEmpty, AppState,
    resources::plugin_instances::{
        InstanceError, InstanceInfo, InstanceInput, InstanceUpdate, PluginManager,
    },
};

pub type TransformManager = PluginManager<Transforms>;

#[utoipa::path(get, operation_id = "list_transform_plugins", path = "/api/transforms/plugins", tag = "Transforms", security(("bearerAuth" = [])),
    responses((status = 200, description = "Compiled-in plugin types", body = [String])))]
pub async fn plugins(State(state): State<Arc<AppState>>) -> Json<Vec<String>> {
    Json(state.transforms.plugin_types())
}

#[utoipa::path(get, operation_id = "list_transforms", path = "/api/transforms", tag = "Transforms", security(("bearerAuth" = [])),
    responses((status = 200, description = "Transforms and runtime status", body = ApiResponse<Vec<InstanceInfo>>)))]
pub async fn list(
    State(state): State<Arc<AppState>>,
) -> Result<Json<ApiResponse<Vec<InstanceInfo>>>, InstanceError> {
    Ok(Json(ApiResponse::success(state.transforms.list().await?)))
}

#[utoipa::path(get, operation_id = "get_transform", path = "/api/transforms/{id}", tag = "Transforms", security(("bearerAuth" = [])),
    params(("id" = String, Path, description = "Instance ID")),
    responses((status = 200, description = "Transform", body = ApiResponse<InstanceInfo>), (status = 404, description = "Not found", body = ApiResponseEmpty)))]
pub async fn get(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<ApiResponse<InstanceInfo>>, InstanceError> {
    Ok(Json(ApiResponse::success(state.transforms.get(&id).await?)))
}

#[utoipa::path(post, operation_id = "create_transform", path = "/api/transforms", tag = "Transforms", security(("bearerAuth" = [])),
    request_body(content = InstanceInput, example = json!({"name":"Tank level %","plugin_type":"linear_scale","enabled":true,"config":{"inputs":{"input":"/plant/tank/level_raw"},"outputs":{"output":"/plant/tank/level_pct"},"params":{"in_min":4,"in_max":20,"out_min":0,"out_max":100,"clamp":true},"trigger":{"on_change":{"enabled":true,"min_interval_ms":500},"periodic":{"enabled":false}}}})),
    responses((status = 201, description = "Instance created", body = ApiResponse<InstanceInfo>), (status = 400, description = "Invalid configuration, wildcard port paths or a transform cycle", body = ApiResponseEmpty)))]
pub async fn create(
    State(state): State<Arc<AppState>>,
    Json(input): Json<InstanceInput>,
) -> Result<impl IntoResponse, InstanceError> {
    Ok((
        StatusCode::CREATED,
        Json(ApiResponse::success(
            state.transforms.save(None, input).await?,
        )),
    ))
}

#[utoipa::path(put, operation_id = "update_transform", path = "/api/transforms/{id}", tag = "Transforms", security(("bearerAuth" = [])),
    params(("id" = String, Path, description = "Instance ID")), request_body(content = InstanceUpdate, example = json!({"config":{"trigger":{"periodic":{"enabled":true,"interval_ms":1000}}}})),
    responses((status = 200, description = "Fields merged; omitted fields remain unchanged; arrays replace existing arrays", body = ApiResponse<InstanceInfo>), (status = 400, description = "Invalid configuration", body = ApiResponseEmpty), (status = 404, description = "Not found", body = ApiResponseEmpty)))]
pub async fn update(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(input): Json<InstanceUpdate>,
) -> Result<Json<ApiResponse<InstanceInfo>>, InstanceError> {
    Ok(Json(ApiResponse::success(
        state.transforms.save(Some(&id), input).await?,
    )))
}

#[utoipa::path(delete, operation_id = "delete_transform", path = "/api/transforms/{id}", tag = "Transforms", security(("bearerAuth" = [])),
    params(("id" = String, Path, description = "Instance ID")),
    responses((status = 200, description = "Instance deleted; output variables are retained", body = ApiResponseEmpty), (status = 404, description = "Not found", body = ApiResponseEmpty)))]
pub async fn delete(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<ApiResponseEmpty>, InstanceError> {
    state.transforms.delete(&id).await?;
    Ok(Json(ApiResponseEmpty::success()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        http::resources::plugin_instances::{InstanceState, PluginKind, ensure_schema},
        plugin_form::{ConfigError, FieldKind, FormField, VariableType},
        rtdata::{
            metrics::Metrics,
            variable::{ValueBatch, VariableManager},
        },
        transform::{Context, Outputs, PortValue, Transform, TransformPlugin, Typed, number},
    };
    use lirays_scada_proto::namespace::v1::{Value as ProtoValue, VarDataType, VarIdValue};
    use sea_orm::Database;
    use serde_json::{Value, json};
    use std::{collections::HashSet, time::Duration};
    use tokio::sync::mpsc;
    use uuid::Uuid;

    /// Writes `a` plus every `list` value to `sum`; fails when `a` is negative.
    struct ProbePlugin {
        seen: mpsc::UnboundedSender<Option<f64>>,
    }

    struct Probe {
        seen: mpsc::UnboundedSender<Option<f64>>,
    }

    impl TransformPlugin for ProbePlugin {
        fn kind(&self) -> &'static str {
            "probe"
        }
        fn inputs(&self) -> Vec<FormField> {
            vec![
                FormField::new("a", "A", FieldKind::Tag),
                FormField::new("list", "List", FieldKind::TagList),
            ]
        }
        fn outputs(&self) -> Vec<FormField> {
            vec![FormField::new("sum", "Sum", FieldKind::Tag).accepts(&[VariableType::Float])]
        }
        fn create(&self, _: &str, params: &Value) -> Result<Box<dyn Transform>, ConfigError> {
            if !params.is_object() {
                return Err("params must be an object".into());
            }
            Ok(Box::new(Probe {
                seen: self.seen.clone(),
            }))
        }
    }

    impl Transform for Probe {
        fn compute(&mut self, context: &Context) -> Result<Outputs, String> {
            let a = context.number("a");
            let _ = self.seen.send(a);
            if a.is_some_and(|a| a < 0.0) {
                return Err("negative input".into());
            }
            let values: Vec<f64> = a
                .into_iter()
                .chain(context.many("list").iter().flatten().filter_map(number))
                .collect();
            if values.is_empty() {
                return Ok(vec![]);
            }
            let sum = values.iter().sum();
            Ok(vec![("sum", PortValue::One(Some(Typed::FloatValue(sum))))])
        }
    }

    struct Setup {
        manager: TransformManager,
        variables: Arc<VariableManager>,
        seen: mpsc::UnboundedReceiver<Option<f64>>,
    }

    async fn setup() -> Setup {
        let dir = std::env::temp_dir().join(format!("transform-test-{}", Uuid::new_v4()));
        let db = Database::connect("sqlite::memory:").await.unwrap();
        ensure_schema(&db, Transforms::TABLE).await.unwrap();
        let variables = Arc::new(
            VariableManager::new(
                dir.to_str().unwrap(),
                Arc::new(Metrics::new(dir.join("metrics"), false, false)),
            )
            .unwrap(),
        );
        let (sender, seen) = mpsc::unbounded_channel();
        let manager = TransformManager::new(
            db,
            variables.clone(),
            vec![Arc::new(ProbePlugin { seen: sender })],
        )
        .unwrap();
        Setup {
            manager,
            variables,
            seen,
        }
    }

    async fn write(variables: &VariableManager, path: &str, value: f64) {
        variables
            .apply_values(ValueBatch {
                values: vec![VarIdValue {
                    var_id: path.into(),
                    value: Some(ProtoValue {
                        typed: Some(Typed::FloatValue(value)),
                    }),
                }],
            })
            .await
            .unwrap();
    }

    async fn read(variables: &VariableManager, path: &str) -> Option<(VarDataType, Option<Typed>)> {
        let cache = variables.values_cache.read().await;
        cache
            .get(path)
            .map(|cached| (cached.dtype, cached.val.clone()))
    }

    async fn next(seen: &mut mpsc::UnboundedReceiver<Option<f64>>) -> Option<f64> {
        tokio::time::timeout(Duration::from_secs(3), seen.recv())
            .await
            .unwrap()
            .unwrap()
    }

    fn drain(seen: &mut mpsc::UnboundedReceiver<Option<f64>>) -> Vec<Option<f64>> {
        std::iter::from_fn(|| seen.try_recv().ok()).collect()
    }

    fn input(name: &str, config: Value) -> InstanceInput {
        InstanceInput {
            name: name.into(),
            plugin_type: "probe".into(),
            enabled: true,
            config,
        }
    }

    fn on_change(a: &str, sum: &str, min_interval_ms: u64) -> Value {
        json!({
            "inputs": {"a": a},
            "outputs": {"sum": sum},
            "params": {},
            "trigger": {"on_change": {"enabled": true, "min_interval_ms": min_interval_ms}}
        })
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn changes_inside_the_window_run_once_at_its_end_with_the_latest_value() {
        let Setup {
            manager,
            variables,
            mut seen,
        } = setup().await;
        write(&variables, "/in/a", 1.0).await;
        manager
            .save(None, input("Probe", on_change("/in/a", "/out/sum", 300)))
            .await
            .unwrap();
        assert_eq!(next(&mut seen).await, Some(1.0));
        for value in 2..=10 {
            write(&variables, "/in/a", value as f64).await;
        }
        assert_eq!(next(&mut seen).await, Some(10.0));
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(drain(&mut seen).is_empty());
        assert_eq!(
            read(&variables, "/out/sum").await,
            Some((VarDataType::Float, Some(Typed::FloatValue(10.0))))
        );
        manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn periodic_runs_keep_their_pace_alongside_change_runs() {
        let Setup {
            manager,
            variables,
            mut seen,
        } = setup().await;
        write(&variables, "/in/a", 1.0).await;
        let mut config = on_change("/in/a", "/out/sum", 100);
        config["trigger"]["periodic"] = json!({"enabled": true, "interval_ms": 200});
        manager.save(None, input("Probe", config)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        drain(&mut seen);
        write(&variables, "/in/a", 2.0).await;
        assert_eq!(next(&mut seen).await, Some(2.0));
        tokio::time::sleep(Duration::from_millis(700)).await;
        let periodic = drain(&mut seen);
        assert!((2..=5).contains(&periodic.len()), "{periodic:?}");
        assert!(periodic.iter().all(|value| *value == Some(2.0)));
        manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn missing_inputs_reach_compute_and_missing_outputs_are_created() {
        let Setup {
            manager,
            variables,
            mut seen,
        } = setup().await;
        let mut config = on_change("/in/a", "/new/folder/sum", 100);
        config["inputs"]["list"] = json!(["/in/b", "/in/c"]);
        manager.save(None, input("Probe", config)).await.unwrap();
        assert_eq!(next(&mut seen).await, None);
        assert_eq!(read(&variables, "/new/folder/sum").await, None);

        write(&variables, "/in/c", 4.0).await;
        assert_eq!(next(&mut seen).await, None);
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(
            read(&variables, "/new/folder/sum").await,
            Some((VarDataType::Float, Some(Typed::FloatValue(4.0))))
        );
        manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn compute_and_write_errors_are_reported_and_the_instance_recovers() {
        let Setup {
            manager,
            variables,
            mut seen,
        } = setup().await;
        write(&variables, "/in/a", -1.0).await;
        write(&variables, "/taken/leaf", 0.0).await;
        let instance = manager
            .save(None, input("Probe", on_change("/in/a", "/out/sum", 100)))
            .await
            .unwrap();
        next(&mut seen).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        let status = manager.get(&instance.id).await.unwrap().status;
        assert!(matches!(status.state, InstanceState::Error));
        assert_eq!(status.last_error.as_deref(), Some("negative input"));

        write(&variables, "/in/a", 3.0).await;
        assert_eq!(next(&mut seen).await, Some(3.0));
        tokio::time::sleep(Duration::from_millis(50)).await;
        let status = manager.get(&instance.id).await.unwrap().status;
        assert!(matches!(status.state, InstanceState::Running));

        let conflict = manager
            .save(
                None,
                input("Conflict", on_change("/in/a", "/taken/leaf/sum", 100)),
            )
            .await
            .unwrap();
        next(&mut seen).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        let status = manager.get(&conflict.id).await.unwrap().status;
        assert!(matches!(status.state, InstanceState::Error));
        assert!(status.last_error.unwrap().contains("/taken/leaf"));
        manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn invalid_configurations_are_rejected_before_saving() {
        let Setup { manager, .. } = setup().await;
        let valid = on_change("/in/a", "/out/sum", 100);
        let mut invalid = Vec::new();
        for (pointer, value, field) in [
            ("/inputs/a", json!("/in/*"), Some("config.inputs.a")),
            (
                "/inputs/list",
                json!(["/in/**"]),
                Some("config.inputs.list"),
            ),
            ("/inputs/a", json!("in/a"), Some("config.inputs.a")),
            ("/inputs/unknown", json!("/in/x"), None),
            (
                "/outputs/sum",
                json!(["/out/sum"]),
                Some("config.outputs.sum"),
            ),
            (
                "/trigger/on_change/min_interval_ms",
                json!(99),
                Some("config.trigger.on_change.min_interval_ms"),
            ),
            (
                "/trigger/on_change/enabled",
                json!(false),
                Some("config.trigger"),
            ),
            (
                "/trigger/periodic",
                json!({"enabled": true, "interval_ms": 50}),
                Some("config.trigger.periodic.interval_ms"),
            ),
            ("/params", json!([]), None),
            ("/extra", json!({}), None),
        ] {
            let mut config = valid.clone();
            let (parent, key) = pointer.rsplit_once('/').unwrap();
            config
                .pointer_mut(if parent.is_empty() { "" } else { parent })
                .unwrap()
                .as_object_mut()
                .unwrap()
                .insert(key.into(), value);
            invalid.push((config, field));
        }
        let mut no_trigger = valid.clone();
        no_trigger["trigger"] = json!({});
        invalid.push((no_trigger, Some("config.trigger")));
        for (config, field) in invalid {
            match manager.save(None, input("Probe", config.clone())).await {
                Err(InstanceError::Validation(error)) => {
                    assert_eq!(error.field.as_deref(), field, "{config}: {error}")
                }
                other => panic!("{config} was not rejected: {:?}", other.err()),
            }
        }
        match manager.save(None, input(" ", valid)).await {
            Err(InstanceError::Validation(error)) => {
                assert_eq!(error.field.as_deref(), Some("name"))
            }
            other => panic!("A blank name was accepted: {:?}", other.err()),
        }
        assert!(manager.list().await.unwrap().is_empty());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn saves_that_close_a_cycle_are_rejected_with_its_path() {
        let Setup { manager, .. } = setup().await;
        let a = manager
            .save(None, input("A", on_change("/x", "/y", 100)))
            .await
            .unwrap();
        manager
            .save(None, input("B", on_change("/y", "/z", 100)))
            .await
            .unwrap();
        let error = manager
            .save(None, input("C", on_change("/z", "/x", 100)))
            .await
            .err();
        assert!(
            matches!(&error, Some(InstanceError::Validation(message)) if message.message == "Transform cycle: C -> A -> B -> C"),
            "{error:?}"
        );

        let edit: InstanceUpdate =
            serde_json::from_value(json!({"config": {"inputs": {"a": "/z"}}})).unwrap();
        let error = manager.save(Some(&a.id), edit).await.err();
        assert!(
            matches!(&error, Some(InstanceError::Validation(message)) if message.message == "Transform cycle: A -> B -> A"),
            "{error:?}"
        );
        let self_loop: InstanceUpdate =
            serde_json::from_value(json!({"config": {"inputs": {"a": "/y"}}})).unwrap();
        assert!(matches!(
            manager.save(Some(&a.id), self_loop).await,
            Err(InstanceError::Validation(_))
        ));
        let names: HashSet<_> = manager
            .list()
            .await
            .unwrap()
            .into_iter()
            .map(|instance| (instance.name, instance.config["inputs"]["a"].clone()))
            .collect();
        assert_eq!(
            names,
            HashSet::from([("A".into(), json!("/x")), ("B".into(), json!("/y"))])
        );
        manager.shutdown().await;
    }

    #[test]
    fn builtin_forms_prepare_with_their_defaults() {
        use crate::plugin_form::default_config;
        for plugin in crate::transform::builtin_plugins() {
            let fields = Transforms::descriptor(&*plugin).fields.unwrap();
            let mut config = default_config(&fields);
            let ports = |fields: Vec<FormField>, prefix: &str| -> Value {
                fields
                    .iter()
                    .map(|port| {
                        let path = json!(format!("/{prefix}/{}", port.key));
                        let value = match port.kind {
                            FieldKind::TagList => json!([path]),
                            _ => path,
                        };
                        (port.key.to_string(), value)
                    })
                    .collect::<serde_json::Map<_, _>>()
                    .into()
            };
            config["inputs"] = ports(plugin.inputs(), "in");
            config["outputs"] = ports(plugin.outputs(), "out");
            if plugin.kind() == "threshold" {
                config["params"]["threshold"] = json!(1);
            }
            assert!(
                runner_prepare(&*plugin, &config).is_ok(),
                "{} rejected {config}",
                plugin.kind()
            );
        }
    }

    fn runner_prepare(
        plugin: &(dyn TransformPlugin + 'static),
        config: &Value,
    ) -> Result<(), ConfigError> {
        Transforms::prepare(plugin, "test", config).map(|_| ())
    }

    #[cfg(feature = "pid")]
    #[test]
    fn on_change_is_rejected_for_periodic_only_plugins() {
        let pid = crate::transform::builtin_plugins()
            .into_iter()
            .find(|plugin| plugin.kind() == "pid")
            .unwrap();
        let fields = Transforms::descriptor(&*pid).fields.unwrap();
        let trigger = fields.iter().find(|field| field.key == "trigger").unwrap();
        assert!(
            matches!(&trigger.kind, FieldKind::Group { fields } if fields.len() == 1 && fields[0].key == "periodic")
        );
        let config = json!({
            "inputs": {"pv": "/pv", "sp": "/sp"},
            "outputs": {"out": "/out"},
            "params": {"kp": 1, "out_min": 0, "out_max": 100},
            "trigger": {"on_change": {"enabled": true}, "periodic": {"enabled": true}}
        });
        assert!(runner_prepare(&*pid, &config).is_err());
    }
}
