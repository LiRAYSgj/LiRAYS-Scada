<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { RefreshCw } from "lucide-svelte";
  import { Button } from "$lib/components/Button";
  import * as Card from "$lib/components/ui/card";
  import { Checkbox } from "$lib/components/ui/checkbox";
  import RelationsCanvas from "./RelationsCanvas.svelte";
  import RelationsSearch from "./RelationsSearch.svelte";
  import RelationsSidePanel from "./RelationsSidePanel.svelte";
  import { fetchRelations } from "../api/relations-api";
  import {
    actorNodeId,
    buildFocus,
    buildModel,
    buildOverview,
    FOCUS_CAP,
    formatCount,
    plural,
    variableNodeId,
    type RelationsModel,
  } from "../graph";
  import { RelationsLayout } from "../layout";
  import type { AccessOf, FocusTarget, GraphNode, PositionedGraph, RelationsSnapshot, Selection } from "../types";
  import type { PluginInstanceState } from "$lib/features/plugin-instances/types";
  import { getRegisteredAssetDefinitions } from "$lib/features/graph/assets/registry";

  const MAX_TRAIL = 8;

  /** Binding access comes from the registered widget manifests, so new widgets need no changes here. */
  const accessOf: AccessOf = (widgetType, bindingKey) =>
    getRegisteredAssetDefinitions()
      .find((definition) => definition.name === widgetType)
      ?.bindings.find((binding) => binding.key === bindingKey)?.access ?? null;

  let model = $state.raw<RelationsModel | null>(null);
  let loading = $state(false);
  let loadError = $state("");
  let generatedAt = $state<Date | null>(null);
  let loadSerial = 0;

  let focusView = $state(false);
  let showOrphans = $state(true);
  let showViews = $state(true);
  let grouped = $state(false);
  let groupDepth = $state(2);
  let hops = $state(2);
  let trail = $state<FocusTarget[]>([]);
  let selection = $state<Selection | null>(null);

  let positioned = $state.raw<PositionedGraph | null>(null);
  let layoutBusy = $state(false);
  let layoutError = $state("");
  let layoutSerial = 0;
  let engine = $state.raw<RelationsLayout | null>(null);

  const focus = $derived(trail.at(-1) ?? null);
  const graph = $derived.by(() => {
    if (!model) return null;
    if (!focusView) return buildOverview(model, { showOrphans, groupDepth: grouped ? groupDepth : 0 });
    return focus ? buildFocus(model, focus, hops) : null;
  });
  const states = $derived.by(() => {
    const current = model;
    if (!current) return new Map<string, PluginInstanceState>();
    return new Map<string, PluginInstanceState>(
      current.actors.flatMap((actor, index) =>
        actor.instance === undefined
          ? []
          : [[actorNodeId(index), current.snapshot.instances[actor.instance].status.state]],
      ),
    );
  });
  const generatedLabel = $derived(
    generatedAt
      ? `Generated at ${generatedAt.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" })}`
      : "",
  );

  // The graph is a snapshot of static configuration: built on entry and on Refresh, never live.
  async function load(): Promise<void> {
    const serial = ++loadSerial;
    loading = true;
    loadError = "";
    try {
      const snapshot = await fetchRelations();
      if (serial !== loadSerial) return;
      rebuild(snapshot);
      generatedAt = new Date();
    } catch (error) {
      if (serial === loadSerial) loadError = error instanceof Error ? error.message : String(error);
    } finally {
      if (serial === loadSerial) loading = false;
    }
  }

  function rebuild(snapshot: RelationsSnapshot, views = showViews): void {
    const previous = model;
    const next = buildModel(snapshot, accessOf, { views });
    trail = previous ? remapTrail(trail, previous, next) : [];
    if (focusView && trail.length === 0) focusView = false;
    selection = null;
    model = next;
  }

  /** Indices change between models, so focus targets follow actor keys and paths. */
  function remapTrail(targets: FocusTarget[], from: RelationsModel, to: RelationsModel): FocusTarget[] {
    const actorIndex = new Map(to.actors.map((actor, index) => [actor.key, index]));
    const variableIndex = new Map(to.snapshot.variables.map((variable, index) => [variable.path, index]));
    return targets.flatMap((target): FocusTarget[] => {
      const index =
        target.type === "actor"
          ? actorIndex.get(from.actors[target.index]?.key ?? "")
          : variableIndex.get(from.snapshot.variables[target.index]?.path);
      return index === undefined ? [] : [{ type: target.type, index }];
    });
  }

  $effect(() => {
    const current = graph;
    const serial = ++layoutSerial;
    const layout = engine;
    if (!current || !layout) {
      positioned = null;
      return;
    }
    layoutBusy = true;
    layoutError = "";
    layout
      .layout(current)
      .then((result) => {
        if (serial === layoutSerial) positioned = result;
      })
      .catch((error) => {
        if (serial === layoutSerial) layoutError = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        if (serial === layoutSerial) layoutBusy = false;
      });
  });

  const sameTarget = (a: FocusTarget | null, b: FocusTarget) => a?.type === b.type && a.index === b.index;

  function focusOn(target: FocusTarget): void {
    if (!sameTarget(focus, target)) trail = [...trail, target].slice(-MAX_TRAIL);
    focusView = true;
    selection = {
      type: "node",
      id: target.type === "variable" ? variableNodeId(target.index) : actorNodeId(target.index),
    };
  }

  function openNode(node: GraphNode): void {
    if (node.variable !== undefined) focusOn({ type: "variable", index: node.variable });
    else if (node.actor !== undefined) focusOn({ type: "actor", index: node.actor });
  }

  function setFocusView(value: boolean): void {
    focusView = value;
    selection = null;
  }

  function targetLabel(target: FocusTarget): string {
    if (!model) return "";
    return target.type === "actor"
      ? model.actors[target.index].name
      : model.snapshot.variables[target.index].path;
  }

  onMount(() => {
    engine = new RelationsLayout();
    void load();
  });

  onDestroy(() => {
    loadSerial += 1;
    layoutSerial += 1;
    engine?.dispose();
    engine = null;
  });
