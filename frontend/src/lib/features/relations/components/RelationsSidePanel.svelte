<script lang="ts">
  import { goto } from "$app/navigation";
  import { Crosshair, ExternalLink } from "lucide-svelte";
  import { Button } from "$lib/components/Button";
  import VariableList from "./VariableList.svelte";
  import WidgetList from "./WidgetList.svelte";
  import {
    actorFlows,
    KIND_COLORS,
    KIND_LABELS,
    ORPHAN_LABELS,
    type RelationsModel,
  } from "../graph";
  import type { FocusTarget, Graph, GraphNodeKind, OrphanKind, Selection } from "../types";

  interface Props {
    model: RelationsModel;
    graph: Graph;
    selection: Selection | null;
    onFocus: (target: FocusTarget) => void;
    onHide: () => void;
  }

  let { model, graph, selection, onFocus, onHide }: Props = $props();

  type Tab = "widgets" | "inputs" | "outputs";

  let tab = $state<Tab>("widgets");

  const node = $derived(
    selection?.type === "node" ? graph.nodes.find((n) => n.id === selection.id) : undefined,
  );
  const edge = $derived(
    selection?.type === "edge" ? graph.edges.find((e) => e.id === selection.id) : undefined,
  );
  const titleOf = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? id;

  /** Name and color of a flow endpoint key from `actorFlows`. */
  function endpoint(key: string): { name: string; color: string; actor?: number } {
    if (key.startsWith("a:")) {
      const index = Number(key.slice(2));
      const actor = model.actors[index];
      return { name: actor.name, color: KIND_COLORS[actor.kind], actor: index };
    }
    const kind = key.slice(2) as OrphanKind;
    return { name: ORPHAN_LABELS[kind].title, color: KIND_COLORS[kind] };
  }

</script>

