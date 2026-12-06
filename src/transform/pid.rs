use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    Context, Outputs, PortValue, Transform, TransformPlugin, Triggers, Typed, parse_params,
};
use crate::plugin_form::{ConfigError, FieldKind, FormField, PluginDescriptor, VariableType};

pub struct PidPlugin;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Params {
    kp: f64,
    #[serde(default)]
    ki: f64,
    #[serde(default)]
    kd: f64,
    out_min: f64,
    out_max: f64,
}

/// Parallel-form PID with the derivative on the measurement (no kick on setpoint
/// changes) and conditional integration as anti-windup.
struct Pid {
    params: Params,
    integral: f64,
    last_pv: Option<f64>,
}

impl TransformPlugin for PidPlugin {
    fn kind(&self) -> &'static str {
        "pid"
    }

    fn inputs(&self) -> Vec<FormField> {
        let number = [VariableType::Float, VariableType::Integer];
        vec![
            FormField::new("pv", "Process variable", FieldKind::Tag)
                .required()
                .accepts(&number),
            FormField::new("sp", "Setpoint", FieldKind::Tag)
                .required()
                .accepts(&number),
        ]
    }

    fn outputs(&self) -> Vec<FormField> {
        vec![
            FormField::new("out", "Output", FieldKind::Tag)
                .required()
                .accepts(&[VariableType::Float]),
        ]
    }

    fn descriptor(&self) -> PluginDescriptor {
        let gain = |key, label, default: f64| {
            FormField::new(key, label, FieldKind::float(None, None))
                .required()
                .default_value(json!(default))
        };
        PluginDescriptor::with_form(
            self.kind(),
            "PID controller",
            "Drives the output so the process variable follows the setpoint. Runs periodically.",
            vec![
                gain("kp", "Proportional gain (Kp)", 1.0),
                gain("ki", "Integral gain (Ki, per second)", 0.0),
                gain("kd", "Derivative gain (Kd, seconds)", 0.0),
                gain("out_min", "Output minimum", 0.0),
                gain("out_max", "Output maximum", 100.0),
            ],
        )
        .with_summary("{inputs.pv} → {outputs.out}")
    }

    fn triggers(&self) -> Triggers {
        Triggers {
            on_change: false,
            periodic: true,
        }
    }

    fn create(&self, _: &str, params: &Value) -> Result<Box<dyn Transform>, ConfigError> {
        let params: Params = parse_params(params)?;
        let values = [
            ("kp", params.kp),
            ("ki", params.ki),
            ("kd", params.kd),
            ("out_min", params.out_min),
            ("out_max", params.out_max),
        ];
        if let Some((key, _)) = values.iter().find(|(_, value)| !value.is_finite()) {
            return Err(ConfigError::at(*key, "Must be a finite number"));
        }
        if params.out_min >= params.out_max {
            return Err(ConfigError::at(
                "out_max",
                "Must be above the output minimum",
            ));
        }
        Ok(Box::new(Pid {
            params,
            integral: 0.0,
            last_pv: None,
        }))
    }
}

impl Transform for Pid {
    fn compute(&mut self, context: &Context) -> Result<Outputs, String> {
        let (Some(pv), Some(sp)) = (context.number("pv"), context.number("sp")) else {
            return Err("Process variable and setpoint need numeric values".into());
        };
        let Params {
            kp,
            ki,
            kd,
            out_min,
            out_max,
        } = self.params;
        let error = sp - pv;
        let dt = context.dt.map(|dt| dt.as_secs_f64()).filter(|dt| *dt > 0.0);
        let derivative = match (dt, self.last_pv) {
            (Some(dt), Some(last_pv)) => -kd * (pv - last_pv) / dt,
            _ => 0.0,
        };
        self.last_pv = Some(pv);
        let unclamped = kp * error + self.integral + derivative;
        // Integrate only while the output is not saturated in the direction of the error.
        if let Some(dt) = dt {
            let winding_up =
                (unclamped >= out_max && error > 0.0) || (unclamped <= out_min && error < 0.0);
            if !winding_up {
                self.integral = (self.integral + ki * error * dt).clamp(out_min, out_max);
            }
        }
        let output = (kp * error + self.integral + derivative).clamp(out_min, out_max);
        if !output.is_finite() {
            self.reset();
            return Err("PID output is not finite".into());
        }
        Ok(vec![(
            "out",
            PortValue::One(Some(Typed::FloatValue(output))),
        )])
    }

