<script lang="ts">
  import { Button } from "$lib/components/Button";
  import {
    ArrowDown,
    ArrowLeft,
    ArrowUp,
    BringToFront,
    BugPlay,
    Flag,
    Save,
    SendToBack,
    Square,
  } from "lucide-svelte";
  import type { CanvasMode, ScadaView } from "../types";

  interface Props {
    view: ScadaView | null;
    canvasMode: CanvasMode;
    saving?: boolean;
    /** The canvas has changes that are not saved yet. */
    dirty?: boolean;
    canOrderSelection?: boolean;
    onBackToViewsList: () => void;
    onToggleCanvasMode: () => void;
    onSave: () => void;
    onSetEntryPoint: () => void;
    onSendSelectionToBack: () => void;
    onSendSelectionBackward: () => void;
    onBringSelectionForward: () => void;
    onBringSelectionToFront: () => void;
  }

  let {
    view,
    canvasMode,
    saving = false,
    dirty = false,
    canOrderSelection = false,
    onBackToViewsList,
    onToggleCanvasMode,
    onSave,
    onSetEntryPoint,
    onSendSelectionToBack,
    onSendSelectionBackward,
    onBringSelectionForward,
    onBringSelectionToFront,
  }: Props = $props();

  function orderTooltip(action: string): string {
    return canOrderSelection
      ? `${action} (selected widgets and connectors)`
      : `${action}: select a widget or connector first`;
  }
</script>

<header class="flex items-center justify-between border-b border-border px-4 py-2.5">
  <div class="flex items-center gap-2">
    <Button
      variant="icon"
      icon={ArrowLeft}
      label=""
      title="Back to views"
      ariaLabel="Back to views list"
      onclick={onBackToViewsList}
    />
    <div>
      <div class="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <span>{view?.name ?? "Untitled view"}</span>
        {#if dirty}
          <span
            class="inline-block size-2 rounded-full bg-amber-500"
            title="Unsaved changes"
            aria-label="Unsaved changes"
            role="status"
          ></span>
        {/if}
      </div>
      <div class="text-xs text-muted-foreground">
        {dirty ? "View Editor · Unsaved changes" : "View Editor"}
      </div>
    </div>
  </div>

  <div class="flex items-center gap-1">
    <!-- Custom tooltip: native `title` is not shown on disabled buttons. -->
    <span class="group/tip relative inline-flex">
      <Button
        variant="icon"
        icon={SendToBack}
        ariaLabel="Send to back"
        disabled={!canOrderSelection}
        onclick={onSendSelectionToBack}
      />
      <span
        role="tooltip"
        class="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-md transition-opacity delay-200 group-hover/tip:opacity-100"
      >
        {orderTooltip("Send to back")}
      </span>
    </span>
    <!-- Custom tooltip: native `title` is not shown on disabled buttons. -->
    <span class="group/tip relative inline-flex">
      <Button
        variant="icon"
        icon={ArrowDown}
        ariaLabel="Send backward"
        disabled={!canOrderSelection}
        onclick={onSendSelectionBackward}
      />
      <span
        role="tooltip"
        class="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-md transition-opacity delay-200 group-hover/tip:opacity-100"
      >
        {orderTooltip("Send backward")}
      </span>
    </span>
    <!-- Custom tooltip: native `title` is not shown on disabled buttons. -->
    <span class="group/tip relative inline-flex">
      <Button
        variant="icon"
        icon={ArrowUp}
        ariaLabel="Bring forward"
        disabled={!canOrderSelection}
        onclick={onBringSelectionForward}
      />
      <span
        role="tooltip"
        class="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-md transition-opacity delay-200 group-hover/tip:opacity-100"
      >
        {orderTooltip("Bring forward")}
      </span>
    </span>
    <!-- Custom tooltip: native `title` is not shown on disabled buttons. -->
    <span class="group/tip relative inline-flex">
      <Button
        variant="icon"
        icon={BringToFront}
        ariaLabel="Bring to front"
        disabled={!canOrderSelection}
        onclick={onBringSelectionToFront}
      />
      <span
        role="tooltip"
        class="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground opacity-0 shadow-md transition-opacity delay-200 group-hover/tip:opacity-100"
      >
        {orderTooltip("Bring to front")}
      </span>
    </span>
    <Button
      variant={canvasMode === "edit" ? "outline-accent" : "outline-muted"}
      icon={canvasMode === "edit" ? BugPlay : Square}
      label={canvasMode === "edit" ? "Play" : "Stop"}
      title={canvasMode === "edit" ? "Switch to play mode" : "Stop play mode"}
      class={canvasMode === "edit"
        ? ""
        : "border-destructive/45 text-destructive hover:border-destructive/70 hover:bg-destructive/12 hover:text-destructive"}
      onclick={onToggleCanvasMode}
    />
    <Button
      variant="outline-muted"
      icon={Flag}
      label={view?.is_entry_point ? "Entry point" : "Set entry point"}
      title="Set entry point"
      disabled={!view || !!view?.is_entry_point}
      onclick={onSetEntryPoint}
    />
    <Button
      variant="filled-accent"
      icon={Save}
      label="Save"
      title="Save view"
      loading={saving}
      loadingLabel="Saving..."
      disabled={!view || saving}
      onclick={onSave}
    />
  </div>
</header>
