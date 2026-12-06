<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { DropdownMenu } from "bits-ui";
  import { Pause, Pencil, Play, Plus, Trash2 } from "lucide-svelte";
  import { Button } from "$lib/components/Button";
  import { DataTable, type DataTableColumn } from "$lib/components/DataTable";
  import * as Dialog from "$lib/components/ui/dialog";
  import PluginInstanceEditor from "./PluginInstanceEditor.svelte";
  import { renderSummary } from "../summary";
  import {
    createPluginInstance,
    deletePluginInstance,
    listPluginCollections,
    listPluginInstances,
    PluginInstanceError,
    updatePluginInstance,
  } from "../api/plugin-instances-api";
  import {
    buildConfigPatch,
    createFormValues,
    formValuesToConfig,
    isVisibleFieldPath,
    parseJsonObject,
    validateFormValues,
    valueAtPath,
  } from "../form-schema";
  import type {
    FormErrors,
    PluginCollection,
    PluginDescriptor,
    PluginInstance,
    PluginInstanceDraft,
    PluginInstanceState,
  } from "../types";

  interface Props {
    /** The collection shown; `null` or unknown opens the first one. */
    collectionId: string | null;
  }

  let { collectionId }: Props = $props();

  const STATUS_REFRESH_MS = 3_000;

  const COLUMNS: DataTableColumn[] = [
    { id: "name", title: "Name", className: "w-[44%]", sortable: true },
    { id: "type", title: "Type", className: "w-[22%]", sortable: true },
    { id: "status", title: "Status", className: "w-[16%]", sortable: true },
    { id: "actions", title: "Actions", className: "w-[18%] text-right" },
  ];

  const STATE_DOT: Record<PluginInstanceState, string> = {
    running: "bg-emerald-500",
    error: "bg-destructive",
    stopped: "bg-amber-500",
    disabled: "bg-muted-foreground/40",
  };

  type SortColumn = "name" | "type" | "status";

  /** A save rejected by the server for one field; shown until that field changes. */
  interface ServerFieldError {
    /** Key in `errors`: `name`, a form field path, or `config` for raw JSON. */
    key: string;
    message: string;
    /** The field's value when it was rejected, as JSON. */
    rejected: string;
  }

  interface EditorTarget {
    collectionId: string;
    /** `null` while creating. */
    instanceId: string | null;
  }

  let collections = $state<PluginCollection[]>([]);
  let instancesByCollection = $state<Record<string, PluginInstance[]>>({});
  let loading = $state(true);
  let loadError = $state("");
  let instancesError = $state("");
  let busyId = $state<string | null>(null);

  let search = $state("");
  let sortBy = $state<SortColumn>("name");
  let sortDirection = $state<"asc" | "desc">("asc");
  let pageIndex = $state(0);
  let pageSize = $state(10);
  let instancesRequestSerial = 0;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;

  let target = $state<EditorTarget | null>(null);
  let draft = $state<PluginInstanceDraft | null>(null);
  let draftSnapshot = $state("");
  /** Set by the first save attempt; from then on errors follow every edit. */
  let validating = $state(false);
  let saveError = $state("");
  let serverFieldError = $state<ServerFieldError | null>(null);
  let saving = $state(false);

  let deleteDialogOpen = $state(false);
  let deleteCandidate = $state<PluginInstance | null>(null);
  let deleting = $state(false);
  let deleteError = $state("");

  let discardDialogOpen = $state(false);
  let pendingDiscardAction: (() => void) | null = null;
  let bypassLeaveGuard = false;

  const collection = $derived(
    collections.find((item) => item.id === collectionId) ?? null,
  );
  const instances = $derived(collection ? (instancesByCollection[collection.id] ?? []) : []);
  const filteredInstances = $derived.by(() => {
    const query = search.trim().toLowerCase();
    const matches = query
      ? instances.filter((instance) =>
          [instance.name, typeLabel(instance), summaryOf(instance) ?? ""].some((text) =>
            text.toLowerCase().includes(query),
          ),
        )
      : instances;
    const direction = sortDirection === "asc" ? 1 : -1;
    return [...matches].sort(
      (a, b) => direction * sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true }),
    );
  });
  const pageRows = $derived(
    filteredInstances.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize),
  );

  const targetCollection = $derived(
    target ? (collections.find((item) => item.id === target?.collectionId) ?? null) : null,
  );
  const targetInstance = $derived(
    target?.instanceId && targetCollection
      ? ((instancesByCollection[targetCollection.id] ?? []).find(
          (item) => item.id === target?.instanceId,
        ) ?? null)
      : null,
  );
  const targetDescriptor = $derived(
    draft && targetCollection ? findDescriptor(targetCollection, draft.pluginType) : null,
  );
  const dirty = $derived(draft !== null && JSON.stringify(draft) !== draftSnapshot);
  const errors = $derived.by(() => {
    if (!draft) {
      return {};
    }
    const next = validating ? validateDraft(draft).errors : {};
    if (
      serverFieldError &&
      !next[serverFieldError.key] &&
      fieldValue(draft, serverFieldError.key) === serverFieldError.rejected
    ) {
      next[serverFieldError.key] = serverFieldError.message;
    }
    return next;
  });

  function fieldValue(current: PluginInstanceDraft, key: string): string {
    if (key === "name") {
      return JSON.stringify(current.name);
    }
    if (key === "config" && !targetDescriptor?.fields) {
      return JSON.stringify(current.rawConfig);
    }
    return JSON.stringify(valueAtPath(current.values, key) ?? null);
  }

  /** Where to show an error the server reported for `field`, or `null` for the general message. */
  function serverErrorKey(current: PluginInstanceDraft, field: string | undefined): string | null {
    if (field === "name") {
      return "name";
    }
    if (!field?.startsWith("config.")) {
      return null;
    }
    const fields = targetDescriptor?.fields;
    if (!fields) {
      return "config";
    }
    const path = field.slice("config.".length);
    return isVisibleFieldPath(fields, current.values, path) ? path : null;
  }

  function findDescriptor(
    collection: PluginCollection,
    pluginType: string,
  ): PluginDescriptor | null {
    return collection.plugins.find((plugin) => plugin.plugin_type === pluginType) ?? null;
  }

  function typeLabel(instance: PluginInstance): string {
    return collection ? (findDescriptor(collection, instance.plugin_type)?.display_name ?? instance.plugin_type) : instance.plugin_type;
  }

  function summaryOf(instance: PluginInstance): string | null {
    const descriptor = collection ? findDescriptor(collection, instance.plugin_type) : null;
    return renderSummary(descriptor?.summary, instance.config);
  }

  function sortKey(instance: PluginInstance): string {
    if (sortBy === "type") {
      return typeLabel(instance);
    }
    if (sortBy === "status") {
      return instance.status.state;
    }
    return instance.name;
  }

  function toggleSort(column: SortColumn): void {
    if (sortBy === column) {
      sortDirection = sortDirection === "asc" ? "desc" : "asc";
    } else {
      sortBy = column;
      sortDirection = "asc";
    }
    pageIndex = 0;
  }

  function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  async function loadCollections(): Promise<void> {
    loading = true;
    loadError = "";
    try {
      collections = await listPluginCollections();
    } catch (error) {
      loadError = errorMessage(error);
    } finally {
      loading = false;
    }
  }

  async function refreshInstances(): Promise<void> {
    const current = collection;
    if (!current) {
      return;
    }
    const serial = ++instancesRequestSerial;
    try {
      const list = await listPluginInstances(current.base_path);
      if (serial !== instancesRequestSerial) {
        return;
      }
      instancesByCollection = { ...instancesByCollection, [current.id]: list };
      instancesError = "";
    } catch (error) {
      if (serial === instancesRequestSerial) {
        instancesError = errorMessage(error);
      }
    }
  }

  function replaceInstance(collectionKey: string, saved: PluginInstance): void {
    const list = instancesByCollection[collectionKey] ?? [];
    instancesByCollection = {
      ...instancesByCollection,
      [collectionKey]: list.some((item) => item.id === saved.id)
        ? list.map((item) => (item.id === saved.id ? saved : item))
        : [...list, saved],
    };
  }

  function openDraft(
    collection: PluginCollection,
    instance: PluginInstance | null,
    pluginType: string,
  ): void {
    const descriptor = findDescriptor(collection, pluginType);
    const config = instance?.config ?? {};
    const next: PluginInstanceDraft = {
      pluginType,
      name: instance?.name ?? "",
      enabled: instance?.enabled ?? true,
      values: descriptor?.fields ? createFormValues(descriptor.fields, config) : {},
      rawConfig: descriptor?.fields ? "" : JSON.stringify(config, null, 2),
    };
    target = { collectionId: collection.id, instanceId: instance?.id ?? null };
    draft = next;
    draftSnapshot = JSON.stringify(next);
    validating = false;
    saveError = "";
    serverFieldError = null;
  }

  function closeEditor(): void {
    target = null;
    draft = null;
    draftSnapshot = "";
    validating = false;
    saveError = "";
    serverFieldError = null;
  }

  /** Runs `action` now, or after the user confirms discarding unsaved changes. */
  function guardUnsaved(action: () => void): void {
    if (!dirty) {
      action();
      return;
    }
    pendingDiscardAction = action;
    discardDialogOpen = true;
  }

  function confirmDiscard(): void {
    discardDialogOpen = false;
    const action = pendingDiscardAction;
    pendingDiscardAction = null;
    action?.();
  }

  function startCreate(current: PluginCollection, pluginType: string): void {
    guardUnsaved(() => openDraft(current, null, pluginType));
  }

  function editInstance(current: PluginCollection, instance: PluginInstance): void {
    if (target?.instanceId === instance.id) {
      return;
    }
    guardUnsaved(() => openDraft(current, instance, instance.plugin_type));
  }

  async function toggleEnabled(current: PluginCollection, instance: PluginInstance): Promise<void> {
    if (busyId) {
      return;
    }
    busyId = instance.id;
    try {
      const saved = await updatePluginInstance(current.base_path, instance.id, {
        enabled: !instance.enabled,
      });
      replaceInstance(current.id, saved);
      if (target?.instanceId === saved.id && draft) {
        // Toggling is disabled while the open draft has changes, so the snapshot moves with it.
        draft = { ...draft, enabled: saved.enabled };
        draftSnapshot = JSON.stringify(draft);
      }
    } catch (error) {
      instancesError = errorMessage(error);
    } finally {
      busyId = null;
    }
  }

  function requestDelete(instance: PluginInstance): void {
    deleteCandidate = instance;
    deleteError = "";
    deleteDialogOpen = true;
  }

  function validateDraft(current: PluginInstanceDraft): {
    errors: FormErrors;
    config: Record<string, unknown> | null;
  } {
    const errors: FormErrors = {};
    if (!current.name.trim()) {
      errors.name = "Required";
    }
    const fields = targetDescriptor?.fields;
    if (fields) {
      Object.assign(
        errors,
        validateFormValues(fields, current.values, { keepEmptySecrets: targetInstance !== null }),
      );
      return { errors, config: formValuesToConfig(fields, current.values) };
    }
    const config = parseJsonObject(current.rawConfig);
    if (!config) {
      errors.config = "Must be a JSON object";
    }
    return { errors, config };
  }

  async function save(): Promise<void> {
    if (!draft || !targetCollection || saving) {
      return;
    }
    validating = true;
    const { errors: draftErrors, config } = validateDraft(draft);
    if (Object.keys(draftErrors).length > 0 || !config) {
      return;
    }

    saving = true;
    saveError = "";
    serverFieldError = null;
    const collection = targetCollection;
    const submitted = draft;
    try {
      const saved = targetInstance
        ? await updatePluginInstance(collection.base_path, targetInstance.id, {
            name: draft.name.trim(),
            enabled: draft.enabled,
            config: buildConfigPatch(targetInstance.config, config),
          })
        : await createPluginInstance(collection.base_path, {
            name: draft.name.trim(),
            plugin_type: draft.pluginType,
            enabled: draft.enabled,
            config,
          });
      replaceInstance(collection.id, saved);
      closeEditor();
      void refreshInstances();
    } catch (error) {
      const field = error instanceof PluginInstanceError ? error.field : undefined;
      const key = serverErrorKey(submitted, field);
      if (key) {
        serverFieldError = {
          key,
          message:
            key === "config"
              ? `${field?.slice("config.".length)}: ${errorMessage(error)}`
              : errorMessage(error),
          rejected: fieldValue(submitted, key),
        };
      } else {
        saveError = errorMessage(error);
      }
    } finally {
      saving = false;
    }
  }

  async function confirmDelete(): Promise<void> {
    const current = collection;
    if (!current || !deleteCandidate || deleting) {
      return;
    }
    deleting = true;
    deleteError = "";
    const instanceId = deleteCandidate.id;
    try {
      await deletePluginInstance(current.base_path, instanceId);
      instancesByCollection = {
        ...instancesByCollection,
        [current.id]: (instancesByCollection[current.id] ?? []).filter(
          (item) => item.id !== instanceId,
        ),
      };
      deleteDialogOpen = false;
      deleteCandidate = null;
      if (target?.instanceId === instanceId) {
        closeEditor();
      }
    } catch (error) {
      deleteError = errorMessage(error);
    } finally {
      deleting = false;
    }
  }

  beforeNavigate(({ to, cancel, type }) => {
    if (bypassLeaveGuard || !dirty || !to || type === "leave") {
      return;
    }
    cancel();
    const href = `${to.url.pathname}${to.url.search}${to.url.hash}`;
    guardUnsaved(() => {
      bypassLeaveGuard = true;
      void goto(href).finally(() => {
        bypassLeaveGuard = false;
      });
    });
  });

  $effect(() => {
    if (loading || collections.length === 0) {
      return;
    }
    const id = collection?.id ?? null;
    // Runs when the shown collection changes; the leave guard already ran for the open editor.
    untrack(() => {
      if (id === null) {
        void goto(`/integrations/${collections[0].id}`, { replaceState: true });
        return;
      }
      closeEditor();
      search = "";
      pageIndex = 0;
      instancesError = "";
      void refreshInstances();
    });
  });

  onMount(() => {
    void loadCollections();
    refreshTimer = setInterval(() => {
      if (document.hidden || loading || !collection) {
        return;
      }
      void refreshInstances();
    }, STATUS_REFRESH_MS);
  });

  onDestroy(() => {
    if (refreshTimer) {
      clearInterval(refreshTimer);
    }
    instancesRequestSerial += 1;
  });
