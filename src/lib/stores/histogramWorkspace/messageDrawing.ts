import { clone, parse } from "jsroot";

type HistogramMessageObject = { kind: string; value: unknown; targetPad?: string };

/** Only the drawing values and selection needed from the host viewport. */
export interface HistogramMessagePad {
  id: string;
  activeTabId?: string;
  tabs: readonly {
    id: string;
    objects: readonly HistogramMessageObject[];
  }[];
}

export function histogramTargetPad(value: unknown, fallback = "pad1") {
  return typeof value === "string" && value.trim() !== "" ? value : fallback;
}

/** Project the host's tabs onto the pads the room addressed in the scene. */
export function getHistogramScenePads(
  viewport: readonly HistogramMessagePad[],
  activeViewportPadId?: string,
  defaultPad = "pad1",
): HistogramMessagePad[] {
  type Tab = { id: string; objects: HistogramMessageObject[] };
  const scenePads = new Map<string, { id: string; activeTabId?: string; tabs: Tab[] }>();
  for (const hostPad of viewport) {
    const active = hostPad.tabs.find((tab) => tab.id === hostPad.activeTabId) ?? hostPad.tabs[0];
    for (const tab of hostPad.tabs) {
      const byTarget = new Map<string, Tab>();
      for (const object of tab.objects) {
        if (object.kind !== "jsroot") continue;
        const id =
          object.targetPad === undefined
            ? hostPad.id
            : histogramTargetPad(object.targetPad, defaultPad);
        const selected = byTarget.get(id);
        if (selected) {
          selected.objects.push(object);
          continue;
        }
        const pad = scenePads.get(id) ?? { id, tabs: [] };
        const sceneTab = { id: String(pad.tabs.length), objects: [object] };
        pad.tabs.push(sceneTab);
        if (
          tab === active &&
          (pad.activeTabId === undefined || hostPad.id === activeViewportPadId)
        ) {
          pad.activeTabId = sceneTab.id;
        }
        byTarget.set(id, sceneTab);
        scenePads.set(id, pad);
      }
    }
  }
  return [...scenePads.values()];
}

type RecordValue = Record<string, unknown>;

export function asRecord(value: unknown): RecordValue | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as RecordValue;
  }
}

function rootValue(value: unknown): RecordValue | undefined {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }

  return asRecord(value);
}

export interface MessageDrawing {
  nested?: RecordValue;
  generation?: number;
  content?: string;
  errors: boolean;
}

function readDrawing(root: RecordValue | undefined): MessageDrawing | undefined {
  if (!root) return;
  return {
    nested: asRecord(root.nested),
    generation: typeof root.generation === "number" ? root.generation : undefined,
    content: typeof root.content === "string" ? root.content : undefined,
    errors: root.errors === true,
  };
}

export function readMessageValue(value: unknown) {
  const object = rootValue(value);
  const list = object?._typename === "TList" ? object : undefined;
  const root = list ? asRecord(Array.isArray(list.arr) ? list.arr[0] : undefined) : object;
  const metadata = readDrawing(root);
  const rootType = typeof root?._typename === "string" ? root._typename : "";
  const drawing =
    metadata?.nested || metadata?.generation !== undefined || isHistogramType(rootType)
      ? metadata
      : undefined;
  return { root, list, rootType, drawing };
}

export interface MessageTree {
  generation: number;
  nested: RecordValue;
}

export function interpretMessagePad(
  pad: HistogramMessagePad | undefined,
  kept: MessageTree | undefined,
  readValue = readMessageValue,
) {
  const tabs = pad?.tabs ?? [];
  const active = tabs.find((tab) => tab.id === pad?.activeTabId) ?? tabs[0];
  const activeValue = active?.objects.find((object) => object.kind === "jsroot")?.value;
  const activeDrawing = readValue(activeValue);
  const drawings = [...tabs]
    .reverse()
    .flatMap((tab) => tab.objects)
    .filter((object) => object.kind === "jsroot")
    .map(({ value }) => ({
      value,
      drawing: (value === activeValue ? activeDrawing : readValue(value)).drawing,
    }));
  const entry =
    drawings.find(({ drawing }) => drawing?.generation !== undefined) ??
    drawings.find(({ drawing }) => drawing?.nested !== undefined);
  const drawing = entry?.drawing;
  const recovered = drawing && kept?.generation === drawing.generation ? kept?.nested : undefined;
  const nested = recovered ?? drawing?.nested;
  const tree =
    drawing && nested ? { ...drawing, nested, value: recovered ?? entry?.value } : undefined;
  const { root, list, rootType } = activeDrawing;
  return { activeValue, root, list, rootType, tree, nested: isNestedDrawing(tree?.nested) };
}

export function isHistogramType(rootType: string) {
  return /^TH[123]\w*$|^TProfile\w*$/.test(rootType);
}

export function copyHistogramRoot(value: RecordValue) {
  try {
    return structuredClone(value);
  } catch {
    // JSROOT may already have attached methods to an object supplied by a caller.
    return clone(value, undefined, true);
  }
}

export function unwrapHistogramList(list: RecordValue) {
  try {
    // Reference indices in ROOT JSON are relative to the complete TList.
    return asRecord(parse(copyHistogramRoot(list))?.arr?.[0]);
  } catch {
    return undefined;
  }
}

export function isNestedDrawing(nested: RecordValue | undefined) {
  return nested?.children != null || nested?.fArrays != null;
}

export function treeLevels(node: RecordValue | undefined): number {
  if (!node) return 0;
  const content = asRecord(node.children)?.content;
  if (!Array.isArray(content)) return 1;
  return content.reduce((depth, child) => Math.max(depth, 1 + treeLevels(asRecord(child))), 1);
}
