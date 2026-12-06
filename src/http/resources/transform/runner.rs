use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use lirays_scada_proto::namespace::v1::{EventBatch, Value as ProtoValue, VarIdValue, event::Ev};
use serde::Deserialize;
use serde_json::{Map, Value};
use tokio::{
    sync::watch,
    time::{Instant, Interval, MissedTickBehavior},
};
use tokio_util::sync::CancellationToken;

use super::{DEFAULT_INTERVAL_MS, DEFAULT_MIN_INTERVAL_MS, MIN_INTERVAL_MS};
use crate::{
    http::resources::plugin_instances::{InstanceState, InstanceStatus, drain_events},
    plugin_form::{ConfigError, FieldKind, FormField, VariableType},
    rtdata::{
        pattern::PathPattern,
        variable::{ValueBatch, VariableManager},
    },
    transform::{Context, PortValue, Transform, TransformPlugin, Typed, number},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TransformConfig {
    inputs: Map<String, Value>,
    outputs: Map<String, Value>,
    params: Value,
    trigger: TriggerConfig,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TriggerConfig {
    on_change: Option<OnChange>,
    periodic: Option<Periodic>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OnChange {
    enabled: bool,
    #[serde(default = "default_min_interval")]
    min_interval_ms: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Periodic {
    enabled: bool,
    #[serde(default = "default_interval")]
    interval_ms: u64,
}

fn default_min_interval() -> u64 {
    DEFAULT_MIN_INTERVAL_MS
}

fn default_interval() -> u64 {
    DEFAULT_INTERVAL_MS
}

enum Binding {
    One(Option<String>),
    Many(Vec<String>),
}

struct Port {
    key: &'static str,
    binding: Binding,
    /// For outputs, the single type values are written as.
    output_type: Option<VariableType>,
}

/// A validated instance, ready to run.
pub struct Instance {
    transform: Box<dyn Transform>,
    inputs: Vec<Port>,
    outputs: Vec<Port>,
    min_interval: Option<Duration>,
    period: Option<Duration>,
}

/// Validates ports and triggers and lets the plugin validate `params`.
pub(super) fn prepare(
    plugin: &dyn TransformPlugin,
    instance_id: &str,
    config: &Value,
) -> Result<Instance, ConfigError> {
    let config: TransformConfig =
        serde_json::from_value(config.clone()).map_err(|e| e.to_string())?;
    let inputs = bind_ports("inputs", &plugin.inputs(), &config.inputs, false)?;
    let outputs = bind_ports("outputs", &plugin.outputs(), &config.outputs, true)?;
    let mut written = HashSet::new();
    for port in &outputs {
        for path in port.binding.paths() {
            if !written.insert(path) {
                return Err(ConfigError::at(
                    format!("outputs.{}", port.key),
                    format!("Output path is used more than once: {path}"),
                ));
            }
        }
    }

    let allowed = plugin.triggers();
    let min_interval = match config.trigger.on_change {
        Some(OnChange { enabled: true, .. }) if !allowed.on_change => {
            return Err(ConfigError::at(
                "trigger.on_change.enabled",
                format!("{} does not support the on-change trigger", plugin.kind()),
            ));
        }
        Some(OnChange {
            enabled: true,
            min_interval_ms,
        }) => Some(interval(
            "trigger.on_change.min_interval_ms",
            min_interval_ms,
        )?),
        _ => None,
    };
    let period = match config.trigger.periodic {
        Some(Periodic { enabled: true, .. }) if !allowed.periodic => {
            return Err(ConfigError::at(
                "trigger.periodic.enabled",
                format!("{} does not support the periodic trigger", plugin.kind()),
            ));
        }
        Some(Periodic {
            enabled: true,
            interval_ms,
        }) => Some(interval("trigger.periodic.interval_ms", interval_ms)?),
        _ => None,
    };
    if min_interval.is_none() && period.is_none() {
        return Err(ConfigError::at("trigger", "Enable at least one trigger"));
    }

    Ok(Instance {
        transform: plugin
            .create(instance_id, &config.params)
            .map_err(|error| error.within("params"))?,
        inputs,
        outputs,
        min_interval,
        period,
    })
}

fn interval(field: &str, millis: u64) -> Result<Duration, ConfigError> {
    let period = Duration::from_millis(millis);
    if millis < MIN_INTERVAL_MS || Instant::now().checked_add(period).is_none() {
        return Err(ConfigError::at(
            field,
            format!("Must be a supported duration of at least {MIN_INTERVAL_MS} ms"),
        ));
    }
    Ok(period)
}

/// Binds the ports of one `section` (`inputs` or `outputs`); errors name the port's field.
fn bind_ports(
    section: &str,
    ports: &[FormField],
    config: &Map<String, Value>,
    output: bool,
) -> Result<Vec<Port>, ConfigError> {
    if let Some(key) = config
        .keys()
        .find(|key| !ports.iter().any(|port| port.key == key.as_str()))
    {
        return Err(format!("Unknown port in {section}: {key}").into());
    }
    let mut bound = Vec::with_capacity(ports.len());
    for port in ports {
        let field = format!("{section}.{}", port.key);
        let error = |message: &str| ConfigError::at(field.clone(), message);
        let value = config.get(port.key).filter(|value| !value.is_null());
        let binding = match (&port.kind, value) {
            (FieldKind::Tag, None) => Binding::One(None),
            (FieldKind::Tag, Some(Value::String(path))) => {
                Binding::One(Some(exact_path(path).map_err(|e| error(&e))?))
            }
            (FieldKind::TagList, None) => Binding::Many(Vec::new()),
            (FieldKind::TagList, Some(Value::Array(paths))) => Binding::Many(
                paths
                    .iter()
                    .map(|path| match path {
                        Value::String(path) => exact_path(path).map_err(|e| error(&e)),
                        _ => Err(error("Must contain paths")),
                    })
                    .collect::<Result<_, _>>()?,
            ),
            (FieldKind::Tag, Some(_)) => return Err(error("Must be a path")),
            (FieldKind::TagList, Some(_)) => return Err(error("Must be a list of paths")),
            _ => return Err(error("Must be declared as a tag or tag list")),
        };
        if port.required && binding.paths().next().is_none() {
            return Err(error("Required"));
        }
        let output_type = match (output, port.accepts.as_slice()) {
            (false, _) => None,
            (true, [variable_type]) => Some(*variable_type),
            (true, _) => return Err(error("Must declare exactly one variable type")),
        };
        bound.push(Port {
            key: port.key,
            binding,
            output_type,
        });
    }
    Ok(bound)
}

fn exact_path(path: &str) -> Result<String, String> {
    if !PathPattern::parse(path)?.is_exact() {
        return Err(format!("Must be an exact path without wildcards: {path}"));
    }
    Ok(path.to_string())
}

impl Binding {
    fn paths(&self) -> impl Iterator<Item = &String> {
        let (one, many) = match self {
            Binding::One(path) => (path.as_ref(), &[][..]),
            Binding::Many(paths) => (None, paths.as_slice()),
        };
        one.into_iter().chain(many)
    }
}

/// Runs the transform on its triggers until cancelled. Errors are reported in the status
/// and the instance keeps running, so it recovers once inputs or the namespace allow it.
pub(super) async fn run(
    mut instance: Instance,
    variables: Arc<VariableManager>,
    cancel: CancellationToken,
    status: watch::Sender<InstanceStatus>,
) {
    let input_paths: HashSet<String> = instance
        .inputs
        .iter()
        .flat_map(|port| port.binding.paths().cloned())
        .collect();
    let mut events = match instance.min_interval {
        Some(_) => Some(variables.register_listener().await),
        None => None,
    };
    let mut periodic: Option<Interval> = instance.period.map(|period| {
        let mut interval = tokio::time::interval(period);
        interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        interval
    });
    // On change, the first run reflects the inputs as they are when the instance starts.
    let mut due = instance.min_interval.map(|_| Instant::now());
    let mut last_run: Option<Instant> = None;
    let mut last_success: Option<Instant> = None;

    loop {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => break,
            _ = async {
                match due {
                    Some(at) => tokio::time::sleep_until(at).await,
                    None => std::future::pending().await,
                }
            } => {
                due = None;
            }
            _ = async {
                match periodic.as_mut() {
                    Some(periodic) => periodic.tick().await,
                    None => std::future::pending().await,
                }
            } => {}
            batch = async {
                match events.as_mut() {
                    Some(events) => events.recv().await,
                    None => std::future::pending().await,
                }
            } => {
                let (Some(batch), Some(events), Some(min_interval)) =
                    (batch, events.as_mut(), instance.min_interval)
                else {
                    status.send_replace(InstanceStatus {
                        state: InstanceState::Error,
                        last_error: Some("Namespace event stream closed".into()),
                    });
                    return;
                };
                let batches = drain_events(events, batch);
                if due.is_none() && changes_any(&batches, &input_paths) {
                    let now = Instant::now();
                    due = Some(last_run.map_or(now, |last| (last + min_interval).max(now)));
                }
                continue;
            }
        }
        last_run = Some(Instant::now());
        match compute(&mut instance, &variables, &input_paths, &mut last_success).await {
            Ok(()) => {
                status.send_if_modified(|current| {
                    let changed = !matches!(current.state, InstanceState::Running)
                        || current.last_error.is_some();
                    *current = InstanceStatus {
                        state: InstanceState::Running,
                        last_error: None,
                    };
                    changed
                });
            }
            Err(error) => {
                log::warn!("Transform computation failed: {error}");
                status.send_replace(InstanceStatus {
                    state: InstanceState::Error,
                    last_error: Some(error),
                });
            }
        }
    }
    status.send_replace(InstanceStatus {
        state: InstanceState::Stopped,
        last_error: None,
    });
}

fn changes_any(batches: &[Arc<EventBatch>], paths: &HashSet<String>) -> bool {
    batches.iter().flat_map(|batch| &batch.events).any(
        |event| matches!(&event.ev, Some(Ev::VarValueEv(value)) if paths.contains(&value.var_id)),
    )
}

/// Reads the current inputs, computes, and writes the outputs as one batch.
async fn compute(
    instance: &mut Instance,
    variables: &VariableManager,
    input_paths: &HashSet<String>,
    last_success: &mut Option<Instant>,
) -> Result<(), String> {
    let current: HashMap<String, Typed> = variables
        .snapshot(input_paths)
        .await
        .into_iter()
        .filter_map(|value| Some((value.var_id, value.value?.typed?)))
        .collect();
    let inputs = instance
        .inputs
        .iter()
        .map(|port| {
            let value = match &port.binding {
                Binding::One(path) => {
                    PortValue::One(path.as_ref().and_then(|path| current.get(path).cloned()))
                }
                Binding::Many(paths) => PortValue::Many(
                    paths
                        .iter()
                        .map(|path| current.get(path).cloned())
                        .collect(),
                ),
            };
            (port.key, value)
        })
        .collect();
    let now = Instant::now();
    let context = Context {
        inputs,
        dt: last_success.map(|last| now - last),
    };
    let outputs = match instance.transform.compute(&context) {
        Ok(outputs) => outputs,
        Err(error) => {
            instance.transform.reset();
            *last_success = None;
            return Err(error);
        }
    };
    *last_success = Some(now);

    let mut values = Vec::new();
    for (key, value) in outputs {
        let port = instance
            .outputs
            .iter()
            .find(|port| port.key == key)
            .ok_or_else(|| format!("Unknown output port: {key}"))?;
        let Some(output_type) = port.output_type else {
            return Err(format!("Output {key} has no variable type"));
        };
        let pairs: Vec<(&String, Typed)> = match (&port.binding, value) {
            (Binding::One(Some(path)), PortValue::One(Some(value))) => vec![(path, value)],
            (Binding::One(_), PortValue::One(_)) => vec![],
            (Binding::Many(paths), PortValue::Many(values)) if paths.len() == values.len() => paths
                .iter()
                .zip(values)
                .filter_map(|(path, value)| Some((path, value?)))
                .collect(),
            _ => return Err(format!("Output {key} does not match its port")),
        };
        for (path, value) in pairs {
            values.push(VarIdValue {
                var_id: path.clone(),
                value: Some(ProtoValue {
                    typed: Some(convert(value, output_type).ok_or_else(|| {
                        format!("Output {key} produced a value that is not {output_type:?}")
                    })?),
                }),
            });
        }
    }
    variables.apply_values(ValueBatch { values }).await
}

/// Converts an output value to its port's type, so missing variables are created with it.
fn convert(value: Typed, output_type: VariableType) -> Option<Typed> {
    match (output_type, value) {
        (VariableType::Float, value) => number(&value).map(Typed::FloatValue),
        (VariableType::Integer, Typed::IntegerValue(value)) => Some(Typed::IntegerValue(value)),
        // The upper bound is exclusive: i64::MAX rounds up to 2^63 as f64.
        (VariableType::Integer, Typed::FloatValue(value))
            if value.is_finite() && value >= i64::MIN as f64 && value < i64::MAX as f64 =>
        {
            Some(Typed::IntegerValue(value.round() as i64))
        }
        (VariableType::Boolean, Typed::BooleanValue(value)) => Some(Typed::BooleanValue(value)),
        (VariableType::Text, Typed::TextValue(value)) => Some(Typed::TextValue(value)),
        _ => None,
    }
}