    fn reset(&mut self) {
        self.integral = 0.0;
        self.last_pv = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::HashMap, time::Duration};

    fn step(transform: &mut Box<dyn Transform>, pv: f64, sp: f64, dt: Option<f64>) -> f64 {
        let context = Context {
            inputs: HashMap::from([
                ("pv", PortValue::One(Some(Typed::FloatValue(pv)))),
                ("sp", PortValue::One(Some(Typed::IntegerValue(sp as i64)))),
            ]),
            dt: dt.map(Duration::from_secs_f64),
        };
        match transform.compute(&context).unwrap().as_slice() {
            [("out", PortValue::One(Some(Typed::FloatValue(out))))] => *out,
            other => panic!("unexpected output {other:?}"),
        }
    }

    fn pid(params: Value) -> Box<dyn Transform> {
        PidPlugin.create("test", &params).unwrap()
    }

    #[test]
    fn proportional_integral_and_derivative_terms() {
        let mut p = pid(json!({"kp": 2, "out_min": -100, "out_max": 100}));
        assert_eq!(step(&mut p, 7.0, 10.0, None), 6.0);

        let mut pi = pid(json!({"kp": 0, "ki": 0.5, "out_min": -100, "out_max": 100}));
        assert_eq!(step(&mut pi, 6.0, 10.0, None), 0.0);
        assert_eq!(step(&mut pi, 6.0, 10.0, Some(1.0)), 2.0);
        assert_eq!(step(&mut pi, 6.0, 10.0, Some(2.0)), 6.0);

        let mut pd = pid(json!({"kp": 0, "kd": 1, "out_min": -100, "out_max": 100}));
        assert_eq!(step(&mut pd, 5.0, 10.0, None), 0.0);
        assert_eq!(step(&mut pd, 7.0, 10.0, Some(0.5)), -4.0);
    }

    #[test]
    fn output_is_limited_and_the_integral_does_not_wind_up() {
        let mut pi = pid(json!({"kp": 1, "ki": 1, "out_min": 0, "out_max": 10}));
        for _ in 0..100 {
            assert_eq!(step(&mut pi, 0.0, 50.0, Some(1.0)), 10.0);
        }
        // Without windup, the output leaves saturation as soon as the error reverses.
        assert!(step(&mut pi, 60.0, 50.0, Some(1.0)) < 10.0);
    }

    #[test]
    fn missing_inputs_are_errors_and_reset_clears_state() {
        let mut pi = pid(json!({"kp": 0, "ki": 1, "out_min": -100, "out_max": 100}));
        step(&mut pi, 0.0, 5.0, None);
        assert_eq!(step(&mut pi, 0.0, 5.0, Some(1.0)), 5.0);
        let context = Context {
            inputs: HashMap::from([("pv", PortValue::One(None))]),
            dt: Some(Duration::from_secs(1)),
        };
        assert!(pi.compute(&context).is_err());
        pi.reset();
        assert_eq!(step(&mut pi, 0.0, 5.0, None), 0.0);
    }

    #[test]
    fn invalid_limits_and_on_change_are_rejected() {
        assert!(
            PidPlugin
                .create("test", &json!({"kp": 1, "out_min": 5, "out_max": 5}))
                .is_err()
        );
        assert!(!PidPlugin.triggers().on_change);
    }
}
