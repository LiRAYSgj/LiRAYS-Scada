use std::{future::Future, pin::Pin, sync::Arc};

use serde_json::Value;

use crate::plugin_form::{ConfigError, PluginDescriptor};
pub use crate::rtdata::variable::ValueBatch;

#[cfg(feature = "simulator")]
pub mod simulator;

/// Parameters of one variable, keyed by name.
pub type VariableParams = serde_json::Map<String, Value>;

/// One configured source. Wait for data rather than returning empty batches in a busy loop.
/// Pending reads must be cancellation-safe: disabling an instance drops the read future.
pub trait InboundConnection: Send {
    fn next_batch(
        &mut self,
    ) -> Pin<Box<dyn Future<Output = Result<ValueBatch, String>> + Send + '_>>;

    /// Parameters of the variable at `path`, read only when an inbound batch creates
    /// that variable. Only the keys named exactly `min` and `max`, with numeric values,
    /// are applied, and only to numeric variables; any other key (for example `maximum`)
    /// is ignored. Existing variables keep their metadata.
    fn variable_params(&self, _path: &str) -> Option<VariableParams> {
        None
    }
}

/// Compiled-in factory. Validate configuration here without starting background work.
/// Instance IDs remain stable across configuration updates and restarts.
pub trait InboundPlugin: Send + Sync {
    fn kind(&self) -> &'static str;
    fn create(
        &self,
        instance_id: &str,
        config: &Value,
    ) -> Result<Box<dyn InboundConnection>, ConfigError>;

    /// The configuration form shown to clients. Without one, clients edit raw JSON.
    fn descriptor(&self) -> PluginDescriptor {
        PluginDescriptor::new(self.kind())
    }

    /// Canonical paths an instance with this configuration writes, as far as the
    /// configuration alone tells, for the relations map. Must not connect or start work;
    /// an invalid configuration or a source that discovers its paths at runtime yields none.
    fn written_paths(&self, _config: &Value) -> Vec<String> {
        Vec::new()
    }
}

pub fn builtin_plugins() -> Vec<Arc<dyn InboundPlugin>> {
    vec![
        #[cfg(feature = "simulator")]
        Arc::new(simulator::SimulatorPlugin),
    ]
}
