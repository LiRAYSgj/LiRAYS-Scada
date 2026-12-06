import {
  PlantAssetKind,
  type BoundWidgetTag,
  type PlantAssetNodeData,
} from "$lib/features/graph/assets/types";
import type { TagScalarValue } from "$lib/core/ws/types";
import {
  DECIMAL_PLACES_DEFAULT_CONFIG,
  DECIMAL_PLACES_FIELD,
  DEFAULT_NUMERIC_RANGE,
  declareInternalCustomElementWidget,
  escapeHtml,
  getBindingTags,
  getBindingValues,
  getWidgetConfigValue,
  resolveNumericRange,
  type MountedWidget,
  type WidgetMountContext,
} from "$lib/scada/plugins/internal-widgets/runtime/widget-runtime";
import {
  DEFAULT_MAX_THRESHOLDS,
  readThresholds,
  thresholdBands,
} from "$lib/scada/plugins/thresholds";
import type { WidgetConfigThresholds } from "$lib/scada/plugins/types";
import {
  TrendSeriesBuffer,
  monotoneSegments,
  niceTicks,
  padExtent,
  reduceToColumns,
  slotCountForWidth,
  timeTickStep,
  type TrendPoint,
} from "./trend-data";
import styles from "./trend.widget.css?raw";

/** Most variables one trend accepts; more lines stop being readable. */
export const MAX_TREND_VARIABLES = 8;
/** Most thresholds the editor allows; change it here to build with a different limit. */
const MAX_THRESHOLDS = DEFAULT_MAX_THRESHOLDS;

const BINDING_KEY = "values";
const MIN_WINDOW_SEC = 10;
const MAX_WINDOW_SEC = 600;
const DEFAULT_WINDOW_SEC = 60;
/** Redraw at most this often; the chart scrolls smoothly at 30 fps. */
const FRAME_INTERVAL_MS = 1000 / 30;

/**
 * Series colors after the first (which uses the configured primary color), in
 * fixed order. Validated for color-blind separation on dark surfaces.
 */
const SERIES_PALETTE = [
  "#338ced",
  "#e76624",
  "#00a888",
  "#d28e05",
  "#e24d8b",
  "#0aac23",
  "#9887ef",
  "#eb6263",
];
const DEFAULT_PRIMARY_COLOR = SERIES_PALETTE[0];

const EMPTY_THRESHOLDS: WidgetConfigThresholds = {
  default: { color: "#ef4444", label: "" },
  levels: [],
};

type LineStyle = "linear" | "smooth" | "step";
type ThresholdDisplay = "bands" | "lines";
type YScale = "auto" | "variables";

interface TrendConfig {
  windowSec: number;
  lineStyle: LineStyle;
  primaryColor: string;
  lineWidth: number;
  fillArea: boolean;
  showPoints: boolean;
  thresholds: WidgetConfigThresholds;
  thresholdDisplay: ThresholdDisplay;
  yScale: YScale;
  showGrid: boolean;
  showLegend: boolean;
  decimalPlaces: number;
}

interface Series {
  tag: BoundWidgetTag;
  buffer: TrendSeriesBuffer;
  /** Last raw value seen, to push only on change. */
  lastRaw: TagScalarValue | undefined;
  hidden: boolean;
  color: string;
}

function clampNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function pickOption<T extends string>(
  raw: unknown,
  options: readonly T[],
  fallback: T,
): T {
  return options.includes(raw as T) ? (raw as T) : fallback;
}

