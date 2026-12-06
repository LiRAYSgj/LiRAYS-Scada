<script lang="ts">
  import { Button } from "$lib/components/Button";
  import { Input } from "$lib/components/ui/input";
  import { DataTable } from "$lib/components/DataTable";
  import { Loader2, Pencil, Plus, Trash2 } from "lucide-svelte";
  import type { ScadaView } from "../types";
  import { VIEWS_SORT_BY_COLUMN, VIEWS_TABLE_COLUMNS } from "../table/views-table-columns";
  import type { ViewsTableState } from "../table/views-table-state";

  interface Props {
    views: ScadaView[];
    total: number;
    errorMessage?: string;
    tableState: ViewsTableState;
    loading?: boolean;
    createLoading?: boolean;
    busyId?: string | null;
    searchValue?: string;
    onCreate: () => void;
    onEdit: (view: ScadaView) => void;
    onRemove: (view: ScadaView) => void;
    onInlineUpdate: (
      view: ScadaView,
      changes: { name?: string; description?: string },
    ) => Promise<boolean>;
    onSearchChange: (value: string) => void;
    onTableStateChange: (next: ViewsTableState) => void;
  }

  let {
    views,
    total,
    errorMessage = "",
    tableState,
    loading = false,
    createLoading = false,
    busyId = null,
    searchValue = "",
    onCreate,
    onEdit,
    onRemove,
    onInlineUpdate,
    onSearchChange,
    onTableStateChange,
  }: Props = $props();

  let editingViewId = $state<string | null>(null);
  let editingField = $state<"name" | "description" | null>(null);
  let editingValue = $state("");
  let editingOriginalValue = $state("");
  let editingInputEl = $state<HTMLInputElement | null>(null);
  let inlineSubmitting = $state(false);
  let inlineSubmittingViewId = $state<string | null>(null);
  let inlineSubmittingField = $state<"name" | "description" | null>(null);

  function formatTs(unixTs: number): string {
    return new Date(unixTs * 1000).toLocaleString();
  }

  function startInlineEdit(view: ScadaView, field: "name" | "description"): void {
    if (inlineSubmitting || busyId === view.id) {
      return;
    }
    editingViewId = view.id;
    editingField = field;
    editingValue = field === "name" ? view.name : view.description;
    editingOriginalValue = editingValue;
    setTimeout(() => {
      editingInputEl?.focus();
      editingInputEl?.select();
    }, 0);
  }

  function cancelInlineEdit(): void {
    editingViewId = null;
    editingField = null;
    editingValue = "";
    editingOriginalValue = "";
    inlineSubmitting = false;
    inlineSubmittingViewId = null;
    inlineSubmittingField = null;
  }

  async function commitInlineEdit(): Promise<void> {
    if (!editingViewId || !editingField || inlineSubmitting) {
      return;
    }
    const view = views.find((item) => item.id === editingViewId);
    if (!view) {
      cancelInlineEdit();
      return;
    }

    const nextValue = editingValue.trim();
    const currentValue =
      editingField === "name" ? view.name.trim() : view.description.trim();
    if (nextValue === currentValue) {
      cancelInlineEdit();
      return;
    }

    inlineSubmitting = true;
    inlineSubmittingViewId = view.id;
    inlineSubmittingField = editingField;
    let success = false;
    try {
      success = await onInlineUpdate(
        view,
        editingField === "name"
          ? { name: nextValue }
          : { description: nextValue },
      );
    } catch {
      success = false;
    }
    inlineSubmitting = false;

    if (success) {
      cancelInlineEdit();
      return;
    }

    // On any API/connection error, discard unsaved local edits and return to persisted value.
    editingValue = editingOriginalValue;
    cancelInlineEdit();
  }

  $effect(() => {
    if (!editingViewId) {
      return;
    }
    const stillVisible = views.some((view) => view.id === editingViewId);
    if (!stillVisible) {
      cancelInlineEdit();
    }
  });

  function toggleSort(column: "name" | "updated_at" | "is_entry_point"): void {
    if (tableState.sortBy === column) {
      onTableStateChange({
        ...tableState,
        sortDirection: tableState.sortDirection === "asc" ? "desc" : "asc",
        pageIndex: 0,
      });
      return;
    }
    onTableStateChange({
      ...tableState,
      sortBy: column,
      sortDirection: column === "name" ? "asc" : "desc",
      pageIndex: 0,
    });
  }
</script>