</script>

<div class="flex h-full min-h-0">
  <div class="min-h-0 min-w-0 flex-1">
    {#if loadError}
      <div class="space-y-3 px-6 py-6">
        <p class="text-sm text-destructive">{loadError}</p>
        <Button variant="outline-muted" size="sm" label="Retry" onclick={() => void loadCollections()} />
      </div>
    {:else}
      <DataTable
        title={collection?.label ?? "Integrations"}
        description={collection?.description ?? ""}
        searchId="integrations-search"
        searchLabel={`Search ${collection?.label ?? "integrations"}`}
        searchPlaceholder="Search by name, type or details"
        searchValue={search}
        onSearchChange={(value) => {
          search = value;
          pageIndex = 0;
        }}
        columns={COLUMNS}
        onSort={(columnId) => toggleSort(columnId as SortColumn)}
        rows={pageRows}
        rowKey={(instance) => instance.id}
        selectedKey={target?.collectionId === collection?.id ? target?.instanceId : null}
        loading={loading || (collection !== null && instancesByCollection[collection.id] === undefined && !instancesError)}
        loadingLabel="Loading…"
        errorMessage={instancesError ? `Failed to load: ${instancesError}` : ""}
        emptyLabel={search.trim() ? "No matches." : `No ${collection?.label.toLowerCase() ?? ""} yet.`}
        total={filteredInstances.length}
        {pageIndex}
        {pageSize}
        onPageChange={(nextIndex, nextSize) => {
          pageIndex = nextIndex;
          pageSize = nextSize;
        }}
      >
        {#snippet actions()}
          {#if collection}
            {@const current = collection}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger disabled={current.plugins.length === 0}>
                {#snippet child({ props })}
                  <Button
                    {...props}
                    variant="outline-accent"
                    icon={Plus}
                    label="Create"
                    title={`New in ${current.label}`}
                    ariaLabel={`New in ${current.label}`}
                    disabled={current.plugins.length === 0}
                  />
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="end"
                  sideOffset={4}
                  class="ring-foreground/10 bg-popover text-popover-foreground z-50 min-w-40 rounded-lg p-1 shadow-md ring-1 outline-none"
                >
                  {#each current.plugins as plugin (plugin.plugin_type)}
                    <DropdownMenu.Item
                      class="focus:bg-accent focus:text-accent-foreground flex min-h-7 cursor-default items-center rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none"
                      onSelect={() => startCreate(current, plugin.plugin_type)}
                    >
                      {plugin.display_name}
                    </DropdownMenu.Item>
                  {/each}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          {/if}
        {/snippet}
        {#snippet row(instance: PluginInstance)}
          {@const summary = summaryOf(instance)}
          <td class="px-6 py-3 align-top">
            <div class="truncate text-sm font-semibold text-foreground">{instance.name}</div>
            {#if instance.status.last_error}
              <div class="mt-0.5 truncate text-xs text-destructive" title={instance.status.last_error}>
                {instance.status.last_error}
              </div>
            {:else if summary}
              <div class="mt-0.5 truncate text-xs text-muted-foreground" title={summary}>{summary}</div>
            {:else}
              <div class="mt-0.5 text-xs text-muted-foreground">-</div>
            {/if}
          </td>
          <td class="px-6 py-3 align-top">
            <div class="truncate text-xs text-muted-foreground">{typeLabel(instance)}</div>
          </td>
          <td class="px-6 py-3 align-top">
            <span
              class="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs font-medium capitalize text-foreground"
            >
              <span class={`size-2 shrink-0 rounded-full ${STATE_DOT[instance.status.state]}`}></span>
              {instance.status.state}
            </span>
          </td>
          <td class="px-6 py-3 align-top">
            <div class="flex justify-end gap-1">
              <Button
                variant="icon"
                icon={instance.enabled ? Pause : Play}
                label=""
                title={instance.enabled ? "Disable" : "Enable"}
                ariaLabel={instance.enabled ? `Disable ${instance.name}` : `Enable ${instance.name}`}
                disabled={busyId !== null || (target?.instanceId === instance.id && dirty)}
                onclick={() => collection && void toggleEnabled(collection, instance)}
              />
              <Button
                variant="icon"
                icon={Pencil}
                label=""
                title="Edit"
                ariaLabel={`Edit ${instance.name}`}
                disabled={busyId === instance.id}
                onclick={() => collection && editInstance(collection, instance)}
              />
              <Button
                variant="icon"
                icon={Trash2}
                label=""
                title="Remove"
                ariaLabel={`Remove ${instance.name}`}
                class="border-destructive/45 text-destructive hover:border-destructive/70 hover:bg-destructive/12 hover:text-destructive"
                disabled={busyId === instance.id}
                onclick={() => requestDelete(instance)}
              />
            </div>
          </td>
        {/snippet}
      </DataTable>
    {/if}
  </div>

  {#if draft && targetCollection}
    <aside class="ml-3 flex h-full w-[42%] min-w-[340px] max-w-[520px] flex-col rounded-md border border-border bg-card">
      <PluginInstanceEditor
        collection={targetCollection}
        descriptor={targetDescriptor}
        instance={targetInstance}
        bind:draft
        {errors}
        {saveError}
        {saving}
        {dirty}
        onSave={() => void save()}
        onClose={() => guardUnsaved(closeEditor)}
        onDelete={() => targetInstance && requestDelete(targetInstance)}
      />
    </aside>
  {/if}
</div>

<Dialog.Root bind:open={deleteDialogOpen}>
  <Dialog.Content class="max-w-[420px]" showCloseButton={false}>
    <form
      class="flex flex-col gap-4"
      onsubmit={(event) => {
        event.preventDefault();
        void confirmDelete();
      }}
    >
      <Dialog.Header>
        <Dialog.Title>Confirm removal</Dialog.Title>
        <Dialog.Description>
          Remove "{deleteCandidate?.name}"? Its namespace variables are kept.
        </Dialog.Description>
        {#if deleteError}
          <p class="text-destructive text-xs/relaxed">{deleteError}</p>
        {/if}
      </Dialog.Header>
      <Dialog.Footer class="border-border border-t pt-4">
        <Button
          variant="outline-muted"
          label="Cancel"
          disabled={deleting}
          onclick={() => (deleteDialogOpen = false)}
        />
        <Button
          type="submit"
          variant="filled-warn"
          label="Remove"
          loadingLabel="Removing..."
          loading={deleting}
          disabled={deleting || !deleteCandidate}
        />
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root
  bind:open={discardDialogOpen}
  onOpenChange={(open) => {
    if (!open) {
      pendingDiscardAction = null;
    }
  }}
>
  <Dialog.Content class="max-w-[420px]" showCloseButton={false}>
    <Dialog.Header>
      <Dialog.Title>Discard changes?</Dialog.Title>
      <Dialog.Description>Unsaved changes will be lost.</Dialog.Description>
    </Dialog.Header>
    <Dialog.Footer class="border-border border-t pt-4">
      <Button
        variant="outline-muted"
        label="Keep editing"
        onclick={() => {
          discardDialogOpen = false;
          pendingDiscardAction = null;
        }}
      />
      <Button variant="filled-warn" label="Discard" onclick={confirmDiscard} />
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
