<script lang="ts">
  import { Input } from "$lib/components/ui/input";
  import { formatCount, type RelationsModel } from "../graph";

  interface Props {
    model: RelationsModel;
    variables: number[];
    /** Actor the list flows into: rows name the other actors reading the same variable. */
    reader?: number | null;
    onPick: (variable: number) => void;
  }

  let { model, variables, reader = null, onPick }: Props = $props();

  const ROW_HEIGHT = 46;
  const OVERSCAN = 6;

  let filter = $state("");
  let scrollTop = $state(0);
  let viewportHeight = $state(0);

  const filtered = $derived.by(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return variables;
    return variables.filter((index) => model.snapshot.variables[index].path.toLowerCase().includes(query));
  });
  const first = $derived(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
  const visible = $derived(
    filtered.slice(first, first + Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2),
  );

  function alsoReadBy(index: number): string {
    if (reader === null) return "";
    const names = model.readers[index]
      .filter((other) => other !== reader)
      .map((other) => model.actors[other].name);
    return names.length > 0 ? `also goes to ${names.join(", ")}` : "";
  }
</script>

<div class="flex min-h-0 flex-1 flex-col">
  <div class="flex items-center gap-2 border-b border-border px-4 py-2">
    <Input
      class="h-8 text-xs"
      type="search"
      autocomplete="off"
      aria-label="Filter variables"
      placeholder={`Filter ${formatCount(variables.length)} variables…`}
      bind:value={filter}
    />
    <span class="shrink-0 text-xs text-muted-foreground">{formatCount(filtered.length)}</span>
  </div>
  <div
    class="relative min-h-0 flex-1 overflow-auto"
    bind:clientHeight={viewportHeight}
    onscroll={(event) => (scrollTop = (event.currentTarget as HTMLElement).scrollTop)}
  >
    <div style={`height:${filtered.length * ROW_HEIGHT}px`}>
      {#each visible as index, offset (index)}
        {@const variable = model.snapshot.variables[index]}
        {@const shared = alsoReadBy(index)}
        <button
          type="button"
          class="absolute right-0 left-0 flex flex-col justify-center border-b border-border/60 px-4 text-left hover:bg-muted"
          style={`top:${(first + offset) * ROW_HEIGHT}px;height:${ROW_HEIGHT}px`}
          title={`Focus ${variable.path}`}
          onclick={() => onPick(index)}
        >
          <span class="truncate font-mono text-xs text-foreground">{variable.path}</span>
          <span class="flex min-w-0 gap-1.5 text-[11px] text-muted-foreground">
            <span class="shrink-0 rounded border border-border px-1">{variable.data_type ?? "missing"}</span>
            {#if shared}
              <span class="truncate text-primary">{shared}</span>
            {/if}
          </span>
        </button>
      {/each}
    </div>
  </div>
</div>