</script>

<Card.Root class="flex h-full flex-col gap-0 rounded-md border-border py-0">
  <Card.Header class="border-b border-border py-4">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="space-y-1">
        <Card.Title class="text-xl font-semibold">Relations</Card.Title>
        <Card.Description>Read-only. How data flows between integrations, views and variables.</Card.Description>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center gap-1" role="group" aria-label="View">
          <Button
            variant="outline-muted"
            label="Overview"
            selected={!focusView}
            onclick={() => setFocusView(false)}
          />
          <Button variant="outline-muted" label="Focus" selected={focusView} onclick={() => setFocusView(true)} />
        </div>
        <RelationsSearch {model} onPick={focusOn} />
        {#if generatedLabel}
          <span class="text-xs whitespace-nowrap text-muted-foreground">{generatedLabel}</span>
        {/if}
        <Button
          variant="outline"
          icon={RefreshCw}
          label="Refresh"
          loading={loading && model !== null}
          loadingLabel="Refreshing…"
          title="Rebuild the map from the current configuration"
          onclick={() => void load()}
        />
      </div>
    </div>
  </Card.Header>

  <div
    class="flex min-h-11 flex-wrap items-center gap-3.5 border-b border-border px-6 py-2 text-xs text-muted-foreground"
  >
    {#if model && !focusView}
      {@const counts = [
        [model.snapshot.variables.length, "variables"],
        [model.snapshot.instances.length, "integrations"],
        [model.snapshot.views.length, "views"],
        [model.orphans.no_reader.length, "no known reader"],
        [model.orphans.no_writer.length, "no known writer"],
        [model.orphans.unused.length, "not referenced"],
      ] as const}
      {@const unreadable = model.snapshot.views.filter((view) => view.error)}
      {#each counts as [count, label] (label)}
        <span><b class="font-semibold text-foreground">{formatCount(count)}</b> {label}</span>
      {/each}
      {#if unreadable.length > 0}
        <span
          class="text-amber-600 dark:text-amber-400"
          title={unreadable.map((view) => `${view.name}: ${view.error}`).join("\n")}
          >{plural(unreadable.length, "view")} could not be read</span
        >
      {/if}
      {#if model.unknownBindings > 0}
        <span
          class="text-amber-600 dark:text-amber-400"
          title="Their widget type or binding is not registered; they count as reads"
          >{plural(model.unknownBindings, "unknown widget binding")}</span
        >
      {/if}
      <span class="flex-1"></span>
      <label class="flex cursor-pointer items-center gap-1.5">
        <Checkbox
          bind:checked={showViews}
          onCheckedChange={(checked) => {
            if (model) rebuild(model.snapshot, checked);
          }}
        />
        Show views
      </label>
      <label class="flex cursor-pointer items-center gap-1.5">
        <Checkbox bind:checked={showOrphans} onCheckedChange={() => (selection = null)} />
        Show orphans
      </label>
      <label class="flex cursor-pointer items-center gap-1.5">
        <Checkbox bind:checked={grouped} onCheckedChange={() => (selection = null)} />
        Group by folder
      </label>
      {#if grouped}
        <div class="flex items-center gap-1" role="group" aria-label="Folder level">
          {#each [1, 2, 3] as level (level)}
            <Button
              variant="outline-muted"
              size="sm"
              label={`Level ${level}`}
              selected={groupDepth === level}
              onclick={() => {
                groupDepth = level;
                selection = null;
              }}
            />
          {/each}
        </div>
      {/if}
    {:else if model && focus}
      <nav class="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Focus history">
        {#each trail as target, position (position)}
          {#if position > 0}<span aria-hidden="true">›</span>{/if}
          <button
            type="button"
            class="max-w-[260px] truncate rounded-full border bg-muted/40 px-2.5 py-px text-xs {position ===
            trail.length - 1
              ? 'border-primary text-primary'
              : 'border-border text-foreground'}"
            title={targetLabel(target)}
            onclick={() => {
              trail = trail.slice(0, position + 1);
              selection = {
                type: "node",
                id: target.type === "variable" ? variableNodeId(target.index) : actorNodeId(target.index),
              };
            }}>{targetLabel(target)}</button
          >
        {/each}
      </nav>
      <span class="flex-1"></span>
      <span>Hops</span>
      <div class="flex items-center gap-1" role="group" aria-label="Hops">
        {#each [1, 2, 3, 4] as count (count)}
          <Button
            variant="outline-muted"
            size="sm"
            label={String(count)}
            selected={hops === count}
            onclick={() => {
              hops = count;
              selection = null;
            }}
          />
        {/each}
      </div>
      <span>Max. {FOCUS_CAP} variables per side</span>
    {:else if model}
      <span>Search for a variable, integration or view, or double-click a node in the overview.</span>
      {#each model.actors.slice(0, 4) as actor, index (actor.key)}
        <Button
          variant="outline"
          size="sm"
          label={actor.name}
          onclick={() => focusOn({ type: "actor", index })}
        />
      {/each}
    {/if}
    {#if layoutError}
      <span class="text-destructive">Layout failed: {layoutError}</span>
    {/if}
  </div>

  <div class="flex min-h-0 flex-1">
    {#if loadError && !model}
      <div class="flex flex-1 flex-col items-center justify-center gap-3 text-sm">
        <p class="text-destructive">Failed to load relations: {loadError}</p>
        <Button variant="outline-accent" label="Retry" onclick={() => void load()} />
      </div>
    {:else if !model}
      <div class="flex flex-1 items-center justify-center text-sm text-muted-foreground">Building the map…</div>
    {:else if model.actors.length === 0 && model.snapshot.variables.length === 0}
      <div class="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        No integrations, views or variables yet.
      </div>
    {:else}
      <RelationsCanvas
        graph={graph ? positioned : null}
        {states}
        {selection}
        scaleSingleEdges={!focusView}
        busy={layoutBusy || loading}
        onSelect={(next) => (selection = next)}
        onOpen={openNode}
      />
      {#if graph}
        {#key selection?.type === "node" ? selection.id : ""}
          <RelationsSidePanel {model} {graph} {selection} {focusView} onFocus={focusOn} />
        {/key}
      {/if}
    {/if}
  </div>
  {#if loadError && model}
    <div class="border-t border-border px-6 py-1.5 text-xs text-destructive">Refresh failed: {loadError}</div>
  {/if}
</Card.Root>
