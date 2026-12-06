use serde::Deserialize;
use serde_json::{Value, json};

use super::{Context, Outputs, PortValue, Transform, TransformPlugin, Typed, parse_params};
use crate::plugin_form::{ConfigError, FieldKind, FormField, PluginDescriptor, VariableType};

pub struct ThresholdPlugin;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Params {
    threshold: f64,
    #[serde(default)]
    hysteresis: f64,
}

/// On at `threshold` or above; off again only at `threshold - hysteresis` or below.
struct Threshold {
    params: Params,
    state: Option<bool>,
}

impl TransformPlugin for ThresholdPlugin {
    fn kind(&self) -> &'static str {
        "threshold"
    }

    fn inputs(&self) -> Vec<FormField> {
        vec![
            FormField::new("input", "Input", FieldKind::Tag)
                .required()
                .accepts(&[VariableType::Float, VariableType::Integer]),
        ]
    }

    fn outputs(&self) -> Vec<FormField> {
        vec![
            FormField::new("output", "Output", FieldKind::Tag)
                .required()
                .accepts(&[VariableType::Boolean]),
        ]
    }

    fn descriptor(&self) -> PluginDescriptor {
        PluginDescriptor::with_form(
            self.kind(),
            "Threshold",
            "Turns a number into an on/off signal, with hysteresis to avoid chattering.",
            vec![
                FormField::new("threshold", "Threshold", FieldKind::float(None, None))
                    .required()
                    .description("The output turns on at this value or above."),
                FormField::new(
                    "hysteresis",
                    "Hysteresis",
                    FieldKind::float(Some(0.0), None),
                )
                .default_value(json!(0))
                .description("The output turns off at threshold minus hysteresis or below."),
            ],
        )
        .with_summary("{inputs.input} → {outputs.output}")
    }

    fn create(&self, _: &str, params: &Value) -> Result<Box<dyn Transform>, ConfigError> {
        let params: Params = parse_params(params)?;
        if !params.threshold.is_finite() {
            return Err(ConfigError::at("threshold", "Must be a finite number"));
        }
        if !params.hysteresis.is_finite() || params.hysteresis < 0.0 {
            return Err(ConfigError::at(
                "hysteresis",
                "Must be a finite number, zero or more",
            ));
        }
        Ok(Box::new(Threshold {
            params,
            state: None,
        }))
    }
}

impl Transform for Threshold {
    fn compute(&mut self, context: &Context) -> Result<Outputs, String> {
        let Some(input) = context.number("input") else {
            return Ok(vec![]);
        };
        let Params {
            threshold,
            hysteresis,
        } = self.params;
        let on = if input >= threshold {
            true
        } else if input <= threshold - hysteresis {
            false
        } else {
            self.state.unwrap_or(false)
        };
        self.state = Some(on);
        Ok(vec![(
            "output",
            PortValue::One(Some(Typed::BooleanValue(on))),
        )])
    }

    fn reset(&mut self) {
        self.state = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn hysteresis_keeps_the_state_inside_the_band() {
        let mut transform = ThresholdPlugin
            .create("test", &json!({"threshold": 10, "hysteresis": 2}))
            .unwrap();
        let mut step = |input: f64| {
            let context = Context {
                inputs: HashMap::from([("input", PortValue::One(Some(Typed::FloatValue(input))))]),
                dt: None,
            };
            match transform.compute(&context).unwrap().as_slice() {
                [("output", PortValue::One(Some(Typed::BooleanValue(on))))] => *on,
                other => panic!("unexpected output {other:?}"),
            }
        };
        let outputs: Vec<bool> = [9.0, 10.0, 9.0, 8.5, 8.0, 9.0, 11.0]
            .into_iter()
            .map(&mut step)
            .collect();
        assert_eq!(outputs, [false, true, true, true, false, false, true]);
    }

    #[test]
    fn missing_input_writes_nothing_and_negative_hysteresis_is_rejected() {
        let mut transform = ThresholdPlugin
            .create("test", &json!({"threshold": 1}))
            .unwrap();
        let context = Context {
            inputs: HashMap::from([("input", PortValue::One(None))]),
            dt: None,
        };
        assert!(transform.compute(&context).unwrap().is_empty());
        assert!(
            ThresholdPlugin
                .create("test", &json!({"threshold": 1, "hysteresis": -1}))
                .is_err()
        );
    }
}
