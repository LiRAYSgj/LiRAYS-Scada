<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { Minus, Plus, RefreshCw, SlidersHorizontal, TriangleAlert } from "lucide-svelte";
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
  let loadSerial = 0;

  let focusView = $state(false);
  let showOrphans = $state(true);
  let showViews = $state(true);
  let grouped = $state(false);
  let groupDepth = $state(2);
  let hops = $state(2);
  let optionsOpen = $state(false);
  let inspectorVisible = $state(true);
  let optionsBox = $state<HTMLElement | null>(null);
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

  // The graph is a snapshot of static configuration: built on entry and on Refresh, never live.
  async function load(): Promise<void> {
    const serial = ++loadSerial;
    loading = true;
    loadError = "";
    try {
      const snapshot = await fetchRelations();
      if (serial !== loadSerial) return;
      rebuild(snapshot);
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

<svelte:window
  onpointerdown={(event) => {
    if (optionsOpen && !optionsBox?.contains(event.target as Node)) optionsOpen = false;
  }}
  onkeydown={(event) => {
    if (event.key === "Escape") optionsOpen = false;
  }}
/>

{#snippet overlay()}
  {@const current = model}
  {@const box = "rounded-md border border-border bg-card text-xs text-foreground shadow-sm"}
  <div class="flex flex-wrap items-start gap-2">
    <div class="relative" bind:this={optionsBox}>
      <button
        type="button"
        class="{box} flex size-8 items-center justify-center hover:bg-muted"
        class:bg-muted={optionsOpen}
        title="Display options"
        aria-label="Display options"
        aria-expanded={optionsOpen}
        onclick={() => (optionsOpen = !optionsOpen)}
      >
        <SlidersHorizontal class="size-4" />
      </button>
      {#if optionsOpen}
        <div class="{box} absolute top-9 left-0 flex w-56 flex-col gap-2 p-3">
          <label class="flex cursor-pointer items-center gap-2">
            <Checkbox
              bind:checked={showViews}
              onCheckedChange={(checked) => {
                if (model) rebuild(model.snapshot, checked);
              }}
            />
            Show views
          </label>
          {#if !focusView}
            <label class="flex cursor-pointer items-center gap-2">
              <Checkbox bind:checked={showOrphans} onCheckedChange={() => (selection = null)} />
              Show orphans
            </label>
            <label class="flex cursor-pointer items-center gap-2">
              <Checkbox bind:checked={grouped} onCheckedChange={() => (selection = null)} />
              Group by folder
            </label>
            {#if grouped}
              <div class="flex items-center gap-1 pl-6" role="group" aria-label="Folder level">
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
          {/if}
        </div>
      {/if}
    </div>

    {#if current && focusView && focus}
      <div
        class="{box} flex h-8 items-center"
        title={`How many steps upstream and downstream of the focused item to show. Each node shows at most ${FOCUS_CAP} variables per side; the rest are grouped.`}
      >
        <span class="px-2 text-muted-foreground">Depth</span>
        <button
          type="button"
          class="flex h-full w-7 items-center justify-center border-l border-border hover:bg-muted disabled:opacity-40"
          aria-label="Less depth"
          disabled={hops <= 1}
          onclick={() => {
            hops -= 1;
            selection = null;
          }}><Minus class="size-3.5" /></button
        >
        <span class="w-6 text-center font-semibold">{hops}</span>
        <button
          type="button"
          class="flex h-full w-7 items-center justify-center border-l border-border hover:bg-muted disabled:opacity-40"
          aria-label="More depth"
          disabled={hops >= 4}
          onclick={() => {
            hops += 1;
            selection = null;
          }}><Plus class="size-3.5" /></button
        >
      </div>
      <nav class="{box} flex min-h-8 max-w-full flex-wrap items-center gap-1.5 px-2 py-1" aria-label="Focus history">
        {#each trail as target, position (position)}
          {#if position > 0}<span class="text-muted-foreground" aria-hidden="true">›</span>{/if}
          <button
            type="button"
            class="max-w-[220px] truncate rounded-full border bg-muted/40 px-2.5 py-px {position === trail.length - 1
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
    {:else if current && focusView}
      <div class="{box} flex max-w-full flex-wrap items-center gap-2 px-3 py-1.5">
        <span class="text-muted-foreground"
          >Search for a variable, integration or view, or double-click a node in the overview.</span
        >
        {#each current.actors.slice(0, 4) as actor, index (actor.key)}
          <Button variant="outline" size="sm" label={actor.name} onclick={() => focusOn({ type: "actor", index })} />
        {/each}
      </div>
    {/if}

    {#if current}
      {@const warnings = [
        ...current.snapshot.views
          .filter((view) => view.error)
          .map((view) => `View "${view.name}" could not be read: ${view.error}`),
        ...(current.unknownBindings > 0
          ? [
              `${plural(current.unknownBindings, "widget binding")} of an unregistered widget type or key; they count as reads.`,
            ]
          : []),
      ]}
      {#if warnings.length > 0}
        <span
          class="{box} flex size-8 items-center justify-center text-amber-600 dark:text-amber-400"
          role="img"
          aria-label={warnings.join(" ")}
          title={warnings.join("\n")}
        >
          <TriangleAlert class="size-4" />
        </span>
      {/if}
    {/if}
    {#if layoutError}
      <span class="{box} px-2 py-1.5 text-destructive">Layout failed: {layoutError}</span>
    {/if}
  </div>
{/snippet}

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
        <Button
          variant="outline"
          icon={RefreshCw}
          label="Refresh"
          loading={loading && model !== null}
          loadingLabel="Refreshing…"
          title="Rebuild the map from the current configuration"
          onclick={() => void load()}
        />
        <RelationsSearch {model} onPick={focusOn} />
      </div>
    </div>
  </Card.Header>

  <div class="relative flex min-h-0 flex-1">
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
        {overlay}
      />
      {#if graph && inspectorVisible}
        {#key selection?.type === "node" ? selection.id : ""}
          <RelationsSidePanel
            {model}
            {graph}
            {selection}
            onFocus={focusOn}
            onHide={() => (inspectorVisible = false)}
          />
        {/key}
      {:else if graph}
        <div class="pointer-events-none absolute top-3 right-3 z-30">
          <div class="pointer-events-auto">
            <Button
              variant="outline-muted"
              label="Show inspector"
              title="Show inspector"
              onclick={() => (inspectorVisible = true)}
            />
          </div>
        </div>
      {/if}
    {/if}
  </div>
  {#if loadError && model}
    <div class="border-t border-border px-6 py-1.5 text-xs text-destructive">Refresh failed: {loadError}</div>
  {/if}
</Card.Root>
