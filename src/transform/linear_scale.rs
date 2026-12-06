use serde::Deserialize;
use serde_json::{Value, json};

use super::{Context, Outputs, PortValue, Transform, TransformPlugin, Typed, parse_params};
use crate::plugin_form::{ConfigError, FieldKind, FormField, PluginDescriptor, VariableType};

pub struct LinearScalePlugin;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinearScale {
    in_min: f64,
    in_max: f64,
    out_min: f64,
    out_max: f64,
    #[serde(default)]
    clamp: bool,
}

impl TransformPlugin for LinearScalePlugin {
    fn kind(&self) -> &'static str {
        "linear_scale"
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
                .accepts(&[VariableType::Float]),
        ]
    }

    fn descriptor(&self) -> PluginDescriptor {
        let number = |key, label, default: f64| {
            FormField::new(key, label, FieldKind::float(None, None))
                .required()
                .default_value(json!(default))
        };
        PluginDescriptor::with_form(
            self.kind(),
            "Linear scale",
            "Maps the input range onto the output range, for example 4–20 mA to 0–100 %.",
            vec![
                number("in_min", "Input minimum", 0.0),
                number("in_max", "Input maximum", 100.0),
                number("out_min", "Output minimum", 0.0),
                number("out_max", "Output maximum", 100.0),
                FormField::new("clamp", "Clamp to the output range", FieldKind::Boolean)
                    .default_value(json!(false)),
            ],
        )
        .with_summary("{inputs.input} → {outputs.output}")
    }

    fn create(&self, _: &str, params: &Value) -> Result<Box<dyn Transform>, ConfigError> {
        let scale: LinearScale = parse_params(params)?;
        let limits = [
            ("in_min", scale.in_min),
            ("in_max", scale.in_max),
            ("out_min", scale.out_min),
            ("out_max", scale.out_max),
        ];
        if let Some((key, _)) = limits.iter().find(|(_, limit)| !limit.is_finite()) {
            return Err(ConfigError::at(*key, "Must be a finite number"));
        }
        if scale.in_min == scale.in_max {
            return Err(ConfigError::at(
                "in_max",
                "Must differ from the input minimum",
            ));
        }
        Ok(Box::new(scale))
    }
}

impl Transform for LinearScale {
    fn compute(&mut self, context: &Context) -> Result<Outputs, String> {
        let Some(input) = context.number("input") else {
            return Ok(vec![]);
        };
        let ratio = (input - self.in_min) / (self.in_max - self.in_min);
        let mut output = self.out_min + ratio * (self.out_max - self.out_min);
        if self.clamp {
            output = output.clamp(
                self.out_min.min(self.out_max),
                self.out_min.max(self.out_max),
            );
        }
        if !output.is_finite() {
            return Err(format!("Scaling {input} overflows"));
        }
        Ok(vec![(
            "output",
            PortValue::One(Some(Typed::FloatValue(output))),
        )])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn scale(params: Value, input: Option<Typed>) -> Outputs {
        let mut transform = LinearScalePlugin.create("test", &params).unwrap();
        let context = Context {
            inputs: HashMap::from([("input", PortValue::One(input))]),
            dt: None,
        };
        transform.compute(&context).unwrap()
    }

    fn output(value: f64) -> Outputs {
        vec![("output", PortValue::One(Some(Typed::FloatValue(value))))]
    }

    #[test]
    fn maps_ranges_including_inverted_ones_and_clamps_on_request() {
        let ma = json!({"in_min": 4, "in_max": 20, "out_min": 0, "out_max": 100});
        assert_eq!(
            scale(ma.clone(), Some(Typed::IntegerValue(12))),
            output(50.0)
        );
        assert_eq!(
            scale(ma.clone(), Some(Typed::FloatValue(24.0))),
            output(125.0)
        );
        let mut clamped = ma;
        clamped["clamp"] = json!(true);
        assert_eq!(
            scale(clamped.clone(), Some(Typed::FloatValue(24.0))),
            output(100.0)
        );
        assert_eq!(scale(clamped, Some(Typed::FloatValue(0.0))), output(0.0));
        let inverted =
            json!({"in_min": 0, "in_max": 10, "out_min": 100, "out_max": 0, "clamp": true});
        assert_eq!(
            scale(inverted.clone(), Some(Typed::FloatValue(2.0))),
            output(80.0)
        );
        assert_eq!(scale(inverted, Some(Typed::FloatValue(20.0))), output(0.0));
    }

    #[test]
    fn missing_input_writes_nothing() {
        let params = json!({"in_min": 0, "in_max": 1, "out_min": 0, "out_max": 1});
        assert!(scale(params.clone(), None).is_empty());
        assert!(scale(params, Some(Typed::TextValue("x".into()))).is_empty());
    }

    #[test]
    fn empty_input_range_is_rejected() {
        let params = json!({"in_min": 5, "in_max": 5, "out_min": 0, "out_max": 1});
        assert!(LinearScalePlugin.create("test", &params).is_err());
    }
}