{#snippet header(kind: GraphNodeKind | "flow", title: string, meta = "")}
  <div class="border-b border-border px-4 pt-3.5 pb-2.5">
    <div class="flex items-center gap-1.5 text-[10.5px] tracking-wider text-muted-foreground uppercase">
      <span
        class="inline-block size-2 rounded-full"
        style={`background:${kind === "flow" ? "var(--primary)" : KIND_COLORS[kind]}`}
      ></span>
      {kind === "flow" ? "Flow" : KIND_LABELS[kind]}
    </div>
    <h3 class="mt-0.5 text-[15px] font-semibold break-all text-foreground">{title}</h3>
    {#if meta}
      <div class="text-xs text-muted-foreground">{meta}</div>
    {/if}
  </div>
{/snippet}

{#snippet relationList(title: string, keys: string[], empty: string)}
  <div class="border-b border-border px-4 py-2.5">
    <h4 class="mb-1.5 text-[11px] tracking-wider text-muted-foreground uppercase">{title}</h4>
    {#each keys as key (key)}
      {@const target = endpoint(key)}
      <button
        type="button"
        class="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded px-1.5 py-1 text-left text-[12.5px] text-foreground hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
        disabled={target.actor === undefined}
        title={target.actor === undefined ? undefined : `Focus ${target.name}`}
        onclick={() => target.actor !== undefined && onFocus({ type: "actor", index: target.actor })}
      >
        <span class="inline-block size-2 shrink-0 rounded-full" style={`background:${target.color}`}></span>
        <span class="truncate">{target.name}</span>
      </button>
    {:else}
      <div class="text-xs text-muted-foreground">{empty}</div>
    {/each}
  </div>
{/snippet}

<aside class="flex min-h-0 w-[380px] shrink-0 flex-col border-l border-border bg-card">
  <div class="flex items-center justify-between border-b border-border px-4 py-2">
    <h3 class="text-sm font-semibold text-foreground">Relations Inspector</h3>
    <Button variant="icon" title="Hide inspector" ariaLabel="Hide inspector" label="×" onclick={onHide} />
  </div>
  {#if edge}
    {@render header("flow", `${titleOf(edge.source)} → ${titleOf(edge.target)}`)}
    {#key edge.id}
      <VariableList
        {model}
        variables={edge.vars}
        onPick={(index) => onFocus({ type: "variable", index })}
      />
    {/key}
  {:else if node?.variable !== undefined}
    {@const index = node.variable}
    {@const variable = model.snapshot.variables[index]}
    {@render header("variable", variable.path, variable.data_type ?? "Not created yet")}
    {@render relationList(
      "Written by",
      model.writers[index].map((i) => `a:${i}`),
      `Nobody known (${ORPHAN_LABELS.no_writer.hint})`,
    )}
    {@render relationList(
      "Read by",
      model.readers[index].map((i) => `a:${i}`),
      `Nobody known (${ORPHAN_LABELS.no_reader.hint})`,
    )}
    {#if !node.focus}
      <div class="px-4 py-2.5">
        <Button
          variant="outline-accent"
          icon={Crosshair}
          label="Focus this variable"
          onclick={() => onFocus({ type: "variable", index })}
        />
      </div>
    {/if}
  {:else if node?.actor !== undefined}
    {@const index = node.actor}
    {@const actor = model.actors[index]}
    {@const instance = actor.instance === undefined ? undefined : model.snapshot.instances[actor.instance]}
    {@const view = actor.view === undefined ? undefined : model.snapshot.views[actor.view]}
    {@const flows = actorFlows(model, index)}
    {@const tabs = (
      view
        ? [["widgets", "Widgets", actor.widgets?.length ?? 0]]
        : [
            ["inputs", "Inputs", actor.inputs.length],
            ["outputs", "Outputs", actor.outputs.length],
          ]
    ) as [Tab, string, number][]}
    {@const shown = tabs.find(([key, , count]) => key === tab && count > 0)?.[0] ??
      tabs.find(([, , count]) => count > 0)?.[0]}
    <div class="border-b border-border px-4 pt-3.5 pb-2.5">
      <div class="flex items-center gap-1.5 text-[10.5px] tracking-wider text-muted-foreground uppercase">
        <span class="inline-block size-2 rounded-full" style={`background:${KIND_COLORS[actor.kind]}`}></span>
        {KIND_LABELS[actor.kind]}
      </div>
      <h3 class="mt-0.5 text-[15px] font-semibold break-all text-foreground">{actor.name}</h3>
      {#if instance?.status.last_error}
        <div class="mt-1 font-mono text-xs break-all text-destructive">{instance.status.last_error}</div>
      {/if}
    </div>
    <div class="max-h-[38%] shrink-0 overflow-auto">
      {#if flows.receives.length > 0}
        {@render relationList(
          "Receives from",
          flows.receives.map(([key]) => key),
          "",
        )}
      {/if}
      {#if flows.sends.length > 0}
        {@render relationList(
          "Sends to",
          flows.sends.map(([key]) => key),
          "",
        )}
      {/if}
      {#if !node.focus || view}
        <div class="flex flex-wrap gap-2 border-b border-border px-4 py-2.5">
          {#if !node.focus}
            <Button
              variant="outline-accent"
              icon={Crosshair}
              label="Open in focus"
              onclick={() => onFocus({ type: "actor", index })}
            />
          {/if}
          {#if view}
            <Button
              variant="outline"
              icon={ExternalLink}
              label="Open view"
              title={`Edit ${view.name}`}
              onclick={() => void goto(`/views/${view.id}`)}
            />
          {/if}
        </div>
      {/if}
    </div>
    {#if shown}
      <div class="flex gap-1 px-4 pt-2" role="tablist">
        {#each tabs as [key, label, count] (key)}
          {#if count > 0}
            <button
              type="button"
              role="tab"
              aria-selected={shown === key}
              class="border-b-2 px-2 pt-1 pb-1.5 text-[12.5px] {shown === key
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground'}"
              onclick={() => (tab = key)}>{label}</button
            >
          {/if}
        {/each}
      </div>
      {#if shown === "widgets"}
        {#key index}
          <WidgetList
            {model}
            uses={actor.widgets ?? []}
            onPick={(variable) => onFocus({ type: "variable", index: variable })}
          />
        {/key}
      {:else}
        {#key `${index}:${shown}`}
          <VariableList
            {model}
            variables={shown === "inputs" ? actor.inputs : actor.outputs}
            onPick={(variable) => onFocus({ type: "variable", index: variable })}
          />
        {/key}
      {/if}
    {/if}
  {:else if node}
    {@const vars = node.vars ?? []}
    {@const orphan = node.kind === "no_writer" || node.kind === "no_reader" || node.kind === "unused"}
    {@render header(node.kind, node.title, orphan ? ORPHAN_LABELS[node.kind as OrphanKind].hint : "")}
    {#key node.id}
      <VariableList {model} variables={vars} onPick={(index) => onFocus({ type: "variable", index })} />
    {/key}
  {:else}
    <div class="px-4 py-6 text-[13px] text-muted-foreground">
      Select a node or an arrow to see its details. Double-click to focus it.
    </div>
  {/if}
</aside>
