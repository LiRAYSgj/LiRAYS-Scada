<script lang="ts">
  import { Search } from "lucide-svelte";
  import { Input } from "$lib/components/ui/input";
  import { formatCount, KIND_COLORS, type RelationsModel } from "../graph";
  import type { FocusTarget } from "../types";

  interface Props {
    model: RelationsModel | null;
    onPick: (target: FocusTarget) => void;
  }

  let { model, onPick }: Props = $props();

  const MAX_VARIABLES = 40;

  let query = $state("");
  let open = $state(false);
  let active = $state(-1);

  const results = $derived.by(() => {
    const text = query.trim().toLowerCase();
    if (!model || !text) return { actors: [] as number[], variables: [] as number[], total: 0 };
    const actors = model.actors
      .map((actor, index) => ({ actor, index }))
      .filter(({ actor }) => actor.name.toLowerCase().includes(text))
      .map(({ index }) => index);
    const variables: number[] = [];
    let total = 0;
    model.snapshot.variables.forEach((variable, index) => {
      if (!variable.path.toLowerCase().includes(text)) return;
      total += 1;
      if (variables.length < MAX_VARIABLES) variables.push(index);
    });
    return { actors, variables, total };
  });

  const hits = $derived<FocusTarget[]>([
    ...results.actors.map((index) => ({ type: "actor" as const, index })),
    ...results.variables.map((index) => ({ type: "variable" as const, index })),
  ]);

  function pick(target: FocusTarget | undefined): void {
    if (!target) return;
    open = false;
    query = "";
    active = -1;
    onPick(target);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (hits.length === 0) return;
      event.preventDefault();
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
    } else if (event.key === "Enter") {
      pick(hits[Math.max(active, 0)]);
    } else if (event.key === "Escape") {
      open = false;
    }
  }
</script>

<div class="relative">
  <Input
    id="relations-search"
    class="h-9 w-[280px] pr-9"
    type="search"
    autocomplete="off"
    aria-label="Search variables, integrations or views"
    placeholder="Search variable, integration or view…"
    disabled={!model}
    bind:value={query}
    oninput={() => {
      open = query.trim().length > 0;
      active = -1;
    }}
    onkeydown={onKeyDown}
    onblur={() => (open = false)}
  />
  <Search class="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground" />
  {#if open && model}
    <div
      class="absolute top-10 right-0 left-0 z-30 max-h-[340px] overflow-auto rounded-md border border-border bg-popover py-1 shadow-lg"
      role="listbox"
    >
      {#if hits.length === 0}
        <div class="px-3 py-2 text-xs text-muted-foreground">No results</div>
      {/if}
      {#if results.actors.length > 0}
        <div class="px-3 pt-2 pb-1 text-[10.5px] tracking-wider text-muted-foreground uppercase">
          Integrations and views
        </div>
      {/if}
      {#each hits as hit, position (`${hit.type}:${hit.index}`)}
        {#if hit.type === "variable" && position === results.actors.length}
          <div class="px-3 pt-2 pb-1 text-[10.5px] tracking-wider text-muted-foreground uppercase">
            Variables ({formatCount(results.total)})
          </div>
        {/if}
        <button
          type="button"
          role="option"
          aria-selected={position === active}
          class="flex w-full items-center gap-2 px-3 py-1 text-left text-[12.5px] text-foreground hover:bg-muted {position ===
          active
            ? 'bg-muted'
            : ''}"
          onmousedown={(event) => {
            event.preventDefault();
            pick(hit);
          }}
        >
          {#if hit.type === "actor"}
            {@const actor = model.actors[hit.index]}
            <span class="inline-block size-2 shrink-0 rounded-full" style={`background:${KIND_COLORS[actor.kind]}`}
            ></span>
            <span class="truncate">{actor.name}</span>
          {:else}
            <span class="truncate font-mono">{model.snapshot.variables[hit.index].path}</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>
