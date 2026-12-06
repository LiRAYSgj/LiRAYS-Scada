//! Compile-time transform plugins: calculations that read namespace variables and
//! write their results back to other variables.

use std::{collections::HashMap, sync::Arc, time::Duration};

pub use lirays_scada_proto::namespace::v1::value::Typed;
use serde_json::Value;

use crate::plugin_form::{ConfigError, FormField, PluginDescriptor};

#[cfg(feature = "aggregate")]
mod aggregate;
#[cfg(feature = "linear_scale")]
mod linear_scale;
#[cfg(feature = "pid")]
mod pid;
#[cfg(feature = "threshold")]
mod threshold;

/// The values of one port: a `tag` port holds one, a `tag_list` port one per
/// configured path, in order. `None` is a missing variable or value on input, and
/// "write nothing" on output.
#[derive(Clone, Debug, PartialEq)]
pub enum PortValue {
    One(Option<Typed>),
    Many(Vec<Option<Typed>>),
}

/// What one computation sees.
pub struct Context {
    pub inputs: HashMap<&'static str, PortValue>,
    /// Time since the previous successful computation; `None` on the first one and after `reset`.
    pub dt: Option<Duration>,
}

impl Context {
    /// The value of a `tag` input; `None` when missing or unbound.
    pub fn one(&self, port: &str) -> Option<&Typed> {
        match self.inputs.get(port) {
            Some(PortValue::One(value)) => value.as_ref(),
            _ => None,
        }
    }

    /// The values of a `tag_list` input.
    pub fn many(&self, port: &str) -> &[Option<Typed>] {
        match self.inputs.get(port) {
            Some(PortValue::Many(values)) => values,
            _ => &[],
        }
    }

    /// The numeric value of a `tag` input.
    pub fn number(&self, port: &str) -> Option<f64> {
        self.one(port).and_then(number)
    }
}

/// The value of a numeric variable as `f64`.
pub fn number(value: &Typed) -> Option<f64> {
    match value {
        Typed::FloatValue(value) => Some(*value),
        Typed::IntegerValue(value) => Some(*value as f64),
        _ => None,
    }
}

/// Results by output port key; ports left out are not written.
pub type Outputs = Vec<(&'static str, PortValue)>;

/// One configured calculation. `compute` runs synchronously on the async runtime, so it
/// must be quick and never block.
pub trait Transform: Send {
    /// An error writes nothing, reports it in the instance status, and calls `reset`.
    fn compute(&mut self, context: &Context) -> Result<Outputs, String>;

    /// Clears internal state, such as integrators or the last output.
    fn reset(&mut self) {}
}

/// The triggers a transform supports.
#[derive(Clone, Copy)]
pub struct Triggers {
    pub on_change: bool,
    pub periodic: bool,
}

/// Compiled-in factory. Ports are `tag` or `tag_list` form fields with exact paths;
/// each output port accepts exactly one variable type, which missing output variables
/// are created with. Variable binding and triggers belong to the engine.
pub trait TransformPlugin: Send + Sync {
    fn kind(&self) -> &'static str;
    fn inputs(&self) -> Vec<FormField>;
    fn outputs(&self) -> Vec<FormField>;

    /// The form for the `params` configuration. Without one, clients edit raw JSON.
    fn descriptor(&self) -> PluginDescriptor {
        PluginDescriptor::new(self.kind())
    }

    fn triggers(&self) -> Triggers {
        Triggers {
            on_change: true,
            periodic: true,
        }
    }

    /// Validates `params` without starting background work.
    fn create(&self, instance_id: &str, params: &Value) -> Result<Box<dyn Transform>, ConfigError>;
}

pub fn builtin_plugins() -> Vec<Arc<dyn TransformPlugin>> {
    vec![
        #[cfg(feature = "aggregate")]
        Arc::new(aggregate::AggregatePlugin),
        #[cfg(feature = "linear_scale")]
        Arc::new(linear_scale::LinearScalePlugin),
        #[cfg(feature = "threshold")]
        Arc::new(threshold::ThresholdPlugin),
        #[cfg(feature = "pid")]
        Arc::new(pid::PidPlugin),
    ]
}

/// Deserializes `params`, rejecting unknown keys through the target type.
#[cfg(any(
    feature = "aggregate",
    feature = "linear_scale",
    feature = "pid",
    feature = "threshold"
))]
fn parse_params<T: serde::de::DeserializeOwned>(params: &Value) -> Result<T, String> {
    serde_json::from_value(params.clone()).map_err(|e| format!("Invalid params: {e}"))
}
