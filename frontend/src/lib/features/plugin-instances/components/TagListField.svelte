<script lang="ts">
  import { X } from "lucide-svelte";
  import { Button } from "$lib/components/Button";
  import { Input } from "$lib/components/ui/input";
  import { TagsInput } from "$lib/components/ui/tags-input";
  import { appendUniquePaths } from "../tree-path-drag";

  interface Props {
    value: string[];
    onValueChange: (next: string[]) => void;
    placeholder: string;
    invalid?: boolean;
    disabled?: boolean;
  }

  let { value, onValueChange, placeholder, invalid = false, disabled = false }: Props = $props();

  /** Above this many entries, chips are replaced by a summary and a virtualized editor. */
  const COLLAPSE_AFTER = 50;
  const ROW_HEIGHT = 28;
  const VIEWPORT_HEIGHT = 240;
  const OVERSCAN = 6;

  let open = $state(false);
  let search = $state("");
  let newPath = $state("");
  let scrollTop = $state(0);

  const large = $derived(value.length > COLLAPSE_AFTER);
  const filtered = $derived.by(() => {
    const query = search.trim().toLowerCase();
    return query ? value.filter((path) => path.toLowerCase().includes(query)) : value;
  });
  const startIndex = $derived(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
  const endIndex = $derived(
    Math.min(filtered.length, startIndex + Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2),
  );
  const windowRows = $derived(filtered.slice(startIndex, endIndex));

  function remove(path: string): void {
    onValueChange(value.filter((entry) => entry !== path));
  }

  function addTyped(): void {
    const path = newPath.trim();
    if (path) {
      onValueChange(appendUniquePaths(value, [path]));
      newPath = "";
    }
  }
</script>

{#if !large}
  <TagsInput
    class="text-xs"
    {value}
    {onValueChange}
    {placeholder}
    aria-invalid={invalid}
    {disabled}
  />
{:else if !open}
  <div
    class="flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs"
    aria-invalid={invalid}
  >
    <span class="text-foreground">{value.length.toLocaleString("en-US")} variables</span>
    <Button variant="outline-muted" size="sm" label="Edit" onclick={() => (open = true)} />
  </div>
{:else}
  <div class="space-y-2 rounded-md border border-border p-2">
    <div class="flex items-center justify-between text-xs">
      <span class="text-muted-foreground">
        {#if search.trim()}
          {filtered.length.toLocaleString("en-US")} of
        {/if}
        {value.length.toLocaleString("en-US")} variables
      </span>
      <Button
        variant="outline-muted"
        size="sm"
        label="Done"
        onclick={() => {
          open = false;
          search = "";
        }}
      />
    </div>
    <Input
      class="h-8 text-xs"
      type="search"
      placeholder="Filter"
      value={search}
      oninput={(event) => {
        search = (event.currentTarget as HTMLInputElement).value;
        scrollTop = 0;
      }}
    />
    <div
      class="overflow-y-auto rounded border border-border"
      style={`height: ${VIEWPORT_HEIGHT}px`}
      onscroll={(event) => (scrollTop = (event.currentTarget as HTMLElement).scrollTop)}
    >
      <div style={`height: ${filtered.length * ROW_HEIGHT}px; position: relative`}>
        {#each windowRows as path, offset (path)}
          <div
            class="absolute inset-x-0 flex items-center justify-between gap-2 px-2 text-xs"
            style={`top: ${(startIndex + offset) * ROW_HEIGHT}px; height: ${ROW_HEIGHT}px`}
          >
            <span class="truncate font-mono" title={path}>{path}</span>
            <Button
              variant="icon"
              icon={X}
              title="Remove"
              ariaLabel={`Remove ${path}`}
              {disabled}
              onclick={() => remove(path)}
            />
          </div>
        {/each}
      </div>
    </div>
    <Input
      class="h-8 text-xs"
      placeholder={placeholder}
      value={newPath}
      {disabled}
      oninput={(event) => (newPath = (event.currentTarget as HTMLInputElement).value)}
      onkeydown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          addTyped();
        }
      }}
    />
  </div>
{/if}
