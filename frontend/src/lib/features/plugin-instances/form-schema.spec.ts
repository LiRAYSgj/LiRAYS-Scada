import { describe, expect, it } from "vitest";
import {
  buildConfigPatch,
  createFormValues,
  formValuesToConfig,
  isFieldVisible,
  isVisibleFieldPath,
  validateFormValues,
  valueAtPath,
} from "./form-schema";
import type { FormField } from "./types";

const periodic = ["sine", "square", "ramp"];

const simulatorFields: FormField[] = [
  {
    key: "interval_ms",
    label: "Interval",
    type: "number",
    integer: true,
    min: 1,
    required: true,
    default: 1000,
  },
  {
    key: "variables",
    label: "Variables",
    type: "list",
    required: true,
    min_items: 1,
    fields: [
      { key: "path", label: "Path", type: "tag", required: true },
      {
        key: "waveform",
        label: "Waveform",
        type: "select",
        required: true,
        default: "random",
        options: [
          { value: "random", label: "Random" },
          { value: "sine", label: "Sine" },
        ],
      },
      {
        key: "period_ms",
        label: "Period",
        type: "number",
        integer: true,
        min: 1,
        required: true,
        default: 10000,
        visible_when: { field: "waveform", one_of: periodic },
      },
      {
        key: "decimal_places",
        label: "Decimals",
        type: "number",
        integer: true,
        min: 0,
        max: 15,
      },
    ],
  },
];

const outboundFields: FormField[] = [
  { key: "variables", label: "Variables", type: "tag_list", required: true },
  {
    key: "mode",
    label: "Mode",
    type: "group",
    fields: [
      {
        key: "type",
        label: "Type",
        type: "select",
        required: true,
        default: "subscription",
        options: [
          { value: "subscription", label: "On change" },
          { value: "polling", label: "Polling" },
        ],
      },
      {
        key: "interval_ms",
        label: "Interval",
        type: "number",
        required: true,
        default: 1000,
        visible_when: { field: "type", one_of: ["polling"] },
      },
    ],
  },
  {
    key: "target",
    label: "Target",
    type: "group",
    required: true,
    fields: [
      { key: "host", label: "Host", type: "text", required: true },
      { key: "password", label: "Password", type: "secret", required: true },
    ],
  },
];

const triggerGroup = (
  key: string,
  enabled: boolean,
  interval: string,
): FormField => ({
  key,
  label: key,
  type: "group",
  fields: [
    { key: "enabled", label: "Enabled", type: "boolean", default: enabled },
    {
      key: interval,
      label: "Interval",
      type: "number",
      integer: true,
      min: 100,
      required: true,
      default: 500,
      visible_when: { field: "enabled", one_of: [true] },
    },
  ],
});

const processorFields: FormField[] = [
  {
    key: "inputs",
    label: "Inputs",
    type: "group",
    required: true,
    fields: [
      {
        key: "values",
        label: "Values",
        type: "tag_list",
        required: true,
        folder_drop: "expand",
        accepts: ["float", "integer"],
      },
    ],
  },
  {
    key: "outputs",
    label: "Outputs",
    type: "group",
    required: true,
    fields: [
      {
        key: "result",
        label: "Result",
        type: "tag",
        required: true,
        accepts: ["float"],
      },
    ],
  },
  { key: "params", label: "Params", type: "group", required: true, fields: [] },
  {
    key: "trigger",
    label: "Trigger",
    type: "group",
    required: true,
    fields: [
      triggerGroup("on_change", true, "min_interval_ms"),
      triggerGroup("periodic", false, "interval_ms"),
    ],
  },
];

