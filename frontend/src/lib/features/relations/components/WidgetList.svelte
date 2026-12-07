<script lang="ts">
  import { TriangleAlert } from "lucide-svelte";
  import { Input } from "$lib/components/ui/input";
  import type { RelationsModel } from "../graph";
  import type { WidgetUse } from "../types";

  interface Props {
    model: RelationsModel;
    uses: WidgetUse[];
    onPick: (variable: number) => void;
  }

  let { model, uses, onPick }: Props = $props();

  let filter = $state("");

  /** One row per widget with at least one variable, merging the bindings it has in this actor. */
  const rows = $derived.by(() => {
    const byWidget: Record<string, { type: string; known: boolean; vars: number[] }> = {};
    for (const use of uses) {
      const row = (byWidget[use.widget.id] ??= { type: use.widget.widget_type, known: true, vars: [] });
      row.known &&= use.known;
      for (const variable of use.vars) if (!row.vars.includes(variable)) row.vars.push(variable);
    }
    return Object.entries(byWidget).filter(([, row]) => row.vars.length > 0);
  });
  const filtered = $derived.by(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      ([, row]) =>
        row.type.toLowerCase().includes(query) ||
        row.vars.some((index) => model.snapshot.variables[index].path.toLowerCase().includes(query)),
    );
  });
</script>

<div class="flex min-h-0 flex-1 flex-col">
  <div class="border-b border-border px-4 py-2">
    <Input
      class="h-8 text-xs"
      type="search"
      autocomplete="off"
      aria-label="Filter widgets or variables"
      placeholder="Filter widgets or variables…"
      bind:value={filter}
    />
  </div>
  <div class="min-h-0 flex-1 overflow-auto">
    {#each filtered as [id, row] (id)}
      <div class="flex items-start justify-between gap-3 border-b border-border/60 px-4 py-1.5">
        <div class="flex min-w-0 flex-col">
          {#each row.vars as index (index)}
            {@const path = model.snapshot.variables[index].path}
            <button
              type="button"
              class="truncate rounded text-left font-mono text-xs leading-5 text-foreground hover:underline"
              title={`Focus ${path}`}
              onclick={() => onPick(index)}>{path}</button
            >
          {/each}
        </div>
        <span class="flex shrink-0 items-center gap-1 text-[11px] leading-5 text-muted-foreground">
          {#if !row.known}
            <span title="No registered widget declares this binding; it counts as a read">
              <TriangleAlert class="size-3 text-amber-600 dark:text-amber-400" />
            </span>
          {/if}
          {row.type}
        </span>
      </div>
    {/each}
  </div>
</div>
