<script lang="ts" generics="T">
  import type { Snippet } from "svelte";
  import { Button } from "$lib/components/Button";
  import * as Card from "$lib/components/ui/card";
  import { Input } from "$lib/components/ui/input";
  import * as Select from "$lib/components/ui/select";
  import { ChevronsLeft, ChevronLeft, ChevronRight, ChevronsRight, Search } from "lucide-svelte";
  import type { DataTableColumn } from "./types";

  const PAGE_SIZES = [5, 10, 20, 50];

  interface Props {
    title: string;
    description: string;
    /** Used for the search input's id and accessible name. */
    searchId: string;
    searchLabel: string;
    searchPlaceholder: string;
    searchValue: string;
    onSearchChange: (value: string) => void;
    columns: DataTableColumn[];
    /** Called with the id of a `sortable` column whose header was clicked. */
    onSort?: (columnId: string) => void;
    rows: T[];
    rowKey: (row: T) => string;
    /** Renders the `<td>` cells of one row, in column order. */
    row: Snippet<[T]>;
    selectedKey?: string | null;
    loading?: boolean;
    loadingLabel: string;
    errorMessage?: string;
    emptyLabel: string;
    total: number;
    pageIndex: number;
    pageSize: number;
    onPageChange: (pageIndex: number, pageSize: number) => void;
    /** Header controls shown before the search input, such as a create button. */
    actions?: Snippet;
  }

  let {
    title,
    description,
    searchId,
    searchLabel,
    searchPlaceholder,
    searchValue,
    onSearchChange,
    columns,
    onSort,
    rows,
    rowKey,
    row,
    selectedKey = null,
    loading = false,
    loadingLabel,
    errorMessage = "",
    emptyLabel,
    total,
    pageIndex,
    pageSize,
    onPageChange,
    actions,
  }: Props = $props();

  let pageSizeValue = $derived(String(pageSize));

  const pageCount = $derived(Math.max(1, Math.ceil(total / pageSize)));
  const currentPageIndex = $derived(Math.min(pageIndex, pageCount - 1));
  const rangeStart = $derived(total === 0 ? 0 : currentPageIndex * pageSize + 1);
  const rangeEnd = $derived(
    total === 0 ? 0 : Math.min(total, currentPageIndex * pageSize + rows.length),
  );

  function setPageIndex(index: number): void {
    onPageChange(Math.max(0, Math.min(index, pageCount - 1)), pageSize);
  }
</script>

<Card.Root class="flex h-full flex-col rounded-md border-border">
  <Card.Header class="border-b border-border pb-4">
    <div class="flex items-start justify-between gap-4">
      <div class="space-y-1">
        <Card.Title class="text-xl font-semibold">{title}</Card.Title>
        <Card.Description>{description}</Card.Description>
      </div>
      <div class="flex items-center gap-2">
        {@render actions?.()}
        <div class="relative">
          <Input
            id={searchId}
            name={searchId}
            class="h-9 w-[240px] pr-9"
            type="search"
            autocomplete="off"
            aria-label={searchLabel}
            placeholder={searchPlaceholder}
            value={searchValue}
            oninput={(event) => onSearchChange((event.currentTarget as HTMLInputElement).value)}
          />
          <Search
            class="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
        </div>
      </div>
    </div>
  </Card.Header>

  <Card.Content class="flex min-h-0 flex-1 flex-col px-0 pb-0">
    <div class="min-h-0 flex-1 overflow-auto">
      <table class="w-full table-fixed border-collapse">
        <thead class="sticky top-0 z-10 bg-card">
          <tr class="border-b border-border text-left text-xs uppercase text-muted-foreground">
            {#each columns as column (column.id)}
              <th class={`px-6 py-3 font-medium ${column.className ?? ""}`}>
                {#if column.sortable && onSort}
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 hover:text-foreground uppercase"
                    onclick={() => onSort(column.id)}
                  >
                    <span>{column.title}</span>
                  </button>
                {:else}
                  <span>{column.title}</span>
                {/if}
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#if loading}
            <tr>
              <td colspan={columns.length} class="px-6 py-6 text-sm text-muted-foreground">
                {loadingLabel}
              </td>
            </tr>
          {:else if errorMessage}
            <tr>
              <td colspan={columns.length} class="px-6 py-6 text-sm text-destructive">
                {errorMessage}
              </td>
            </tr>
          {:else if rows.length === 0}
            <tr>
              <td colspan={columns.length} class="px-6 py-6 text-sm text-muted-foreground">
                {emptyLabel}
              </td>
            </tr>
          {:else}
            {#each rows as item (rowKey(item))}
              <tr
                class={`border-b border-border/70 ${selectedKey === rowKey(item) ? "bg-muted" : ""}`}
              >
                {@render row(item)}
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>

    <div
      class="flex items-center justify-between border-t border-border px-6 py-3 text-xs text-muted-foreground"
    >
      <div class="flex items-center gap-2">
        <span>Items per page:</span>
        <Select.Root
          type="single"
          bind:value={pageSizeValue}
          onValueChange={() => onPageChange(0, Number(pageSizeValue))}
        >
          <Select.Trigger class="h-7 w-[78px] text-xs">{pageSizeValue}</Select.Trigger>
          <Select.Content portalProps={{ disabled: true }} class="border border-border bg-card">
            <Select.Group>
              {#each PAGE_SIZES as size (size)}
                <Select.Item value={String(size)} label={String(size)} />
              {/each}
            </Select.Group>
          </Select.Content>
        </Select.Root>
      </div>

      <div class="flex items-center gap-3">
        <span>{rangeStart} - {rangeEnd} of {total}</span>
        <div class="flex items-center gap-1">
          <Button
            variant="icon"
            icon={ChevronsLeft}
            label=""
            title="First page"
            ariaLabel="First page"
            disabled={currentPageIndex <= 0}
            onclick={() => setPageIndex(0)}
          />
          <Button
            variant="icon"
            icon={ChevronLeft}
            label=""
            title="Previous page"
            ariaLabel="Previous page"
            disabled={currentPageIndex <= 0}
            onclick={() => setPageIndex(currentPageIndex - 1)}
          />
          <Button
            variant="icon"
            icon={ChevronRight}
            label=""
            title="Next page"
            ariaLabel="Next page"
            disabled={currentPageIndex >= pageCount - 1}
            onclick={() => setPageIndex(currentPageIndex + 1)}
          />
          <Button
            variant="icon"
            icon={ChevronsRight}
            label=""
            title="Last page"
            ariaLabel="Last page"
            disabled={currentPageIndex >= pageCount - 1}
            onclick={() => setPageIndex(pageCount - 1)}
          />
        </div>
      </div>
    </div>
  </Card.Content>
</Card.Root>
