mod cycles;
mod runner;
pub mod service;

use std::{future::Future, sync::Arc};

use axum::{Router, middleware::from_fn_with_state, routing::get};
use serde_json::{Value, json};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

use super::plugin_instances::{InstanceStatus, PluginKind};
use crate::{
    http::{AppState, resources::auth::middleware::admin_only},
    plugin_form::{ConfigError, FieldKind, FormField, PluginDescriptor},
    processor::ProcessorPlugin,
    rtdata::variable::VariableManager,
};

/// Lower bound of both trigger intervals, protecting the server from runaway calculations.
pub const MIN_INTERVAL_MS: u64 = 100;
const DEFAULT_MIN_INTERVAL_MS: u64 = 500;
const DEFAULT_INTERVAL_MS: u64 = 1000;

pub struct Processors;

impl PluginKind for Processors {
    type Plugin = dyn ProcessorPlugin;
    type Prepared = runner::Instance;

    const TABLE: &'static str = "processors";
    const LABEL: &'static str = "Processors";

    fn plugin_type(plugin: &Self::Plugin) -> &'static str {
        plugin.kind()
    }

    /// Wraps the plugin's ports and `params` form with the triggers every processor shares.
    fn descriptor(plugin: &Self::Plugin) -> PluginDescriptor {
        let params = plugin.descriptor();
        let params_field = match params.fields {
            Some(fields) => FormField::new("params", "Parameters", FieldKind::Group { fields }),
            None => {
                FormField::new("params", "Parameters", FieldKind::Json).default_value(json!({}))
            }
        };
        let triggers = plugin.triggers();
        let mut trigger_fields = Vec::new();
        if triggers.on_change {
            trigger_fields.push(trigger_group(
                "on_change",
                "On change",
                true,
                FormField::new(
                    "min_interval_ms",
                    "Minimum interval (ms)",
                    FieldKind::integer(Some(MIN_INTERVAL_MS as f64), None),
                )
                .default_value(json!(DEFAULT_MIN_INTERVAL_MS))
                .description(
                    "Changes inside this window cause one run at its end with the latest values.",
                ),
            ));
        }
        if triggers.periodic {
            trigger_fields.push(trigger_group(
                "periodic",
                "Periodic",
                !triggers.on_change,
                FormField::new(
                    "interval_ms",
                    "Interval (ms)",
                    FieldKind::integer(Some(MIN_INTERVAL_MS as f64), None),
                )
                .default_value(json!(DEFAULT_INTERVAL_MS)),
            ));
        }
        PluginDescriptor {
            fields: Some(vec![
                FormField::new(
                    "inputs",
                    "Inputs",
                    FieldKind::Group {
                        fields: plugin.inputs(),
                    },
                )
                .required(),
                FormField::new(
                    "outputs",
                    "Outputs",
                    FieldKind::Group {
                        fields: plugin.outputs(),
                    },
                )
                .required()
                .description("Missing output variables are created on the first write."),
                params_field.required(),
                FormField::new(
                    "trigger",
                    "Trigger",
                    FieldKind::Group {
                        fields: trigger_fields,
                    },
                )
                .required(),
            ]),
            ..params
        }
    }

    fn prepare(
        plugin: &Self::Plugin,
        instance_id: &str,
        config: &Value,
    ) -> Result<Self::Prepared, ConfigError> {
        runner::prepare(plugin, instance_id, config)
    }

    fn validate_with_others(
        name: &str,
        config: &Value,
        others: &[(String, Value)],
    ) -> Result<(), String> {
        cycles::check(name, config, others)
    }

    fn run(
        instance: Self::Prepared,
        variables: Arc<VariableManager>,
        cancel: CancellationToken,
        status: watch::Sender<InstanceStatus>,
    ) -> impl Future<Output = ()> + Send + 'static {
        runner::run(instance, variables, cancel, status)
    }
}

fn trigger_group(
    key: &'static str,
    label: &'static str,
    enabled: bool,
    interval: FormField,
) -> FormField {
    FormField::new(
        key,
        label,
        FieldKind::Group {
            fields: vec![
                FormField::new("enabled", "Enabled", FieldKind::Boolean)
                    .default_value(json!(enabled)),
                interval
                    .required()
                    .visible_when("enabled", vec![json!(true)]),
            ],
        },
    )
}

pub fn mount(router: Router<Arc<AppState>>, state: Arc<AppState>) -> Router<Arc<AppState>> {
    router.merge(
        Router::new()
            .route("/api/processors", get(service::list).post(service::create))
            .route("/api/processors/plugins", get(service::plugins))
            .route(
                "/api/processors/{id}",
                get(service::get)
                    .put(service::update)
                    .delete(service::delete),
            )
            .route_layer(from_fn_with_state(state, admin_only)),
    )
}