<DataTable
  title="Views"
  description="Manage runtime views."
  searchId="views-search"
  searchLabel="Search views"
  searchPlaceholder="Search by name or description"
  {searchValue}
  {onSearchChange}
  columns={VIEWS_TABLE_COLUMNS}
  onSort={(columnId) => toggleSort(VIEWS_SORT_BY_COLUMN[columnId])}
  rows={views}
  rowKey={(view) => view.id}
  {loading}
  loadingLabel="Loading views..."
  errorMessage={errorMessage ? `Failed to load views: ${errorMessage}` : ""}
  emptyLabel="No views available."
  {total}
  pageIndex={tableState.pageIndex}
  pageSize={tableState.pageSize}
  onPageChange={(pageIndex, pageSize) =>
    onTableStateChange({ ...tableState, pageIndex, pageSize })}
>
  {#snippet actions()}
    <Button
      variant="outline-accent"
      icon={Plus}
      label="Create"
      loading={createLoading}
      loadingLabel="Creating..."
      disabled={createLoading}
      title="Create"
      ariaLabel="Create"
      onclick={onCreate}
    />
  {/snippet}
  {#snippet row(view: ScadaView)}
    <td class="px-6 py-3 align-top">
      {#if editingViewId === view.id && editingField === "name"}
        <div class="relative max-w-[340px]">
          <Input
            id={`view-name-${view.id}`}
            name={`view-name-${view.id}`}
            bind:ref={editingInputEl}
            class="block h-7 max-w-[340px] border-primary/60 pr-8 text-sm font-semibold"
            value={editingValue}
            disabled={inlineSubmitting || busyId === view.id}
            oninput={(event) =>
              (editingValue = (event.currentTarget as HTMLInputElement).value)}
            onkeydown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commitInlineEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelInlineEdit();
              }
            }}
            onblur={() => void commitInlineEdit()}
          />
          {#if inlineSubmitting && inlineSubmittingViewId === view.id && inlineSubmittingField === "name"}
            <Loader2
              class="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground"
            />
          {/if}
        </div>
      {:else}
        <button
          type="button"
          class="block cursor-text text-left text-sm font-semibold text-foreground hover:text-primary"
          ondblclick={() => startInlineEdit(view, "name")}
          title="Double click to edit name"
        >
          {view.name}
        </button>
      {/if}
      {#if editingViewId === view.id && editingField === "description"}
        <div class="relative mt-1 max-w-[420px]">
          <Input
            id={`view-description-${view.id}`}
            name={`view-description-${view.id}`}
            bind:ref={editingInputEl}
            class="block h-7 max-w-[420px] border-primary/60 pr-8 text-xs"
            value={editingValue}
            disabled={inlineSubmitting || busyId === view.id}
            placeholder="Description"
            oninput={(event) =>
              (editingValue = (event.currentTarget as HTMLInputElement).value)}
            onkeydown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commitInlineEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                cancelInlineEdit();
              }
            }}
            onblur={() => void commitInlineEdit()}
          />
          {#if inlineSubmitting && inlineSubmittingViewId === view.id && inlineSubmittingField === "description"}
            <Loader2
              class="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground"
            />
          {/if}
        </div>
      {:else}
        <button
          type="button"
          class={`mt-0.5 block cursor-text text-left text-xs hover:text-primary ${
            view.description.trim()
              ? "text-muted-foreground"
              : "text-muted-foreground/70 italic"
          }`}
          ondblclick={() => startInlineEdit(view, "description")}
          title="Double click to edit description"
        >
          {view.description.trim() || "Add description"}
        </button>
      {/if}
    </td>
    <td class="px-6 py-3 align-top">
      <div class="text-xs text-muted-foreground">{formatTs(view.updated_at)}</div>
    </td>
    <td class="px-6 py-3 align-top">
      {#if view.is_entry_point}
        <span
          class="inline-flex rounded-full border border-primary/35 bg-primary/12 px-2 py-0.5 text-xs font-medium text-foreground"
        >
          Entry point
        </span>
      {:else}
        <span class="text-xs text-muted-foreground">-</span>
      {/if}
    </td>
    <td class="px-6 py-3 align-top">
      <div class="flex justify-end gap-1">
        <Button
          variant="icon"
          icon={Pencil}
          label=""
          title="Edit view"
          ariaLabel="Edit view"
          disabled={busyId === view.id}
          onclick={() => onEdit(view)}
        />
        <Button
          variant="icon"
          icon={Trash2}
          label=""
          title="Remove view"
          ariaLabel="Remove view"
          class="border-destructive/45 text-destructive hover:border-destructive/70 hover:bg-destructive/12 hover:text-destructive"
          disabled={busyId === view.id || total <= 1 || view.is_entry_point}
          onclick={() => onRemove(view)}
        />
      </div>
    </td>
  {/snippet}
</DataTable>
