import { PlantAssetKind } from "$lib/features/graph/assets/types";
import type { TagScalarValue } from "$lib/core/ws/types";
import {
  declareInternalCustomElementWidget,
  getBindingNumericRange,
  getBindingValue,
  renderTemplate,
  toSignedRatioInRange,
  type NumericRange,
} from "$lib/scada/plugins/internal-widgets/runtime/widget-runtime";
import template from "./fan.widget.html?raw";
import styles from "./fan.widget.css?raw";

/** Used when the bound variable has no min/max: -100..100 % (sign = direction). */
export const FAN_DEFAULT_RANGE: Readonly<NumericRange> = {
  min: -100,
  max: 100,
};

const MIN_SPIN_DURATION_SECONDS = 0.45;
const MAX_SPIN_DURATION_SECONDS = 2.8;

export function resolveFanSpin(
  value: TagScalarValue | undefined,
  range: NumericRange,
): { spinClass: string; durationSeconds: number } {
  const ratio = toSignedRatioInRange(value, range);
  const durationSeconds =
    MAX_SPIN_DURATION_SECONDS -
    (MAX_SPIN_DURATION_SECONDS - MIN_SPIN_DURATION_SECONDS) * Math.abs(ratio);
  const spinClass = ratio > 0 ? "spin-ccw" : ratio < 0 ? "spin-cw" : "";
  return { spinClass, durationSeconds };
}

export const fanWidget = declareInternalCustomElementWidget({
  manifest: {
    type: PlantAssetKind.FAN,
    displayName: "Fan",
    version: "1.0.0",
    apiVersion: "1",
    primaryBindingKey: "speed",
    bindings: [
      {
        key: "speed",
        label: "Speed",
        access: "read",
        dataTypes: ["VAR_DATA_TYPE_INTEGER", "VAR_DATA_TYPE_FLOAT"],
      },
    ],
    capabilities: {
      titleOverlaysBody: true,
      keepAspectRatio: true,
      minWidth: 120,
      minHeight: 120,
    },
  },
  tagName: "lirays-widget-fan",
  styles,
  render: (data) => {
    const range = getBindingNumericRange(data, "speed", FAN_DEFAULT_RANGE);
    const { spinClass, durationSeconds } = resolveFanSpin(
      getBindingValue(data, "speed") ?? data.liveValue,
      range,
    );

    return {
      bodyHtml: renderTemplate(template, {
        spin_class: spinClass,
        spin_duration: `${durationSeconds.toFixed(3)}s`,
      }),
    };
  },
});
