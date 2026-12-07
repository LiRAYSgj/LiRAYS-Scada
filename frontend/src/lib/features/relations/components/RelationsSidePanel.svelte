<script lang="ts">
  import { goto } from "$app/navigation";
  import { Crosshair, ExternalLink } from "lucide-svelte";
  import { Button } from "$lib/components/Button";
  import VariableList from "./VariableList.svelte";
  import {
    actorFlows,
    formatCount,
    KIND_COLORS,
    KIND_LABELS,
    ORPHAN_LABELS,
    plural,
    widgetCount,
    type RelationsModel,
  } from "../graph";
  import type { FocusTarget, Graph, GraphNodeKind, OrphanKind, Selection } from "../types";

  interface Props {
    model: RelationsModel;
    graph: Graph;
    selection: Selection | null;
    focusView: boolean;
    onFocus: (target: FocusTarget) => void;
  }

  let { model, graph, selection, focusView, onFocus }: Props = $props();

  const STATE_TEXT: Record<string, string> = {
    running: "text-emerald-600 dark:text-emerald-400",
    error: "text-destructive",
    stopped: "text-amber-600 dark:text-amber-400",
    disabled: "text-muted-foreground",
  };

  let tab = $state<"widgets" | "inputs" | "outputs">("widgets");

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

  const countLabel = (count: number) => plural(count, "variable");
</script>