/** `#rgb` or `#rrggbb` as `#rrggbb` (alpha is appended when drawing), else null. */
function toHex6(raw: string): string | null {
  const value = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    return `#${[...value.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  }
  return null;
}

function readConfig(data: PlantAssetNodeData): TrendConfig {
  const get = <T>(key: string, fallback: T) =>
    getWidgetConfigValue<T>(data, key, fallback);
  return {
    windowSec: clampNumber(
      get("windowSec", DEFAULT_WINDOW_SEC),
      MIN_WINDOW_SEC,
      MAX_WINDOW_SEC,
      DEFAULT_WINDOW_SEC,
    ),
    lineStyle: pickOption(
      get("lineStyle", "smooth"),
      ["linear", "smooth", "step"] as const,
      "smooth",
    ),
    primaryColor:
      toHex6(String(get("primaryColor", DEFAULT_PRIMARY_COLOR))) ??
      DEFAULT_PRIMARY_COLOR,
    lineWidth: clampNumber(get("lineWidth", 2), 1, 5, 2),
    fillArea: Boolean(get("fillArea", true)),
    showPoints: Boolean(get("showPoints", false)),
    thresholds: readThresholds(
      get("thresholds", EMPTY_THRESHOLDS),
      EMPTY_THRESHOLDS,
      MAX_THRESHOLDS,
    ),
    thresholdDisplay: pickOption(
      get("thresholdDisplay", "bands"),
      ["bands", "lines"] as const,
      "bands",
    ),
    yScale: pickOption(
      get("yScale", "auto"),
      ["auto", "variables"] as const,
      "auto",
    ),
    showGrid: Boolean(get("showGrid", true)),
    showLegend: Boolean(get("showLegend", true)),
    decimalPlaces: clampNumber(get("decimalPlaces", 1), 0, 10, 1),
  };
}

/** Numeric value to plot: booleans become 0/1; text that is not a number is skipped. */
export function toTrendNumber(
  value: TagScalarValue | undefined,
): number | null {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const isBoolean = (tag: BoundWidgetTag) =>
  tag.dataType === "VAR_DATA_TYPE_BOOLEAN";

/** Value range a variable declares: booleans 0..1, no min/max uses 0..100. */
function declaredRange(tag: BoundWidgetTag): { min: number; max: number } {
  if (isBoolean(tag)) return { min: 0, max: 1 };
  return resolveNumericRange(tag.min, tag.max, DEFAULT_NUMERIC_RANGE);
}

function shortName(tag: BoundWidgetTag): string {
  return tag.name || tag.path || tag.id;
}

const BODY_HTML = `
<div class="trend">
  <div class="trend-head" hidden><span class="trend-range"></span><span class="trend-value"></span></div>
  <div class="trend-legend" hidden></div>
  <div class="trend-plot">
    <canvas aria-hidden="true"></canvas>
    <div class="trend-empty"></div>
    <div class="trend-tip" hidden></div>
  </div>
</div>`;

class TrendController implements MountedWidget {
  private readonly host: HTMLElement;
  private readonly head: HTMLElement;
  private readonly rangeEl: HTMLElement;
  private readonly valueEl: HTMLElement;
  private readonly legend: HTMLElement;
  private readonly plot: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly emptyEl: HTMLElement;
  private readonly tip: HTMLElement;

  private data: PlantAssetNodeData | null = null;
  private config: TrendConfig | null = null;
  private series: Series[] = [];
  private legendKey = "";
  private highlighted: string | null = null;
  private hoverX: number | null = null;
  private yRange: { min: number; max: number } | null = null;
  private plotWidth = 0;
  private plotHeight = 0;
  private visible = true;
  private raf: number | null = null;
  private lastFrame = 0;
  private colors = {
    grid: "rgba(128,128,128,0.2)",
    text: "#8d8d97",
    font: "system-ui, sans-serif",
    surface: "#1a1b1f",
  };
  private colorsReadAt = 0;
  private headerAt = 0;
  private readonly cleanups: (() => void)[] = [];

  constructor({ host, body }: WidgetMountContext) {
    this.host = host;
    body.innerHTML = BODY_HTML;
    const q = <T extends HTMLElement>(selector: string) =>
      body.querySelector(selector) as T;
    this.head = q(".trend-head");
    this.rangeEl = q(".trend-range");
    this.valueEl = q(".trend-value");
    this.legend = q(".trend-legend");
    this.plot = q(".trend-plot");
    this.canvas = q<HTMLCanvasElement>("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.emptyEl = q(".trend-empty");
    this.tip = q(".trend-tip");

    const resize = new ResizeObserver(() => this.onResize());
    resize.observe(this.plot);
    resize.observe(host);
    this.cleanups.push(() => resize.disconnect());

    if (typeof IntersectionObserver !== "undefined") {
      const intersection = new IntersectionObserver((entries) => {
        this.visible = entries.some((entry) => entry.isIntersecting);
        this.schedule();
      });
      intersection.observe(host);
      this.cleanups.push(() => intersection.disconnect());
    }
    const onVisibility = () => this.schedule();
    document.addEventListener("visibilitychange", onVisibility);
    this.cleanups.push(() =>
      document.removeEventListener("visibilitychange", onVisibility),
    );

    this.listen(this.plot, "pointermove", (event) => {
      const rect = this.plot.getBoundingClientRect();
      this.hoverX = (event as PointerEvent).clientX - rect.left;
    });
    this.listen(this.plot, "pointerleave", () => {
      this.hoverX = null;
    });
    this.listen(this.legend, "pointerover", (event) => {
      const item = (event.target as Element).closest<HTMLElement>(
        ".trend-legend-item",
      );
      this.highlighted = item?.dataset.tagId ?? null;
    });
    this.listen(this.legend, "pointerleave", () => {
      this.highlighted = null;
    });
    this.listen(this.legend, "click", (event) => {
      const item = (event.target as Element).closest<HTMLElement>(
        ".trend-legend-item",
      );
      if (!item) return;
      // Toggling a line is a view action, not a widget click.
      if (this.data?.interactionMode === "runtime") event.stopPropagation();
      const series = this.series.find(
        (entry) => entry.tag.id === item.dataset.tagId,
      );
      if (series) {
        series.hidden = !series.hidden;
        this.renderLegend(true);
      }
    });
  }

  private listen(
    target: EventTarget,
    name: string,
    handler: EventListener,
  ): void {
    target.addEventListener(name, handler);
    this.cleanups.push(() => target.removeEventListener(name, handler));
  }

  update(data: PlantAssetNodeData): void {
    this.data = data;
    this.config = readConfig(data);
    const now = performance.now() / 1000;
    const slotSec = this.config.windowSec / slotCountForWidth(this.plotWidth);
    const tags = getBindingTags(data, BINDING_KEY).slice(
      0,
      MAX_TREND_VARIABLES,
    );
    const values = getBindingValues(data, BINDING_KEY);

    const byId = new Map(this.series.map((entry) => [entry.tag.id, entry]));
    this.series = tags.map((tag, index) => {
      const entry = byId.get(tag.id) ?? {
        tag,
        buffer: new TrendSeriesBuffer(),
        lastRaw: undefined,
        hidden: false,
        color: "",
      };
      entry.tag = tag;
      entry.color =
        index === 0
          ? this.config!.primaryColor
          : SERIES_PALETTE[index % SERIES_PALETTE.length];
      const raw = values[index];
      if (raw !== undefined && raw !== entry.lastRaw) {
        entry.lastRaw = raw;
        const numeric = toTrendNumber(raw);
        if (numeric !== null) entry.buffer.push(numeric, now, slotSec);
      }
      return entry;
    });

    this.renderHeader();
    this.renderLegend(false);
    this.schedule();
  }

  destroy(): void {
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.raf = null;
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    this.series = [];
  }

  private formatValue(series: Series, value: number): string {
    if (isBoolean(series.tag)) return value ? "1" : "0";
    if (series.tag.dataType === "VAR_DATA_TYPE_INTEGER")
      return String(Math.round(value));
    return value.toFixed(this.config?.decimalPlaces ?? 1);
  }

  private get isCompact(): boolean {
    return this.host.clientWidth < 280 || this.host.clientHeight < 150;
  }

  private renderHeader(): void {
    const config = this.config!;
    const single = this.series.length === 1 ? this.series[0] : null;
    const showHead = config.showLegend && single !== null;
    this.head.hidden = !showHead;
    if (!showHead || !single) return;
    const latest = single.buffer.latest;
    const unit = single.tag.unit
      ? `<small>${escapeHtml(String(single.tag.unit))}</small>`
      : "";
    this.valueEl.innerHTML = latest
      ? `${escapeHtml(this.formatValue(single, latest.v))}${unit}`
      : "--";
    const extent = single.buffer.extent(
      performance.now() / 1000 - config.windowSec,
    );
    this.rangeEl.textContent =
      extent && !this.isCompact
        ? `min ${this.formatValue(single, extent.min)} · max ${this.formatValue(single, extent.max)}`
        : "";
  }

  /** Rebuilds the legend when its entries change; otherwise only refreshes values. */
  private renderLegend(force: boolean): void {
    const config = this.config!;
    const show = config.showLegend && this.series.length > 1 && !this.isCompact;
    this.legend.hidden = !show;
    if (!show) {
      this.legendKey = "";
      return;
    }
    const key = this.series
      .map(
        (entry) =>
          `${entry.tag.id}:${entry.color}:${entry.hidden}:${shortName(entry.tag)}:${entry.tag.unit ?? ""}`,
      )
      .join("|");
    if (force || key !== this.legendKey) {
      this.legendKey = key;
      this.legend.innerHTML =
        this.series
          .map(
            (
              entry,
            ) => `<span class="trend-legend-item${entry.hidden ? " is-off" : ""}" data-tag-id="${escapeHtml(entry.tag.id)}" title="${escapeHtml(entry.tag.path ?? shortName(entry.tag))}">
  <i class="trend-swatch" style="background:${escapeHtml(entry.color)}"></i>
  <span class="trend-legend-name">${escapeHtml(shortName(entry.tag))}</span>
  <span class="trend-legend-value"></span>
  ${entry.tag.unit ? `<span class="trend-legend-unit">${escapeHtml(String(entry.tag.unit))}</span>` : ""}
</span>`,
          )
          .join("") + `<span class="trend-legend-more" hidden></span>`;
      this.fitLegend();
    }
    const items =
      this.legend.querySelectorAll<HTMLElement>(".trend-legend-item");
    items.forEach((item, index) => {
      const entry = this.series[index];
      const latest = entry?.buffer.latest;
      const valueEl = item.querySelector(".trend-legend-value");
      if (valueEl)
        valueEl.textContent = latest ? this.formatValue(entry, latest.v) : "--";
    });
  }

  /** Hides trailing legend items that do not fit and shows "+N more" instead. */
  private fitLegend(): void {
    if (this.legend.hidden) return;
    this.legend.style.maxHeight = `${Math.max(18, Math.round(this.host.clientHeight * 0.34))}px`;
    const items = [
      ...this.legend.querySelectorAll<HTMLElement>(".trend-legend-item"),
    ];
    const more = this.legend.querySelector<HTMLElement>(".trend-legend-more");
    items.forEach((item) => (item.hidden = false));
    if (more) more.hidden = true;
    let hiddenCount = 0;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (this.legend.scrollHeight <= this.legend.clientHeight + 1) break;
      items[i].hidden = true;
      hiddenCount += 1;
      if (more) {
        more.hidden = false;
        more.textContent = `+${hiddenCount} more`;
      }
    }
  }

  private onResize(): void {
    const rect = this.plot.getBoundingClientRect();
    this.plotWidth = rect.width;
    this.plotHeight = rect.height;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    if (this.config) {
      this.renderHeader();
      this.renderLegend(true);
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.raf !== null || !this.data) return;
    if (!this.visible || document.hidden) return;
    this.raf = requestAnimationFrame((time) => {
      this.raf = null;
      if (time - this.lastFrame >= FRAME_INTERVAL_MS) {
        this.lastFrame = time;
        this.draw();
      }
      this.schedule();
    });
  }

  private readThemeColors(now: number): void {
    if (now - this.colorsReadAt < 1000) return;
    this.colorsReadAt = now;
    const style = getComputedStyle(this.host);
    const read = (name: string, fallback: string) =>
      style.getPropertyValue(name).trim() || fallback;
    this.colors = {
      grid: read("--border", this.colors.grid),
      text: read("--text-muted", this.colors.text),
      surface: read("--card", this.colors.surface),
      font: style.fontFamily || this.colors.font,
    };
  }

  private draw(): void {
    const ctx = this.ctx;
    const config = this.config;
    if (!ctx || !config) return;
    const nowMs = performance.now();
    const now = nowMs / 1000;
    this.readThemeColors(nowMs);

    const left = now - config.windowSec;
    for (const entry of this.series) entry.buffer.trim(left);
    // The min/max of the header changes as values leave the window.
    if (this.series.length === 1 && nowMs - this.headerAt > 500) {
      this.headerAt = nowMs;
      this.renderHeader();
    }

    const width = this.plotWidth;
    const height = this.plotHeight;
    const dpr = this.canvas.width / Math.max(1, width);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const visible = this.series.filter((entry) => !entry.hidden);
    const hasData = visible.some((entry) => entry.buffer.length > 0);
    this.emptyEl.hidden = hasData;
    this.emptyEl.textContent =
      this.series.length === 0
        ? "Bind variables to see their trend"
        : "Waiting for data…";
    if (width < 20 || height < 20) return;

    const compact = this.isCompact;
    const showAxes = config.showGrid && width >= 200;
    const padL = 2;
    const padR = showAxes ? (compact ? 32 : 44) : 2;
    const padT = 6;
    const padB = showAxes && height > 100 ? 18 : 4;
    const plotW = Math.max(10, width - padL - padR);
    const plotH = Math.max(10, height - padT - padB);

    // Shared Y axis, never normalized.
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    if (config.yScale === "variables") {
      for (const entry of visible) {
        const range = declaredRange(entry.tag);
        lo = Math.min(lo, range.min);
        hi = Math.max(hi, range.max);
      }
    } else if (hasData) {
      for (const entry of visible) {
        const extent = entry.buffer.extent(left);
        if (!extent) continue;
        lo = Math.min(lo, extent.min);
        hi = Math.max(hi, extent.max);
      }
      // Keep thresholds in view so a setpoint never falls off the chart.
      for (const level of config.thresholds.levels) {
        lo = Math.min(lo, level.value);
        hi = Math.max(hi, level.value);
      }
      if (Number.isFinite(lo))
        ({ min: lo, max: hi } = padExtent({ min: lo, max: hi }));
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
      lo = DEFAULT_NUMERIC_RANGE.min;
      hi = DEFAULT_NUMERIC_RANGE.max;
    }
    // Ease range changes so lines do not jump when the extent changes.
    if (!this.yRange) this.yRange = { min: lo, max: hi };
    else {
      this.yRange.min += (lo - this.yRange.min) * 0.2;
      this.yRange.max += (hi - this.yRange.max) * 0.2;
    }
    const yMin = this.yRange.min;
    const yMax = this.yRange.max;
    const x = (t: number) => padL + ((t - left) / config.windowSec) * plotW;
    const y = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

    ctx.font = `10px ${this.colors.font}`;
    ctx.textBaseline = "middle";

    // Threshold bands under everything else.
    const levels = config.thresholds.levels;
    const bandsOn = config.thresholdDisplay === "bands" && levels.length > 0;
    if (bandsOn) {
      ctx.globalAlpha = 0.1;
      for (const band of thresholdBands(config.thresholds, {
        min: yMin,
        max: yMax,
      })) {
        ctx.fillStyle = band.color;
        ctx.fillRect(padL, y(band.to), plotW, y(band.from) - y(band.to));
      }
      ctx.globalAlpha = 1;
    }

    if (config.showGrid) {
      ctx.strokeStyle = this.colors.grid;
      ctx.lineWidth = 1;
      ctx.fillStyle = this.colors.text;
      ctx.textAlign = "left";
      for (const tick of niceTicks(yMin, yMax, compact ? 2 : 4)) {
        const ty = Math.round(y(tick)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padL, ty);
        ctx.lineTo(padL + plotW, ty);
        ctx.stroke();
        if (showAxes)
          ctx.fillText(String(Number(tick.toFixed(6))), padL + plotW + 6, ty);
      }
      if (padB > 4) {
        const step = timeTickStep(config.windowSec);
        for (let s = 0; s <= config.windowSec; s += step) {
          const tx =
            Math.round(padL + plotW - (s / config.windowSec) * plotW) + 0.5;
          ctx.beginPath();
          ctx.moveTo(tx, padT);
          ctx.lineTo(tx, padT + plotH);
          ctx.stroke();
          ctx.textAlign =
            s === 0 ? "right" : s + step > config.windowSec ? "left" : "center";
          ctx.fillText(s === 0 ? "now" : `-${s}s`, tx, padT + plotH + 10);
        }
      }
    }

    // Threshold lines with their labels.
    if (levels.length > 0) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = this.colors.text;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1;
      ctx.textAlign = "right";
      ctx.fillStyle = this.colors.text;
      for (const level of levels) {
        if (level.value < yMin || level.value > yMax) continue;
        const ly = Math.round(y(level.value)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padL, ly);
        ctx.lineTo(padL + plotW, ly);
        ctx.stroke();
        if (!compact) {
          const label = level.label
            ? `${level.label} ≤ ${level.value}`
            : `≤ ${level.value}`;
          ctx.fillText(label, padL + plotW - 4, ly + 9);
        }
      }
      ctx.restore();
    }

    // Lines.
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT - 4, plotW, plotH + 8);
    ctx.clip();
    const columnSec = config.windowSec / plotW;
    const highlighted = compact ? null : this.highlighted;
    const ordered = [...visible].sort(
      (a, b) =>
        Number(a.tag.id === highlighted) - Number(b.tag.id === highlighted),
    );
    const fill = visible.length === 1 && config.fillArea && !bandsOn;
    for (const entry of ordered) {
      const latest = entry.buffer.latest;
      if (!latest) continue;
      const raw: TrendPoint[] = reduceToColumns(
        entry.buffer.points(),
        columnSec,
      );
      raw.push([now, latest.v]);
      const pts = raw.map(([t, v]) => [x(t), y(v)] as const);
      const style: LineStyle = isBoolean(entry.tag) ? "step" : config.lineStyle;
      const tracePath = () => {
        ctx.moveTo(pts[0][0], pts[0][1]);
        if (style === "step") {
          for (let i = 1; i < pts.length; i += 1) {
            ctx.lineTo(pts[i][0], pts[i - 1][1]);
            ctx.lineTo(pts[i][0], pts[i][1]);
          }
        } else if (style === "smooth" && pts.length > 2) {
          for (const seg of monotoneSegments(pts)) {
            ctx.bezierCurveTo(seg.c1x, seg.c1y, seg.c2x, seg.c2y, seg.x, seg.y);
          }
        } else {
          for (let i = 1; i < pts.length; i += 1)
            ctx.lineTo(pts[i][0], pts[i][1]);
        }
      };
      const dim = highlighted !== null && highlighted !== entry.tag.id;
      if (fill) {
        const gradient = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        gradient.addColorStop(0, `${entry.color}48`);
        gradient.addColorStop(1, `${entry.color}00`);
        ctx.beginPath();
        tracePath();
        ctx.lineTo(pts[pts.length - 1][0], padT + plotH);
        ctx.lineTo(pts[0][0], padT + plotH);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();
      }
      ctx.globalAlpha = dim ? 0.18 : 1;
      ctx.strokeStyle = entry.color;
      ctx.lineWidth = config.lineWidth + (highlighted === entry.tag.id ? 1 : 0);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      tracePath();
      ctx.stroke();
      if (config.showPoints && entry.buffer.length < 600) {
        ctx.fillStyle = entry.color;
        for (const slot of entry.buffer.items) {
          ctx.beginPath();
          ctx.arc(x(slot.t), y(slot.v), 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    this.drawHover(ctx, visible, {
      left,
      padL,
      padT,
      plotW,
      plotH,
      x,
      y,
      now,
      width,
      height,
    });
  }

  private drawHover(
    ctx: CanvasRenderingContext2D,
    visible: Series[],
    g: {
      left: number;
      padL: number;
      padT: number;
      plotW: number;
      plotH: number;
      x: (t: number) => number;
      y: (v: number) => number;
      now: number;
      width: number;
      height: number;
    },
  ): void {
    const config = this.config!;
    const hoverX = this.hoverX;
    if (hoverX === null || hoverX < g.padL || hoverX > g.padL + g.plotW) {
      this.tip.hidden = true;
      return;
    }
    const t = g.left + ((hoverX - g.padL) / g.plotW) * config.windowSec;
    const rows = visible
      .map((entry) => ({ entry, value: entry.buffer.valueAt(t) }))
      .filter(
        (row): row is { entry: Series; value: number } =>
          row.value !== undefined,
      );
    if (rows.length === 0) {
      this.tip.hidden = true;
      return;
    }
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = this.colors.text;
    ctx.beginPath();
    ctx.moveTo(Math.round(hoverX) + 0.5, g.padT);
    ctx.lineTo(Math.round(hoverX) + 0.5, g.padT + g.plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const row of rows) {
      ctx.beginPath();
      ctx.arc(hoverX, g.y(row.value), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = row.entry.color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.colors.surface;
      ctx.stroke();
    }
    ctx.restore();

    this.tip.innerHTML =
      `<div class="trend-tip-time">${(g.now - t).toFixed(1)} s ago</div>` +
      rows
        .map(
          ({ entry, value }) =>
            `<div class="trend-tip-row"><i class="trend-swatch" style="background:${escapeHtml(entry.color)}"></i><span>${escapeHtml(shortName(entry.tag))}</span><b>${escapeHtml(this.formatValue(entry, value))}${entry.tag.unit ? ` ${escapeHtml(String(entry.tag.unit))}` : ""}</b></div>`,
        )
        .join("");
    this.tip.hidden = false;
    const tipW = this.tip.offsetWidth;
    const tipH = this.tip.offsetHeight;
    const leftPx =
      hoverX + 12 + tipW > g.width
        ? Math.max(0, hoverX - 12 - tipW)
        : hoverX + 12;
    this.tip.style.left = `${leftPx}px`;
    this.tip.style.top = `${Math.max(0, Math.min(g.height - tipH, g.padT))}px`;
  }
}

export const trendWidget = declareInternalCustomElementWidget({
  manifest: {
    type: PlantAssetKind.TREND,
    displayName: "Trend",
    version: "1.0.0",
    apiVersion: "1",
    primaryBindingKey: BINDING_KEY,
    bindings: [
      {
        key: BINDING_KEY,
        label: "Variables",
        access: "read",
        dataTypes: [
          "VAR_DATA_TYPE_INTEGER",
          "VAR_DATA_TYPE_FLOAT",
          "VAR_DATA_TYPE_BOOLEAN",
        ],
        required: true,
        multiple: true,
        maxItems: MAX_TREND_VARIABLES,
      },
    ],
    configSchema: [
      {
        key: "windowSec",
        label: "Window (s)",
        type: "number",
        min: MIN_WINDOW_SEC,
        max: MAX_WINDOW_SEC,
        step: 5,
        description:
          "How far back the chart shows. Values are kept in the browser only, so the chart starts empty when the view opens.",
      },
      {
        key: "lineStyle",
        label: "Line Style",
        type: "select",
        options: [
          { value: "smooth", label: "Smooth" },
          { value: "linear", label: "Linear" },
          { value: "step", label: "Step" },
        ],
        description:
          "Smooth never overshoots the received values. Boolean variables always use Step.",
      },
      {
        key: "primaryColor",
        label: "Primary Color",
        type: "color",
        description:
          "Color of the first variable. The others follow a fixed palette in order.",
      },
      {
        key: "lineWidth",
        label: "Line Width (px)",
        type: "number",
        min: 1,
        max: 5,
        step: 0.5,
      },
      {
        key: "fillArea",
        label: "Fill Area (single variable)",
        type: "boolean",
      },
      {
        key: "showPoints",
        label: "Show Points",
        type: "boolean",
      },
      {
        key: "thresholds",
        label: "Reference Lines",
        type: "thresholds",
        maxItems: MAX_THRESHOLDS,
        description:
          "Dashed line at each threshold. With bands, values <= a threshold use its color and values above the highest use the default.",
      },
      {
        key: "thresholdDisplay",
        label: "Reference Display",
        type: "select",
        options: [
          { value: "bands", label: "Lines + bands" },
          { value: "lines", label: "Lines only" },
        ],
        description: "Bands turn off Fill Area.",
      },
      {
        key: "yScale",
        label: "Y Scale",
        type: "select",
        options: [
          { value: "auto", label: "Auto (fit visible data)" },
          { value: "variables", label: "Variables range (min/max)" },
        ],
        description:
          "Variables range uses the lowest min and highest max of the bound variables; one without min/max counts as 0-100, a boolean as 0-1.",
      },
      {
        key: "showGrid",
        label: "Show Grid & Axes",
        type: "boolean",
      },
      {
        key: "showLegend",
        label: "Show Legend",
        type: "boolean",
      },
      DECIMAL_PLACES_FIELD,
    ],
    defaultConfig: {
      windowSec: DEFAULT_WINDOW_SEC,
      lineStyle: "smooth",
      primaryColor: DEFAULT_PRIMARY_COLOR,
      lineWidth: 2,
      fillArea: true,
      showPoints: false,
      thresholds: EMPTY_THRESHOLDS,
      thresholdDisplay: "bands",
      yScale: "auto",
      showGrid: true,
      showLegend: true,
      ...DECIMAL_PLACES_DEFAULT_CONFIG,
      decimalPlaces: 1,
    },
    capabilities: {
      keepAspectRatio: false,
      minWidth: 220,
      minHeight: 130,
    },
  },
  tagName: "lirays-widget-trend",
  styles,
  mount: (context) => new TrendController(context),
});
