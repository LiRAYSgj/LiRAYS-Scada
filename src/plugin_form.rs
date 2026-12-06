//! Declarative configuration forms that plugins expose so clients can render
//! create and edit forms without plugin-specific UI code.
//!
//! A form only describes the configuration; the plugin's `create` remains the
//! authoritative validation.

use lirays_scada_proto::namespace::v1::VarDataType;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;

/// A rejected configuration. `field` is the dotted path of the form field at fault,
/// such as `target.host` or `variables.2.max`, so clients can show the message next
/// to it; errors without a field concern the configuration as a whole.
#[derive(Clone, Debug, PartialEq)]
pub struct ConfigError {
    pub field: Option<String>,
    pub message: String,
}

impl ConfigError {
    pub fn at(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            field: Some(field.into()),
            message: message.into(),
        }
    }

    /// Nests the field under `prefix`, for a section validated on its own.
    pub fn within(mut self, prefix: &str) -> Self {
        self.field = self.field.map(|field| format!("{prefix}.{field}"));
        self
    }
}

impl From<String> for ConfigError {
    fn from(message: String) -> Self {
        Self {
            field: None,
            message,
        }
    }
}

impl From<&str> for ConfigError {
    fn from(message: &str) -> Self {
        message.to_string().into()
    }
}

impl std::fmt::Display for ConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.field {
            Some(field) => write!(f, "{field}: {}", self.message),
            None => f.write_str(&self.message),
        }
    }
}

#[derive(Clone, Serialize, ToSchema)]
pub struct PluginDescriptor {
    pub plugin_type: String,
    pub display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `None` when the plugin declares no form: clients edit the raw JSON configuration.
    #[schema(value_type = Option<Vec<Object>>)]
    pub fields: Option<Vec<FormField>>,
    /// The text that tells instances apart in lists, such as `{target.host}:{target.port}`.
    /// Each `{path}` is a dotted path into the instance configuration; see
    /// [`PluginDescriptor::validate_summary`].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

impl PluginDescriptor {
    /// A descriptor without a form.
    pub fn new(plugin_type: &str) -> Self {
        Self {
            plugin_type: plugin_type.into(),
            display_name: plugin_type.into(),
            description: None,
            fields: None,
            summary: None,
        }
    }

    pub fn with_form(
        plugin_type: &str,
        display_name: &str,
        description: &str,
        fields: Vec<FormField>,
    ) -> Self {
        Self {
            plugin_type: plugin_type.into(),
            display_name: display_name.into(),
            description: Some(description.into()),
            fields: Some(fields),
            summary: None,
        }
    }

    /// Sets the summary template. Paths are relative to the whole instance
    /// configuration, so wrapped forms include their prefix, such as `target.`.
    pub fn with_summary(mut self, template: &str) -> Self {
        self.summary = Some(template.into());
        self
    }