{#snippet header(kind: GraphNodeKind | "flow", title: string, meta: string)}
  <div class="border-b border-border px-4 pt-3.5 pb-2.5">
    <div class="flex items-center gap-1.5 text-[10.5px] tracking-wider text-muted-foreground uppercase">
      <span
        class="inline-block size-2 rounded-full"
        style={`background:${kind === "flow" ? "var(--primary)" : KIND_COLORS[kind]}`}
      ></span>
      {kind === "flow" ? "Flow" : KIND_LABELS[kind]}
    </div>
    <h3 class="mt-0.5 text-[15px] font-semibold break-all text-foreground">{title}</h3>
    <div class="text-xs text-muted-foreground">{meta}</div>
  </div>
{/snippet}

{#snippet relationList(title: string, entries: [string, number | null][], empty: string)}
  <div class="border-b border-border px-4 py-2.5">
    <h4 class="mb-1.5 text-[11px] tracking-wider text-muted-foreground uppercase">{title}</h4>
    {#each entries as [key, count] (key)}
      {@const target = endpoint(key)}
      <button
        type="button"
        class="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-[12.5px] text-foreground hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
        disabled={target.actor === undefined}
        title={target.actor === undefined ? undefined : `Focus ${target.name}`}
        onclick={() => target.actor !== undefined && onFocus({ type: "actor", index: target.actor })}
      >
        <span class="flex min-w-0 items-center gap-2">
          <span class="inline-block size-2 shrink-0 rounded-full" style={`background:${target.color}`}></span>
          <span class="truncate">{target.name}</span>
        </span>
        {#if count !== null}
          <span class="shrink-0 text-muted-foreground">{formatCount(count)} var.</span>
        {/if}
      </button>
    {:else}
      <div class="text-xs text-muted-foreground">{empty}</div>
    {/each}
  </div>
{/snippet}

<aside class="flex min-h-0 w-[380px] shrink-0 flex-col border-l border-border bg-card">
  {#if edge}
    {@const source = graph.nodes.find((n) => n.id === edge.source)}
    {@const target = graph.nodes.find((n) => n.id === edge.target)}
    {@render header(
      "flow",
      `${titleOf(edge.source)} → ${titleOf(edge.target)}`,
      `${countLabel(edge.vars.length)} ${source?.actor !== undefined ? "written" : "passed on"} by ${titleOf(edge.source)} and ${target?.actor !== undefined ? "read" : "collected"} by ${titleOf(edge.target)}`,
    )}
    {#key edge.id}
      <VariableList
        {model}
        variables={edge.vars}
        reader={target?.actor ?? null}
        onPick={(index) => onFocus({ type: "variable", index })}
      />
    {/key}
  {:else if node?.variable !== undefined}
    {@const index = node.variable}
    {@const variable = model.snapshot.variables[index]}
    {@render header("variable", variable.path, variable.data_type ?? "Not created yet")}
    {@render relationList(
      "Written by",
      model.writers[index].map((i) => [`a:${i}`, null]),
      `Nobody known (${ORPHAN_LABELS.no_writer.hint})`,
    )}
    {@render relationList(
      "Read by",
      model.readers[index].map((i) => [`a:${i}`, null]),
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
    {@const tabs = [
      ["widgets", "Widgets", actor.widgets?.length ?? 0],
      ["inputs", "Inputs", actor.inputs.length],
      ["outputs", "Outputs", actor.outputs.length],
    ] as const}
    {@const shown = tabs.find(([key, , count]) => key === tab && count > 0)?.[0] ??
      tabs.find(([, , count]) => count > 0)?.[0]}
    <div class="border-b border-border px-4 pt-3.5 pb-2.5">
      <div class="flex items-center gap-1.5 text-[10.5px] tracking-wider text-muted-foreground uppercase">
        <span class="inline-block size-2 rounded-full" style={`background:${KIND_COLORS[actor.kind]}`}></span>
        {KIND_LABELS[actor.kind]}
      </div>
      <h3 class="mt-0.5 text-[15px] font-semibold break-all text-foreground">{actor.name}</h3>
      <div class="text-xs text-muted-foreground">
        {#if instance}
          {instance.plugin_type} ·
          <span class={STATE_TEXT[instance.status.state]}>{instance.status.state}</span> ·
        {:else}
          {plural(widgetCount(actor), "widget")} ·
        {/if}
        {plural(actor.inputs.length, "input")} · {plural(actor.outputs.length, "output")}
      </div>
      {#if instance?.status.last_error}
        <div class="mt-1 font-mono text-xs break-all text-destructive">{instance.status.last_error}</div>
      {/if}
    </div>
    <div class="max-h-[38%] shrink-0 overflow-auto">
      {#if flows.receives.length > 0}
        {@render relationList("Receives from", flows.receives, "")}
      {/if}
      {#if flows.sends.length > 0}
        {@render relationList("Sends to", flows.sends, "")}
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
              onclick={() => (tab = key)}>{label} ({formatCount(count)})</button
            >
          {/if}
        {/each}
      </div>
      {#if shown === "widgets"}
        <div class="min-h-0 flex-1 overflow-auto border-t border-border">
          {#each actor.widgets ?? [] as use (`${use.widget.id}:${use.key}`)}
            {@const first = model.snapshot.variables[use.vars[0]]?.path ?? ""}
            <button
              type="button"
              class="flex w-full flex-col border-b border-border/60 px-4 py-1.5 text-left hover:bg-muted"
              title={`Focus ${first}`}
              onclick={() => use.vars.length > 0 && onFocus({ type: "variable", index: use.vars[0] })}
            >
              <span class="flex min-w-0 items-center gap-1.5 text-[12.5px] text-foreground">
                <span class="truncate">{use.widget.label || use.widget.widget_type}</span>
                <span class="shrink-0 font-mono text-[11px] text-muted-foreground"
                  >{use.widget.widget_type}.{use.key}</span
                >
                {#if !use.known}
                  <span
                    class="shrink-0 rounded border border-amber-500/50 px-1 text-[10.5px] text-amber-600 dark:text-amber-400"
                    title="No registered widget declares this binding; it counts as a read">unknown</span
                  >
                {/if}
              </span>
              <span class="truncate font-mono text-[11px] text-muted-foreground"
                >{first}{use.vars.length > 1 ? ` +${formatCount(use.vars.length - 1)}` : ""}</span
              >
            </button>
          {/each}
        </div>
      {:else}
        {#key `${index}:${shown}`}
          <VariableList
            {model}
            variables={shown === "inputs" ? actor.inputs : actor.outputs}
            reader={shown === "inputs" ? index : null}
            onPick={(variable) => onFocus({ type: "variable", index: variable })}
          />
        {/key}
      {/if}
    {/if}
  {:else if node}
    {@const vars = node.vars ?? []}
    {@const orphan = node.kind === "no_writer" || node.kind === "no_reader" || node.kind === "unused"}
    {@render header(
      node.kind,
      node.title,
      `${countLabel(vars.length)}${orphan ? ` · ${ORPHAN_LABELS[node.kind as OrphanKind].hint}` : ""}`,
    )}
    {#key node.id}
      <VariableList {model} variables={vars} onPick={(index) => onFocus({ type: "variable", index })} />
    {/key}
  {:else}
    <div class="px-4 py-6 text-[13px] text-muted-foreground">
      {#if focusView}
        Click a node or an arrow to see its details. Double-click a variable, integration or view node to focus it.
      {:else}
        <p class="font-semibold text-foreground">Overview</p>
        <ul class="my-2 list-disc space-y-1 pl-5">
          <li>Each node is an integration, or the controls or displays of one view.</li>
          <li>Each arrow groups the variables passed from one to the other; it grows thicker with their number.</li>
          <li>Click an arrow to list its variables, or a node to see its inputs, outputs and widgets.</li>
          <li>Hover over a node to highlight its flow.</li>
        </ul>
        <p class="mb-2">
          Only integrations and views configured here are shown. SDK clients (Python, Rust…) and scripts can
          also read and write variables, and this map cannot see them; that is why the orphan groups say
          “no <i>known</i> writer/reader”.
        </p>
        <p>
          The map is built from the static configuration (variables, integrations and views) when you open this
          section. It shows no values and does not update by itself; use <b class="text-foreground">Refresh</b>
          to rebuild it.
        </p>
      {/if}
    </div>
  {/if}
</aside>