describe("plugin form schema", () => {
  it("creates defaults and overlays stored values", () => {
    expect(createFormValues(simulatorFields)).toEqual({
      interval_ms: 1000,
      variables: [],
    });
    const values = createFormValues(simulatorFields, {
      variables: [{ path: "/a", waveform: "sine", period_ms: 500 }],
    });
    expect(values.variables).toEqual([
      {
        path: "/a",
        waveform: "sine",
        period_ms: 500,
        decimal_places: undefined,
      },
    ]);
  });

  it("evaluates visibility against sibling values", () => {
    const period = simulatorFields[1].fields![2];
    expect(isFieldVisible(period, { waveform: "random" })).toBe(false);
    expect(isFieldVisible(period, { waveform: "sine" })).toBe(true);
  });

  it("drops hidden and empty fields from the submitted configuration", () => {
    const values = createFormValues(outboundFields);
    values.variables = ["/plant/**", " "];
    (values.target as Record<string, unknown>).host = "127.0.0.1";
    expect(formValuesToConfig(outboundFields, values)).toEqual({
      variables: ["/plant/**"],
      mode: { type: "subscription" },
      target: { host: "127.0.0.1" },
    });

    const simulator = createFormValues(simulatorFields, {
      variables: [{ path: " /a ", waveform: "random" }],
    });
    expect(formValuesToConfig(simulatorFields, simulator)).toEqual({
      interval_ms: 1000,
      variables: [{ path: "/a", waveform: "random" }],
    });
  });

  it("validates required, ranges and nested list items with dotted paths", () => {
    const values = createFormValues(simulatorFields);
    expect(validateFormValues(simulatorFields, values)).toEqual({
      variables: "Add at least one entry",
    });

    values.interval_ms = 0.5;
    values.variables = [
      { path: "", waveform: "sine", period_ms: null, decimal_places: 20 },
    ];
    const errors = validateFormValues(simulatorFields, values);
    expect(errors.interval_ms).toBe("Must be a whole number");
    expect(errors["variables.0.path"]).toBe("Required");
    expect(errors["variables.0.period_ms"]).toBe("Required");
    expect(errors["variables.0.decimal_places"]).toBe("Must be at most 15");
  });

  it("rejects relative paths and empty segments in tag fields", () => {
    const simulator = createFormValues(simulatorFields, {
      variables: [{ path: " /plant/a ", waveform: "random" }],
    });
    expect(validateFormValues(simulatorFields, simulator)).toEqual({});
    for (const path of ["plant/a", "/plant//a", "/plant/", "/"]) {
      (simulator.variables as Record<string, unknown>[])[0].path = path;
      expect(
        validateFormValues(simulatorFields, simulator)["variables.0.path"],
      ).toMatch(/^Must be an absolute path/);
    }

    const outbound = createFormValues(outboundFields, {
      variables: ["/plant/**", " "],
      target: { host: "h", password: "p" },
    });
    expect(
      validateFormValues(outboundFields, outbound, { keepEmptySecrets: true }),
    ).toEqual({});
    outbound.variables = ["/plant/**", "plant/*"];
    expect(
      validateFormValues(outboundFields, outbound, { keepEmptySecrets: true })
        .variables,
    ).toBe("Must be an absolute path such as /plant/temperature: plant/*");
  });

  it("resolves server error paths to visible fields and their values", () => {
    const values = createFormValues(simulatorFields, {
      variables: [
        { path: "/a", waveform: "random" },
        { path: "/b", waveform: "sine", period_ms: 500 },
      ],
    });
    expect(isVisibleFieldPath(simulatorFields, values, "interval_ms")).toBe(
      true,
    );
    expect(
      isVisibleFieldPath(simulatorFields, values, "variables.1.period_ms"),
    ).toBe(true);
    expect(valueAtPath(values, "variables.1.period_ms")).toBe(500);
    // Hidden by the random waveform, missing, or not a field path at all.
    for (const path of [
      "variables.0.period_ms",
      "variables.5.path",
      "variables.x.path",
      "variables.0",
      "unknown",
    ]) {
      expect(isVisibleFieldPath(simulatorFields, values, path)).toBe(false);
    }
    expect(valueAtPath(values, "variables.5.path")).toBeUndefined();

    const outbound = createFormValues(outboundFields, {
      target: { host: "h" },
    });
    expect(isVisibleFieldPath(outboundFields, outbound, "target.host")).toBe(
      true,
    );
    expect(valueAtPath(outbound, "target.host")).toBe("h");
  });

  it("only lets empty secrets through when editing", () => {
    const values = createFormValues(outboundFields, {
      variables: ["/a"],
      target: { host: "h", password: "ignored" },
    });
    expect((values.target as Record<string, unknown>).password).toBe("");
    expect(validateFormValues(outboundFields, values)["target.password"]).toBe(
      "Required",
    );
    expect(
      validateFormValues(outboundFields, values, { keepEmptySecrets: true }),
    ).toEqual({});
    expect(formValuesToConfig(outboundFields, values).target).toEqual({
      host: "h",
    });
  });

  it("sends null for removed keys and replaces arrays", () => {
    const previous = {
      interval_ms: 1000,
      mode: { type: "polling", interval_ms: 500 },
      variables: ["/a", "/b"],
      legacy: true,
    };
    const next = {
      interval_ms: 1000,
      mode: { type: "subscription" },
      variables: ["/a"],
    };
    expect(buildConfigPatch(previous, next)).toEqual({
      interval_ms: 1000,
      mode: { type: "subscription", interval_ms: null },
      variables: ["/a"],
      legacy: null,
    });
  });

  it("round-trips raw JSON fields", () => {
    const fields: FormField[] = [
      { key: "target", label: "Target", type: "json", default: {} },
    ];
    const values = createFormValues(fields, { target: { a: 1 } });
    expect(values.target).toBe('{\n  "a": 1\n}');
    expect(formValuesToConfig(fields, values)).toEqual({ target: { a: 1 } });
    values.target = "[1]";
    expect(validateFormValues(fields, values)).toEqual({
      target: "Must be a JSON object",
    });
  });

  it("shows trigger intervals only while enabled and enforces their minimum", () => {
    const values = createFormValues(processorFields);
    (values.inputs as Record<string, unknown>).values = ["/a", "/b"];
    (values.outputs as Record<string, unknown>).result = "/avg";
    expect(formValuesToConfig(processorFields, values)).toEqual({
      inputs: { values: ["/a", "/b"] },
      outputs: { result: "/avg" },
      params: {},
      trigger: {
        on_change: { enabled: true, min_interval_ms: 500 },
        periodic: { enabled: false },
      },
    });

    const trigger = values.trigger as Record<string, Record<string, unknown>>;
    trigger.on_change.min_interval_ms = 50;
    trigger.periodic.interval_ms = 20;
    expect(validateFormValues(processorFields, values)).toEqual({
      "trigger.on_change.min_interval_ms": "Must be at least 100",
    });
  });
});
