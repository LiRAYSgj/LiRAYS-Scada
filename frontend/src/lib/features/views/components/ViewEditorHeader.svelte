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
    <Button
      variant="icon"
      icon={SendToBack}
      title="Send selected widgets to back"
      ariaLabel="Send selected widgets to back"
      disabled={!canOrderSelection}
      onclick={onSendSelectionToBack}
    />
    <Button
      variant="icon"
      icon={ArrowDown}
      title="Send selected widgets backward"
      ariaLabel="Send selected widgets backward"
      disabled={!canOrderSelection}
      onclick={onSendSelectionBackward}
    />
    <Button
      variant="icon"
      icon={ArrowUp}
      title="Bring selected widgets forward"
      ariaLabel="Bring selected widgets forward"
      disabled={!canOrderSelection}
      onclick={onBringSelectionForward}
    />
    <Button
      variant="icon"
      icon={BringToFront}
      title="Bring selected widgets to front"
      ariaLabel="Bring selected widgets to front"
      disabled={!canOrderSelection}
      onclick={onBringSelectionToFront}
    />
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
