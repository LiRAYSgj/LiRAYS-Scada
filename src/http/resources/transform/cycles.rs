//! Rejects processors whose outputs feed back into their own inputs, directly or
//! through other processors: with change triggers such a loop never settles.

use std::collections::{HashMap, HashSet, VecDeque};

use serde_json::Value;

/// Paths bound in one section (`inputs` or `outputs`) of a processor configuration.
fn bound_paths<'a>(config: &'a Value, section: &str) -> impl Iterator<Item = &'a str> {
    config
        .get(section)
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(|ports| ports.values())
        .flat_map(|binding| match binding {
            Value::Array(paths) => paths.iter().filter_map(Value::as_str).collect(),
            value => value.as_str().into_iter().collect::<Vec<_>>(),
        })
}

/// Fails when the candidate closes a cycle with the saved processors (`others` holds no
/// cycle, since every save is checked). The error names the processors along the cycle.
pub(super) fn check(name: &str, config: &Value, others: &[(String, Value)]) -> Result<(), String> {
    let nodes: Vec<(&str, &Value)> = std::iter::once((name, config))
        .chain(others.iter().map(|(name, config)| (name.as_str(), config)))
        .collect();
    let mut readers: HashMap<&str, Vec<usize>> = HashMap::new();
    for (index, (_, config)) in nodes.iter().enumerate() {
        for path in bound_paths(config, "inputs").collect::<HashSet<_>>() {
            readers.entry(path).or_default().push(index);
        }
    }

    // Breadth-first from the candidate, so the reported cycle is a shortest one.
    let mut parent: Vec<Option<usize>> = vec![None; nodes.len()];
    let mut visited = vec![false; nodes.len()];
    let mut queue = VecDeque::from([0]);
    while let Some(writer) = queue.pop_front() {
        for path in bound_paths(nodes[writer].1, "outputs") {
            for &reader in readers.get(path).into_iter().flatten() {
                if reader == 0 {
                    let mut chain = Vec::new();
                    let mut current = Some(writer);
                    while let Some(index) = current.filter(|&index| index != 0) {
                        chain.push(nodes[index].0);
                        current = parent[index];
                    }
                    chain.push(nodes[0].0);
                    chain.reverse();
                    chain.push(nodes[0].0);
                    return Err(format!("Processor cycle: {}", chain.join(" -> ")));
                }
                if !visited[reader] {
                    visited[reader] = true;
                    parent[reader] = Some(writer);
                    queue.push_back(reader);
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn processor(inputs: &[&str], output: &str) -> Value {
        json!({"inputs": {"values": inputs}, "outputs": {"result": output}})
    }

    fn other(name: &str, config: Value) -> (String, Value) {
        (name.into(), config)
    }

    #[test]
    fn independent_and_chained_processors_are_accepted() {
        let others = [
            other("B", processor(&["/a"], "/b")),
            other("C", processor(&["/b"], "/c")),
        ];
        assert!(check("D", &processor(&["/c", "/b"], "/d"), &others).is_ok());
        assert!(check("E", &json!({"inputs": {}, "outputs": {}}), &others).is_ok());
    }

    #[test]
    fn self_loops_are_rejected() {
        assert_eq!(
            check("A", &processor(&["/x", "/a"], "/a"), &[]),
            Err("Processor cycle: A -> A".into())
        );
    }

    #[test]
    fn direct_and_longer_cycles_are_named_in_order() {
        let others = [other("B", processor(&["/a"], "/b"))];
        assert_eq!(
            check("A", &processor(&["/b"], "/a"), &others),
            Err("Processor cycle: A -> B -> A".into())
        );
        let others = [
            other("B", processor(&["/a"], "/b")),
            other("C", processor(&["/b"], "/c")),
            other("Unrelated", processor(&["/c"], "/u")),
        ];
        assert_eq!(
            check("A", &processor(&["/c"], "/a"), &others),
            Err("Processor cycle: A -> B -> C -> A".into())
        );
    }

    #[test]
    fn single_tag_ports_take_part_in_cycles() {
        let pid = json!({"inputs": {"pv": "/level", "sp": "/sp"}, "outputs": {"out": "/valve"}});
        let others = [other("Model", processor(&["/valve"], "/level"))];
        assert_eq!(
            check("PID", &pid, &others),
            Err("Processor cycle: PID -> Model -> PID".into())
        );
    }
}
