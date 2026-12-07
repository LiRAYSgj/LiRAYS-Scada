use std::{collections::HashMap, future::Future, pin::Pin, time::Duration};

use lirays_scada_proto::namespace::v1::{Value, VarIdValue, value::Typed};
use rand::RngExt;
use serde::Deserialize;
use serde_json::json;
use tokio::time::{Instant, Interval, MissedTickBehavior};

use super::{InboundConnection, InboundPlugin, ValueBatch, VariableParams};
use crate::plugin_form::{ConfigError, FieldKind, FormField, PluginDescriptor};
use crate::rtdata::parser::{clone_name, parse_repeated_name, repeated_name_count};

/// Upper bound for the variables of one instance after expanding path patterns.
const MAX_SIMULATED_VARIABLES: usize = 100_000;

pub struct SimulatorPlugin;

/// Common timing configuration for simulator implementations, in milliseconds.
#[derive(Deserialize)]
#[serde(default)]
pub struct SimulatorConfig {
    pub interval_ms: u64,
}

impl Default for SimulatorConfig {
    fn default() -> Self {
        Self { interval_ms: 1000 }
    }
}

impl SimulatorConfig {
    pub fn create_interval(&self) -> Result<Interval, String> {
        let period = Duration::from_millis(self.interval_ms);
        let start = Instant::now();
        if period.is_zero() || start.checked_add(period).is_none() {
            return Err("Must be a positive, supported duration in milliseconds".into());
        }
        let mut interval = tokio::time::interval_at(start, period);
        interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        Ok(interval)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SimulatorInstanceConfig {
    #[serde(flatten)]
    simulator: SimulatorConfig,
    variables: Vec<VariableConfig>,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Waveform {
    #[default]
    Random,
    Sine,
    Square,
    Ramp,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct VariableConfig {
    path: String,
    #[serde(default)]
    waveform: Waveform,
    period_ms: Option<u64>,
    #[serde(default)]
    phase_degrees: f64,
    min: f64,
    max: f64,
    /// Accepted and ignored so instances saved before display precision moved to the
    /// view widgets keep loading; saving them from the UI drops the key.
    #[serde(default, rename = "decimal_places")]
    _decimal_places: Option<serde::de::IgnoredAny>,
}

struct Simulator {
    variables: Vec<VariableConfig>,
    /// Indexes of `variables` sorted by path.
    by_path: Vec<usize>,
    interval: Interval,
    started_at: Option<Instant>,
}

impl InboundPlugin for SimulatorPlugin {
    fn kind(&self) -> &'static str {
        "simulator"
    }

    fn descriptor(&self) -> PluginDescriptor {
        let periodic = vec![json!("sine"), json!("square"), json!("ramp")];
        PluginDescriptor::with_form(
            self.kind(),
            "Waveform simulator",
            "Generates simulated values for variables created on the fly.",
            vec![
                FormField::new(
                    "interval_ms",
                    "Interval (ms)",
                    FieldKind::integer(Some(1.0), None),
                )
                .required()
                .default_value(json!(1000)),
                FormField::new(
                    "variables",
                    "Variables",
                    FieldKind::List {
                        min_items: Some(1),
                        fields: vec![
                            FormField::new("path", "Path", FieldKind::Tag)
                                .required()
                                .placeholder("/plant/line[1:10]/value")
                                .description(
                                    "Bracket ranges and options create several variables.",
                                ),
                            FormField::new(
                                "waveform",
                                "Waveform",
                                FieldKind::select(&[
                                    ("random", "Random"),
                                    ("sine", "Sine"),
                                    ("square", "Square"),
                                    ("ramp", "Ramp"),
                                ]),
                            )
                            .required()
                            .default_value(json!("random")),
                            FormField::new("min", "Min", FieldKind::float(None, None))
                                .required()
                                .default_value(json!(0)),
                            FormField::new("max", "Max", FieldKind::float(None, None))
                                .required()
                                .default_value(json!(100)),
                            FormField::new(
                                "period_ms",
                                "Period (ms)",
                                FieldKind::integer(Some(1.0), None),
                            )
                            .required()
                            .default_value(json!(10000))
                            .visible_when("waveform", periodic.clone()),
                            FormField::new(
                                "phase_degrees",
                                "Phase (degrees)",
                                FieldKind::float(None, None),
                            )
                            .default_value(json!(0))
                            .visible_when("waveform", periodic),
                        ],
                    },
                )
                .required(),
            ],
        )
        .with_summary("{variables.path}")
    }

    fn create(
        &self,
        _instance_id: &str,
        config: &serde_json::Value,
    ) -> Result<Box<dyn InboundConnection>, ConfigError> {
        let (simulator, variables) = expand_config(config)?;
        let interval = simulator
            .create_interval()
            .map_err(|error| ConfigError::at("interval_ms", error))?;
        let mut by_path: Vec<usize> = (0..variables.len()).collect();
        let path_at = |index: usize| variables.get(index).map(|v| v.path.as_str());
        by_path.sort_unstable_by(|&a, &b| path_at(a).cmp(&path_at(b)));
        Ok(Box::new(Simulator {
            variables,
            by_path,
            interval,
            started_at: None,
        }))
    }

    fn written_paths(&self, config: &serde_json::Value) -> Vec<String> {
        expand_config(config)
            .map(|(_, variables)| {
                variables
                    .into_iter()
                    .map(|variable| variable.path)
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// Validates an instance configuration and expands its path patterns into one entry per variable.
fn expand_config(
    config: &serde_json::Value,
) -> Result<(SimulatorConfig, Vec<VariableConfig>), ConfigError> {
    let config: SimulatorInstanceConfig =
        serde_json::from_value(config.clone()).map_err(|e| e.to_string())?;
    if config.variables.is_empty() {
        return Err(ConfigError::at("variables", "Add at least one variable"));
    }
    // Expanded path -> index of the configured entry it came from.
    let mut sources = HashMap::new();
    let mut variables = Vec::new();
    for (index, mut variable) in config.variables.into_iter().enumerate() {
        let field = |key: &str| format!("variables.{index}.{key}");
        if !variable.min.is_finite() {
            return Err(ConfigError::at(field("min"), "Must be a finite number"));
        }
        if !variable.max.is_finite()
            || variable.min > variable.max
            || !(variable.max - variable.min).is_finite()
        {
            return Err(ConfigError::at(
                field("max"),
                "Must be finite and not below min",
            ));
        }
        if !variable.phase_degrees.is_finite() {
            return Err(ConfigError::at(
                field("phase_degrees"),
                "Must be a finite number",
            ));
        }
        if variable.waveform == Waveform::Random {
            if variable.period_ms.is_some() || variable.phase_degrees != 0.0 {
                return Err(ConfigError::at(
                    field("waveform"),
                    "period_ms and phase_degrees apply only to periodic waveforms",
                ));
            }
        } else if !variable.period_ms.is_some_and(|period| period > 0) {
            return Err(ConfigError::at(
                field("period_ms"),
                "A positive period is required",
            ));
        }
        let pattern = std::mem::take(&mut variable.path);
        let remaining = MAX_SIMULATED_VARIABLES.saturating_sub(variables.len());
        let paths = expand_path_pattern(&pattern, remaining)
            .map_err(|error| ConfigError::at(field("path"), error))?;
        for path in paths {
            if path.contains('\0') || path != crate::rtdata::utils::normalize_path(&path) {
                return Err(ConfigError::at(
                    field("path"),
                    format!("Invalid namespace path: {path:?}"),
                ));
            }
            if sources.insert(path.clone(), index).is_some() {
                return Err(ConfigError::at(
                    field("path"),
                    format!("Duplicate variable path: {path}"),
                ));
            }
            variables.push(VariableConfig {
                path,
                ..variable.clone()
            });
        }
    }
    for path in sources.keys() {
        let mut parent = path.as_str();
        while let Some((prefix, _)) = parent.rsplit_once('/') {
            if let Some(parent_index) = sources.get(prefix) {
                return Err(ConfigError::at(
                    format!("variables.{parent_index}.path"),
                    format!("A variable cannot also be the parent folder of {path}"),
                ));
            }
            parent = prefix;
        }
    }
    Ok((config.simulator, variables))
}

/// Expand range and option brackets in each path segment, using the namespace
/// bulk ADD syntax, into the cartesian product of the segment names. The size is
/// checked against `limit` before any path is built.
fn expand_path_pattern(pattern: &str, limit: usize) -> Result<Vec<String>, String> {
    let Some(relative) = pattern.strip_prefix('/') else {
        return Err(format!("Invalid namespace path: {pattern:?}"));
    };
    let segments: Vec<_> = relative.split('/').map(parse_repeated_name).collect();
    let mut total = 1usize;
    for (_, _, start, stop, step, options) in &segments {
        let count = repeated_name_count(*start, *stop, *step, options.as_deref());
        total = total
            .checked_mul(count)
            .filter(|total| *total <= limit)
            .ok_or_else(|| {
                format!("Variable paths expand to more than {MAX_SIMULATED_VARIABLES} variables")
            })?;
    }
    if total == 0 {
        return Err(format!("Path pattern expands to no variables: {pattern}"));
    }
    let mut paths = vec![String::new()];
    for (prefix, suffix, start, stop, step, options) in segments {
        let names = clone_name(&prefix, &suffix, start, stop, step, options)?;
        paths = paths
            .iter()
            .flat_map(|parent| names.iter().map(move |name| format!("{parent}/{name}")))
            .collect();
    }
    Ok(paths)
}

impl InboundConnection for Simulator {
    fn variable_params(&self, path: &str) -> Option<VariableParams> {
        let path_at = |index: usize| self.variables.get(index).map(|v| v.path.as_str());
        let position = self
            .by_path
            .binary_search_by(|&index| path_at(index).cmp(&Some(path)))
            .ok()?;
        let config = self.variables.get(*self.by_path.get(position)?)?;
        let mut params = VariableParams::new();
        params.insert("min".into(), json!(config.min));
        params.insert("max".into(), json!(config.max));
        Some(params)
    }

    fn next_batch(
        &mut self,
    ) -> Pin<Box<dyn Future<Output = Result<ValueBatch, String>> + Send + '_>> {
        Box::pin(async move {
            self.interval.tick().await;
            let now = Instant::now();
            let elapsed = now
                .duration_since(*self.started_at.get_or_insert(now))
                .as_secs_f64();
            let mut rng = rand::rng();
            let values = self
                .variables
                .iter()
                .map(|config| {
                    let phase = config.period_ms.filter(|ms| *ms > 0).map(|ms| {
                        let period = Duration::from_millis(ms).as_secs_f64();
                        ((elapsed % period) / period
                            + config.phase_degrees.rem_euclid(360.0) / 360.0)
                            .rem_euclid(1.0)
                    });
                    let fraction = match (config.waveform, phase) {
                        (Waveform::Sine, Some(phase)) => {
                            Some(0.5 + 0.5 * (std::f64::consts::TAU * phase).sin())
                        }
                        (Waveform::Square, Some(phase)) => {
                            Some(if phase < 0.5 { 1.0 } else { 0.0 })
                        }
                        (Waveform::Ramp, Some(phase)) => Some(phase),
                        _ => None,
                    };
                    let value = match fraction {
                        None => rng.random_range(config.min..=config.max),
                        Some(fraction) => (config.min + (config.max - config.min) * fraction)
                            .clamp(config.min, config.max),
                    };
                    VarIdValue {
                        var_id: config.path.clone(),
                        value: Some(Value {
                            typed: Some(Typed::FloatValue(value)),
                        }),
                    }
                })
                .collect();
            Ok(ValueBatch { values })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn random_config_defaults_and_rejects_invalid_intervals() {
        let config: SimulatorInstanceConfig =
            serde_json::from_value(json!({"variables":[{"path":"/test","min":0,"max":10}]}))
                .unwrap();
        assert_eq!(config.simulator.interval_ms, 1000);
        for config in [
            json!({"variables":[{"path":"/test","min":0,"max":10}],"interval_ms":0}),
            json!({"variables":[{"path":"/test","min":0,"max":10}],"interval_ms":-1}),
            json!({"variables":[{"path":"/test","min":0,"max":10}],"interval_ms":1.5}),
            json!({"variables":[{"path":"/test","min":0,"max":10}],"interval_ms":"100"}),
            json!({"variables":[{"path":"/test","min":0,"max":10}],"interval":100}),
        ] {
            assert!(
                SimulatorPlugin.create("test", &config).is_err(),
                "Accepted {config}"
            );
        }
    }

    #[tokio::test(start_paused = true)]
    async fn random_uses_configured_interval_and_skips_missed_ticks() {
        let mut source = SimulatorPlugin
            .create("test", &json!({"interval_ms":250,"variables":[{"path":"/test/first","min":7,"max":7},{"path":"/test/second","min":0.07,"max":0.07}]}))
            .unwrap();
        let first = source.next_batch().await.unwrap();
        assert_eq!(first.values.len(), 2);
        assert_eq!(first.values[0].var_id, "/test/first");
        assert_eq!(first.values[1].var_id, "/test/second");
        assert_eq!(
            first.values[1].value.as_ref().unwrap().typed,
            Some(Typed::FloatValue(0.07))
        );
        assert_eq!(
            first.values[0].value.as_ref().unwrap().typed,
            Some(Typed::FloatValue(7.0))
        );
        let start = Instant::now();
        {
            let next = source.next_batch();
            tokio::pin!(next);
            assert!(futures_util::poll!(&mut next).is_pending());
            next.await.unwrap();
        }
        assert_eq!(start.elapsed(), Duration::from_millis(250));
        tokio::time::advance(Duration::from_secs(2)).await;
        source.next_batch().await.unwrap();
        let next = source.next_batch();
        tokio::pin!(next);
        assert!(futures_util::poll!(&mut next).is_pending());
        next.await.unwrap();
    }

    #[tokio::test]
    async fn legacy_decimal_places_are_accepted_and_ignored() {
        let mut source = SimulatorPlugin
            .create(
                "test",
                &json!({"variables":[{"path":"/test","min":0.123,"max":0.123,"decimal_places":1}]}),
            )
            .unwrap();
        let batch = source.next_batch().await.unwrap();
        assert_eq!(
            batch.values[0].value.as_ref().unwrap().typed,
            Some(Typed::FloatValue(0.123))
        );
        let descriptor = SimulatorPlugin.descriptor();
        assert!(
            !serde_json::to_string(&descriptor.fields)
                .unwrap()
                .contains("decimal_places")
        );
    }

    #[tokio::test]
    async fn rejects_empty_duplicate_invalid_and_conflicting_paths() {
        assert!(
            SimulatorPlugin
                .create("test", &json!({"variables":[]}))
                .is_err()
        );
        for (path, field) in [
            ("relative", "variables.1.path"),
            ("/", "variables.1.path"),
            ("/a//b", "variables.1.path"),
            ("/a/", "variables.1.path"),
            ("/bad\0path", "variables.1.path"),
            ("/a", "variables.1.path"),
            ("/a/b", "variables.0.path"),
        ] {
            let config = json!({"variables":[
                {"path":"/a","min":0,"max":10},
                {"path":path,"min":0,"max":10}
            ]});
            match SimulatorPlugin.create("test", &config) {
                Err(error) => assert_eq!(error.field.as_deref(), Some(field), "{config}"),
                Ok(_) => panic!("Accepted {config}"),
            }
        }
    }

    #[tokio::test]
    async fn errors_name_the_field_at_fault() {
        let variable = json!({"path":"/ok","min":0,"max":10});
        for (bad, field) in [
            (json!({"path":"/x","min":5,"max":1}), "variables.1.max"),
            (
                json!({"path":"/x","waveform":"sine","min":0,"max":1}),
                "variables.1.period_ms",
            ),
            (
                json!({"path":"/x","period_ms":100,"min":0,"max":1}),
                "variables.1.waveform",
            ),
        ] {
            let config = json!({"variables":[variable, bad]});
            let error = SimulatorPlugin.create("test", &config).err().unwrap();
            assert_eq!(error.field.as_deref(), Some(field), "{config}");
        }
        let config = json!({"interval_ms":0,"variables":[variable]});
        let error = SimulatorPlugin.create("test", &config).err().unwrap();
        assert_eq!(error.field.as_deref(), Some("interval_ms"));
    }

    #[tokio::test]
    async fn path_patterns_expand_into_folders_and_variables_sharing_config() {
        let config = json!({"variables":[
            {"path":"/plant/line[1:2]/ramp[1:3]","waveform":"ramp","period_ms":1000,"phase_degrees":90,"min":0,"max":100},
            {"path":"/plant/pump[A, B]/temp","min":5,"max":5}
        ]});
        let mut source = SimulatorPlugin.create("test", &config).unwrap();
        let batch = source.next_batch().await.unwrap();
        let paths: Vec<_> = batch.values.iter().map(|v| v.var_id.as_str()).collect();
        // The relations map learns the same paths from the configuration alone.
        assert_eq!(SimulatorPlugin.written_paths(&config), paths);
        assert!(
            SimulatorPlugin
                .written_paths(&json!({"variables":[]}))
                .is_empty()
        );
        assert_eq!(
            paths,
            [
                "/plant/line1/ramp1",
                "/plant/line1/ramp2",
                "/plant/line1/ramp3",
                "/plant/line2/ramp1",
                "/plant/line2/ramp2",
                "/plant/line2/ramp3",
                "/plant/pumpA/temp",
                "/plant/pumpB/temp",
            ]
        );
        for entry in &batch.values[..6] {
            assert_eq!(
                entry.value.as_ref().unwrap().typed,
                Some(Typed::FloatValue(25.0))
            );
        }
    }

    #[tokio::test]
    async fn path_patterns_reject_oversized_empty_and_overlapping_expansions() {
        for variables in [
            json!([{"path":"/a[1:1000000]/b[1:1000000]","min":0,"max":1}]),
            json!([{"path":"/a[1:4000000000]","min":0,"max":1}]),
            json!([{"path":"/a[1:100000]","min":0,"max":1},{"path":"/b","min":0,"max":1}]),
            json!([{"path":"/a[5:1]/b[1:1000000]","min":0,"max":1}]),
            json!([{"path":"/a[1:3]","min":0,"max":1},{"path":"/a2","min":0,"max":1}]),
            json!([{"path":"/a[1:2]","min":0,"max":1},{"path":"/a1/b","min":0,"max":1}]),
            json!([{"path":"/a[1:2]/","min":0,"max":1}]),
        ] {
            assert!(
                SimulatorPlugin
                    .create("test", &json!({"variables":variables}))
                    .is_err(),
                "Accepted {variables}"
            );
        }
        assert!(
            SimulatorPlugin
                .create(
                    "test",
                    &json!({"variables":[{"path":"/a[1:100000]","min":0,"max":1}]})
                )
                .is_ok()
        );
    }

    #[tokio::test(start_paused = true)]
    async fn periodic_waveforms_follow_period_phase_and_elapsed_time() {
        let mut source = SimulatorPlugin.create("test", &json!({
            "interval_ms":250,
            "variables":[
                {"path":"/sine","waveform":"sine","min":0,"max":10,"period_ms":1000},
                {"path":"/square","waveform":"square","min":0,"max":10,"period_ms":1000},
                {"path":"/ramp","waveform":"ramp","min":0,"max":10,"period_ms":1000},
                {"path":"/shifted","waveform":"sine","min":0,"max":10,"period_ms":1000,"phase_degrees":90},
                {"path":"/negative","waveform":"ramp","min":0,"max":10,"period_ms":2000,"phase_degrees":-90}
            ]
        })).unwrap();
        for expected in [
            [5.0, 10.0, 0.0, 10.0, 7.5],
            [10.0, 10.0, 2.5, 5.0, 8.75],
            [5.0, 0.0, 5.0, 0.0, 0.0],
            [0.0, 0.0, 7.5, 5.0, 1.25],
            [5.0, 10.0, 0.0, 10.0, 2.5],
        ] {
            let batch = source.next_batch().await.unwrap();
            for (entry, expected) in batch.values.iter().zip(expected) {
                let Some(Typed::FloatValue(value)) = entry.value.as_ref().unwrap().typed else {
                    panic!("Expected float")
                };
                assert!(
                    (value - expected).abs() < 1e-9,
                    "{}: {value} != {expected}",
                    entry.var_id
                );
            }
        }
        tokio::time::advance(Duration::from_millis(2250)).await;
        let batch = source.next_batch().await.unwrap();
        assert_eq!(
            batch.values[2].value.as_ref().unwrap().typed,
            Some(Typed::FloatValue(2.5))
        );
    }

    #[tokio::test]
    async fn rejects_invalid_periodic_configuration() {
        for fields in [
            json!({"waveform":"sine"}),
            json!({"waveform":"square","period_ms":0}),
            json!({"waveform":"ramp","period_ms":-1}),
            json!({"waveform":"sine","period_ms":0.5}),
            json!({"waveform":"triangle","period_ms":1000}),
            json!({"waveform":"random","period_ms":1000}),
        ] {
            let mut variable = json!({"path":"/test","min":0,"max":10});
            variable
                .as_object_mut()
                .unwrap()
                .extend(fields.as_object().unwrap().clone());
            assert!(
                SimulatorPlugin
                    .create("test", &json!({"variables":[variable]}))
                    .is_err()
            );
        }
    }

    #[tokio::test]
    async fn form_defaults_create_valid_configurations_for_every_waveform() {
        let descriptor = SimulatorPlugin.descriptor();
        let fields = descriptor.fields.unwrap();
        let Some(FieldKind::List {
            fields: item_fields,
            ..
        }) = fields
            .iter()
            .find(|field| field.key == "variables")
            .map(|field| &field.kind)
        else {
            panic!("variables must be a list field");
        };
        for waveform in ["random", "sine", "square", "ramp"] {
            let mut item = crate::plugin_form::default_config(item_fields);
            item["path"] = json!("/test/value");
            item["waveform"] = json!(waveform);
            for field in item_fields {
                if let Some(rule) = &field.visible_when
                    && !rule.one_of.contains(&item[rule.field])
                {
                    item.as_object_mut().unwrap().remove(field.key);
                }
            }
            let mut config = crate::plugin_form::default_config(&fields);
            config["variables"] = json!([item]);
            assert!(
                SimulatorPlugin.create("test", &config).is_ok(),
                "Rejected {config}"
            );
        }
    }

    #[tokio::test]
    async fn variables_expose_min_and_max_as_creation_params() {
        let source = SimulatorPlugin
            .create(
                "test",
                &json!({"variables":[{"path":"/b[1:2]","min":1,"max":5},{"path":"/a","min":-2.5,"max":0}]}),
            )
            .unwrap();
        for (path, min, max) in [("/a", -2.5, 0.0), ("/b1", 1.0, 5.0), ("/b2", 1.0, 5.0)] {
            let params = source.variable_params(path).unwrap();
            assert_eq!(params["min"], json!(min));
            assert_eq!(params["max"], json!(max));
        }
        assert!(source.variable_params("/c").is_none());
    }
}
