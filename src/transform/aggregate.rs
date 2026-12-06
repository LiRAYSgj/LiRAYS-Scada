use serde::Deserialize;
use serde_json::{Value, json};

use super::{Context, Outputs, PortValue, Transform, TransformPlugin, Typed, number, parse_params};
use crate::plugin_form::{
    ConfigError, FieldKind, FolderDrop, FormField, PluginDescriptor, VariableType,
};

const NUMBERS: &[VariableType] = &[VariableType::Float, VariableType::Integer];

pub struct AggregatePlugin;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Operation {
    Sum,
    Average,
    Min,
    Max,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Params {
    op: Operation,
}

struct Aggregate {
    op: Operation,
}

impl TransformPlugin for AggregatePlugin {
    fn kind(&self) -> &'static str {
        "aggregate"
    }

    fn inputs(&self) -> Vec<FormField> {
        vec![
            FormField::new("values", "Values", FieldKind::TagList)
                .required()
                .folder_drop(FolderDrop::Expand)
                .accepts(NUMBERS)
                .description("Variables without a value are ignored."),
        ]
    }

    fn outputs(&self) -> Vec<FormField> {
        vec![
            FormField::new("result", "Result", FieldKind::Tag)
                .required()
                .accepts(&[VariableType::Float]),
        ]
    }

    fn descriptor(&self) -> PluginDescriptor {
        PluginDescriptor::with_form(
            self.kind(),
            "Aggregate",
            "Sum, average, minimum or maximum of several numeric variables.",
            vec![
                FormField::new(
                    "op",
                    "Operation",
                    FieldKind::select(&[
                        ("sum", "Sum"),
                        ("average", "Average"),
                        ("min", "Minimum"),
                        ("max", "Maximum"),
                    ]),
                )
                .required()
                .default_value(json!("average")),
            ],
        )
        .with_summary("{inputs.values} → {outputs.result}")
    }

    fn create(&self, _: &str, params: &Value) -> Result<Box<dyn Transform>, ConfigError> {
        let Params { op } = parse_params(params)?;
        Ok(Box::new(Aggregate { op }))
    }
}

impl Transform for Aggregate {
    fn compute(&mut self, context: &Context) -> Result<Outputs, String> {
        let values: Vec<f64> = context
            .many("values")
            .iter()
            .filter_map(|value| value.as_ref().and_then(number))
            .collect();
        if values.is_empty() {
            return Ok(vec![]);
        }
        let result = match self.op {
            Operation::Sum => values.iter().sum(),
            Operation::Average => values.iter().sum::<f64>() / values.len() as f64,
            Operation::Min => values.iter().copied().fold(f64::INFINITY, f64::min),
            Operation::Max => values.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        };
        Ok(vec![(
            "result",
            PortValue::One(Some(Typed::FloatValue(result))),
        )])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn run(op: &str, values: Vec<Option<Typed>>) -> Outputs {
        let mut transform = AggregatePlugin.create("test", &json!({"op": op})).unwrap();
        let context = Context {
            inputs: HashMap::from([("values", PortValue::Many(values))]),
            dt: None,
        };
        transform.compute(&context).unwrap()
    }

    fn result(value: f64) -> Outputs {
        vec![("result", PortValue::One(Some(Typed::FloatValue(value))))]
    }

    #[test]
    fn operations_ignore_missing_and_non_numeric_inputs() {
        let values = vec![
            Some(Typed::FloatValue(1.5)),
            None,
            Some(Typed::IntegerValue(4)),
            Some(Typed::BooleanValue(true)),
            Some(Typed::FloatValue(-2.5)),
        ];
        assert_eq!(run("sum", values.clone()), result(3.0));
        assert_eq!(run("average", values.clone()), result(1.0));
        assert_eq!(run("min", values.clone()), result(-2.5));
        assert_eq!(run("max", values), result(4.0));
    }

    #[test]
    fn nothing_is_written_without_values() {
        assert!(run("sum", vec![None, None]).is_empty());
        assert!(run("average", vec![]).is_empty());
    }

    #[test]
    fn unknown_operations_are_rejected() {
        assert!(
            AggregatePlugin
                .create("test", &json!({"op": "median"}))
                .is_err()
        );
        assert!(AggregatePlugin.create("test", &json!({})).is_err());
    }
}
