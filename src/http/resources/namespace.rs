//! Admin-only namespace queries for configuration forms.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    middleware::from_fn_with_state,
    routing::get,
};
use serde::Deserialize;
use utoipa::IntoParams;

use crate::{
    http::{ApiResponse, ApiResponseEmpty, AppState, resources::auth::middleware::admin_only},
    plugin_form::VariableType,
    rtdata::pattern::PathPattern,
};

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct VariablesQuery {
    /// Folder whose variables, at any depth, are listed; `/` lists every variable.
    under: String,
    /// Comma-separated variable types to keep (`float`, `integer`, `boolean`, `text`).
    types: Option<String>,
}

#[utoipa::path(get, operation_id = "list_namespace_variables", path = "/api/namespace/variables", tag = "Namespace", security(("bearerAuth" = [])),
    params(VariablesQuery),
    responses((status = 200, description = "Sorted paths of the variables below the folder", body = ApiResponse<Vec<String>>), (status = 400, description = "Invalid folder or type", body = ApiResponseEmpty)))]
pub async fn variables(
    State(state): State<Arc<AppState>>,
    Query(query): Query<VariablesQuery>,
) -> Result<Json<ApiResponse<Vec<String>>>, (StatusCode, Json<ApiResponseEmpty>)> {
    let invalid = |message: String| {
        (
            StatusCode::BAD_REQUEST,
            Json(ApiResponseEmpty::error(message)),
        )
    };
    let types = query
        .types
        .iter()
        .flat_map(|types| types.split(','))
        .map(|name| {
            serde_json::from_value::<VariableType>(serde_json::Value::String(name.trim().into()))
                .map_err(|_| format!("Unknown variable type: {name}"))
        })
        .collect::<Result<Vec<_>, _>>()
        .map_err(invalid)?;
    let folder = query.under.trim_end_matches('/');
    let pattern = PathPattern::parse(&format!("{folder}/**")).map_err(invalid)?;
    let paths = state.var_manager.resolve_patterns(&[pattern]).await;
    let cache = state.var_manager.values_cache.read().await;
    let mut paths: Vec<String> = paths
        .into_iter()
        .filter(|path| {
            types.is_empty()
                || cache
                    .get(path)
                    .and_then(|cached| VariableType::of(cached.dtype))
                    .is_some_and(|variable_type| types.contains(&variable_type))
        })
        .collect();
    drop(cache);
    paths.sort();
    Ok(Json(ApiResponse::success(paths)))
}

pub fn mount(router: Router<Arc<AppState>>, state: Arc<AppState>) -> Router<Arc<AppState>> {
    router.merge(
        Router::new()
            .route("/api/namespace/variables", get(variables))
            .route_layer(from_fn_with_state(state, admin_only)),
    )
}