    /// Checks that every `{path}` of the summary names a field that holds a
    /// displayable value: not a secret, a JSON object, a group, or a list itself.
    /// Lists along the path are crossed into their item fields.
    pub fn validate_summary(&self) -> Result<(), String> {
        let Some(template) = &self.summary else {
            return Ok(());
        };
        let fields = self.fields.as_deref().unwrap_or_default();
        let mut rest = template.as_str();
        while let Some(start) = rest.find('{') {
            let after = &rest[start + 1..];
            let end = after
                .find('}')
                .ok_or_else(|| format!("Unclosed placeholder in summary `{template}`"))?;
            let path = &after[..end];
            summary_field(fields, path)
                .map_err(|message| format!("Summary placeholder `{{{path}}}`: {message}"))?;
            rest = &after[end + 1..];
        }
        if rest.contains('}') {
            return Err(format!("Unopened placeholder in summary `{template}`"));
        }
        Ok(())
    }
}

fn summary_field(fields: &[FormField], path: &str) -> Result<(), String> {
    let (key, rest) = match path.split_once('.') {
        Some((key, rest)) => (key, Some(rest)),
        None => (path, None),
    };
    let field = fields
        .iter()
        .find(|field| field.key == key)
        .ok_or_else(|| format!("no field `{key}`"))?;
    match (&field.kind, rest) {
        (FieldKind::Group { fields } | FieldKind::List { fields, .. }, Some(rest)) => {
            summary_field(fields, rest)
        }
        (_, Some(_)) => Err(format!("`{key}` has no nested fields")),
        (FieldKind::Secret, None) => Err("secrets cannot be shown".into()),
        (FieldKind::Json | FieldKind::Group { .. } | FieldKind::List { .. }, None) => {
            Err(format!("`{key}` is not a single value"))
        }
        (_, None) => Ok(()),
    }
}

/// One configuration key. `key` is the JSON object key inside the enclosing object.
#[derive(Clone, Serialize)]
pub struct FormField {
    pub key: &'static str,
    pub label: &'static str,
    #[serde(flatten)]
    pub kind: FieldKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<&'static str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub placeholder: Option<&'static str>,
    /// Hidden fields are omitted from the submitted configuration.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visible_when: Option<VisibleWhen>,
    /// For `tag` and `tag_list`: what a folder dropped from the namespace tree becomes.
    /// Without it, the folder path itself is entered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_drop: Option<FolderDrop>,
    /// For `tag` and `tag_list`: variable types the field accepts; empty accepts any.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub accepts: Vec<VariableType>,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FolderDrop {
    /// The pattern `folder/**`, selecting every variable below it, including future ones.
    Pattern,
    /// The paths of the variables currently below the folder.
    Expand,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum VariableType {
    Float,
    Integer,
    Boolean,
    Text,
}

impl VariableType {
    pub fn of(data_type: VarDataType) -> Option<Self> {
        match data_type {
            VarDataType::Float => Some(Self::Float),
            VarDataType::Integer => Some(Self::Integer),
            VarDataType::Boolean => Some(Self::Boolean),
            VarDataType::Text => Some(Self::Text),
            VarDataType::Unspecified => None,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FieldKind {
    Text,
    Textarea,
    /// Never returned by the instance API; omitted on update to keep the stored value.
    /// Only supported at the top level or inside groups, not inside lists.
    Secret,
    Number {
        integer: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        min: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        max: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        step: Option<f64>,
    },
    Boolean,
    Select {
        options: Vec<SelectOption>,
    },
    /// A namespace path or pattern.
    Tag,
    /// An array of namespace paths or patterns.
    TagList,
    /// A free JSON object.
    Json,
    /// A nested object.
    Group {
        fields: Vec<FormField>,
    },
    /// An array of objects.
    List {
        fields: Vec<FormField>,
        #[serde(skip_serializing_if = "Option::is_none")]
        min_items: Option<u32>,
    },
}

#[derive(Clone, Serialize)]
pub struct SelectOption {
    pub value: &'static str,
    pub label: &'static str,
}

/// Shows a field only while a sibling field holds one of the listed values.
#[derive(Clone, Serialize)]
pub struct VisibleWhen {
    pub field: &'static str,
    pub one_of: Vec<Value>,
}

impl FormField {
    pub fn new(key: &'static str, label: &'static str, kind: FieldKind) -> Self {
        Self {
            key,
            label,
            kind,
            description: None,
            required: false,
            default: None,
            placeholder: None,
            visible_when: None,
            folder_drop: None,
            accepts: Vec::new(),
        }
    }

    pub fn required(mut self) -> Self {
        self.required = true;
        self
    }

    pub fn default_value(mut self, value: Value) -> Self {
        self.default = Some(value);
        self
    }

    pub fn description(mut self, description: &'static str) -> Self {
        self.description = Some(description);
        self
    }

    pub fn placeholder(mut self, placeholder: &'static str) -> Self {
        self.placeholder = Some(placeholder);
        self
    }

    pub fn folder_drop(mut self, folder_drop: FolderDrop) -> Self {
        self.folder_drop = Some(folder_drop);
        self
    }

    pub fn accepts(mut self, types: &[VariableType]) -> Self {
        self.accepts = types.to_vec();
        self
    }

    pub fn visible_when(mut self, field: &'static str, one_of: Vec<Value>) -> Self {
        self.visible_when = Some(VisibleWhen { field, one_of });
        self
    }
}

impl FieldKind {
    pub fn integer(min: Option<f64>, max: Option<f64>) -> Self {
        Self::Number {
            integer: true,
            min,
            max,
            step: Some(1.0),
        }
    }

    pub fn float(min: Option<f64>, max: Option<f64>) -> Self {
        Self::Number {
            integer: false,
            min,
            max,
            step: None,
        }
    }

    pub fn select(options: &[(&'static str, &'static str)]) -> Self {
        Self::Select {
            options: options
                .iter()
                .map(|&(value, label)| SelectOption { value, label })
                .collect(),
        }
    }
}

/// Removes `secret` values from a configuration before it leaves the server.
pub fn redact_secrets(fields: &[FormField], config: &mut Value) {
    let Value::Object(object) = config else {
        return;
    };
    for field in fields {
        match &field.kind {
            FieldKind::Secret => {
                object.remove(field.key);
            }
            FieldKind::Group { fields } => {
                if let Some(nested) = object.get_mut(field.key) {
                    redact_secrets(fields, nested);
                }
            }
            _ => {}
        }
    }
}

/// The configuration a client gets by accepting every default; used by plugin
/// tests to keep forms and configuration structs in sync.
#[cfg(test)]
pub(crate) fn default_config(fields: &[FormField]) -> Value {
    let mut object = serde_json::Map::new();
    for field in fields {
        let value = match (&field.kind, &field.default) {
            (_, Some(value)) => value.clone(),
            (FieldKind::Group { fields }, None) => default_config(fields),
            _ => continue,
        };
        object.insert(field.key.into(), value);
    }
    Value::Object(object)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn secrets_are_redacted_at_top_level_and_in_groups() {
        let fields = vec![
            FormField::new("user", "User", FieldKind::Text),
            FormField::new("password", "Password", FieldKind::Secret),
            FormField::new(
                "auth",
                "Auth",
                FieldKind::Group {
                    fields: vec![FormField::new("token", "Token", FieldKind::Secret)],
                },
            ),
        ];
        let mut config = json!({"user": "a", "password": "p", "auth": {"token": "t", "x": 1}});
        redact_secrets(&fields, &mut config);
        assert_eq!(config, json!({"user": "a", "auth": {"x": 1}}));
    }

    #[test]
    fn summary_paths_must_name_displayable_fields() {
        let descriptor = PluginDescriptor::with_form(
            "x",
            "X",
            "",
            vec![
                FormField::new("password", "Password", FieldKind::Secret),
                FormField::new(
                    "target",
                    "Target",
                    FieldKind::Group {
                        fields: vec![FormField::new("host", "Host", FieldKind::Text)],
                    },
                ),
                FormField::new(
                    "variables",
                    "Variables",
                    FieldKind::List {
                        min_items: None,
                        fields: vec![FormField::new("path", "Path", FieldKind::Tag)],
                    },
                ),
            ],
        );
        let check = |template: &str| descriptor.clone().with_summary(template).validate_summary();
        assert!(check("{target.host} ({variables.path})").is_ok());
        assert!(check("no placeholders").is_ok());
        for invalid in [
            "{password}",
            "{target}",
            "{variables}",
            "{target.port}",
            "{target.host.x}",
            "{target.host",
            "target.host}",
        ] {
            assert!(check(invalid).is_err(), "{invalid} should be rejected");
        }
        assert!(descriptor.validate_summary().is_ok());
    }

    #[test]
    fn fields_serialize_with_flattened_type() {
        let field = FormField::new("port", "Port", FieldKind::integer(Some(1.0), Some(65535.0)))
            .required()
            .visible_when("mode", vec![json!("polling")]);
        assert_eq!(
            serde_json::to_value(field).unwrap(),
            json!({
                "key": "port", "label": "Port", "type": "number", "integer": true,
                "min": 1.0, "max": 65535.0, "step": 1.0, "required": true,
                "visible_when": {"field": "mode", "one_of": ["polling"]}
            })
        );
        let tags = FormField::new("values", "Values", FieldKind::TagList)
            .folder_drop(FolderDrop::Expand)
            .accepts(&[VariableType::Float, VariableType::Integer]);
        assert_eq!(
            serde_json::to_value(tags).unwrap(),
            json!({
                "key": "values", "label": "Values", "type": "tag_list",
                "folder_drop": "expand", "accepts": ["float", "integer"]
            })
        );
    }
}
