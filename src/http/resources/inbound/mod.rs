pub mod service;

use std::sync::Arc;

use axum::{Router, middleware::from_fn_with_state, routing::get};
use serde_json::Value;
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

use super::plugin_instances::{InstanceState, InstanceStatus, PathBindings, PluginKind};
use crate::{
    http::{AppState, resources::auth::middleware::admin_only},
    inbound::{InboundConnection, InboundPlugin},
    plugin_form::{ConfigError, PluginDescriptor},
    rtdata::variable::VariableManager,
};

pub struct InboundConnections;

impl PluginKind for InboundConnections {
    type Plugin = dyn InboundPlugin;
    type Prepared = Box<dyn InboundConnection>;

    const TABLE: &'static str = "inbound";
    const LABEL: &'static str = "Inbound";
    const DESCRIPTION: &'static str = "Manage connections that bring data into the namespace.";

    fn plugin_type(plugin: &Self::Plugin) -> &'static str {
        plugin.kind()
    }

    fn descriptor(plugin: &Self::Plugin) -> PluginDescriptor {
        plugin.descriptor()
    }

    fn prepare(
        plugin: &Self::Plugin,
        instance_id: &str,
        config: &Value,
    ) -> Result<Self::Prepared, ConfigError> {
        plugin.create(instance_id, config)
    }

    fn bindings(plugin: &Self::Plugin, config: &Value) -> PathBindings {
        PathBindings {
            reads: Vec::new(),
            writes: plugin.written_paths(config),
        }
    }

    /// Applies one batch before requesting the next; a source or batch error stops the instance.
    async fn run(
        mut source: Self::Prepared,
        variables: Arc<VariableManager>,
        cancel: CancellationToken,
        status: watch::Sender<InstanceStatus>,
    ) {
        loop {
            let next = tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                next = source.next_batch() => next,
            };
            let result = match next {
                Ok(batch) => {
                    let source = &mut source;
                    variables
                        .apply_values_with_params(batch, move |path| source.variable_params(path))
                        .await
                }
                Err(error) => Err(error),
            };
            if let Err(error) = result {
                log::warn!("Inbound connection stopped: {error}");
                status.send_replace(InstanceStatus {
                    state: InstanceState::Error,
                    last_error: Some(error),
                });
                return;
            }
        }
        status.send_replace(InstanceStatus {
            state: InstanceState::Stopped,
            last_error: None,
        });
    }
}

pub fn mount(router: Router<Arc<AppState>>, state: Arc<AppState>) -> Router<Arc<AppState>> {
    router.merge(
        Router::new()
            .route("/api/inbound", get(service::list).post(service::create))
            .route("/api/inbound/plugins", get(service::plugins))
            .route(
                "/api/inbound/{id}",
                get(service::get)
                    .put(service::update)
                    .delete(service::delete),
            )
            .route_layer(from_fn_with_state(state, admin_only)),
    )
}
