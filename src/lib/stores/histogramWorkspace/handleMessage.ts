import { configSubjectGet, histogramSubjectGet } from "@ndmspc/ndmvr-core";
import { getCorePadState, publishHistogram, publishPadState } from "./coreAdapter.ts";
import {
  asRecord,
  copyHistogramRoot,
  getHistogramScenePads,
  histogramTargetPad,
  interpretMessagePad,
  isHistogramType,
  readMessageValue,
  treeLevels,
  unwrapHistogramList,
  type HistogramMessagePad,
  type MessageDrawing,
  type MessageTree,
} from "./messageDrawing.ts";
import type { HistogramData } from "./state.ts";

export interface HistogramDrawingOptions {
  /** Room identity for the tree cache. */
  source?: object;
  scope?: string;
  /** Target for a local drawing, or fallback for a room envelope that leaves the pad empty. */
  padId?: string;
  renderer?: "ndmvr" | "jsroot";
  defaultRenderer?: "ndmvr" | "jsroot";
  sizeGrowth?: "cubic" | "linear";
  frameScale?: "structure" | "values";
  idCellScale?: "normal" | "same";
}

export interface HistogramMessageContext extends HistogramDrawingOptions {
  /** The current host pads after dispatch. Pass null to receive frames without drawing. */
  viewport?: readonly HistogramMessagePad[] | null;
}

type PadTrees = Map<string, MessageTree>;
type PadUpdate = { source: object | undefined; promise: Promise<void> };

const defaultSource = {};
const treesBySource = new WeakMap<object, Map<string, PadTrees>>();
const pending = new Map<string, PadUpdate>();
const published = new WeakMap<object, WeakMap<HistogramData, { scope: string; value: unknown }>>();

interface DrawingEnvelope {
  padId: string;
  value: unknown;
  drawing: MessageDrawing;
}

function readEnvelopes(list: unknown, defaultPad: string, readValue: typeof readMessageValue) {
  const drawings: DrawingEnvelope[] = [];
  for (const item of Array.isArray(list) ? list : [list]) {
    const envelope = asRecord(item);
    if (envelope?.kind !== "jsroot") continue;
    const { drawing } = readValue(envelope.value);
    if (!drawing) continue;
    drawings.push({
      padId: histogramTargetPad(envelope.pad, defaultPad),
      value: envelope.value,
      drawing,
    });
  }
  return drawings;
}

function hasValue(pad: HistogramMessagePad, value: unknown) {
  return pad.tabs.some((tab) =>
    tab.objects.some((object) => object.kind === "jsroot" && object.value === value),
  );
}

function keepTrees(entries: DrawingEnvelope[], previous: PadTrees | undefined, trees: PadTrees) {
  for (const { padId, drawing } of entries) {
    const { generation, nested } = drawing;
    if (generation === undefined) continue;
    const kept = trees.get(padId) ?? previous?.get(padId);
    if (kept?.generation === generation) trees.set(padId, kept);
    else if (nested) trees.set(padId, { generation, nested });
  }
}

/** Forward a decoded room frame. Only supported drawings are applied to the scene. */
export async function handleMessage(
  message: unknown,
  context: HistogramMessageContext = {},
): Promise<void> {
  const payload = asRecord(asRecord(message)?.payload);
  if (!payload) return;

  const parsedText = new Map<string, ReturnType<typeof readMessageValue>>();
  function readValue(value: unknown) {
    if (typeof value !== "string") return readMessageValue(value);
    let drawing = parsedText.get(value);
    if (!drawing) {
      drawing = readMessageValue(value);
      parsedText.set(value, drawing);
    }
    return drawing;
  }

  const { source = defaultSource, viewport } = context;
  const defaultPad = histogramTargetPad(context.padId);
  const snapshot = asRecord(payload.pads);
  const delta = readEnvelopes(payload.pad, defaultPad, readValue);
  if (!snapshot && delta.length === 0) return;

  const previous = treesBySource.get(source);
  const snapshots = new Map<string, DrawingEnvelope[]>();
  for (const [scope, list] of Object.entries(snapshot ?? {})) {
    if (Array.isArray(list)) snapshots.set(scope, readEnvelopes(list, defaultPad, readValue));
  }

  const workspaceGroup = asRecord(asRecord(payload.workspace)?.schema)?.group;
  const frameScope = [payload.session, payload.group, workspaceGroup].find(
    (value): value is string => typeof value === "string" && value !== "",
  );
  const snapshotScopes = [...snapshots]
    .filter(([, entries]) => entries.length > 0)
    .map(([scope]) => scope);
  const scope =
    context.scope ??
    frameScope ??
    (snapshotScopes.length === 1 ? snapshotScopes[0] : undefined) ??
    (previous?.size === 1 ? previous.keys().next().value : undefined) ??
    "";
  const deltaScope = frameScope ?? scope;

  const trees = snapshot ? new Map<string, PadTrees>() : (previous ?? new Map<string, PadTrees>());
  function keep(name: string, entries: DrawingEnvelope[], kept?: PadTrees) {
    const next = trees.get(name) ?? new Map<string, MessageTree>();
    keepTrees(entries, kept, next);
    if (next.size !== 0) trees.set(name, next);
  }
  for (const [scope, entries] of snapshots) keep(scope, entries, previous?.get(scope));
  if (delta.length !== 0) keep(deltaScope, delta);
  treesBySource.set(source, trees);

  if (viewport === null) return;
  const activeDelta = deltaScope === scope ? delta : [];
  const byPad = new Map<string, DrawingEnvelope[]>();
  for (const entry of [...(snapshots.get(scope) ?? []), ...activeDelta]) {
    const entries = byPad.get(entry.padId) ?? [];
    entries.push(entry);
    byPad.set(entry.padId, entries);
  }

  const updates = snapshot ? clearAbsentPads(source, new Set(byPad.keys())) : [];
  for (const [padId, entries] of byPad) {
    const first = activeDelta.find((entry) => entry.padId === padId) ?? entries[0];
    const hostPad = viewport?.find((pad) => hasValue(pad, first.value));
    const visible =
      hostPad &&
      getHistogramScenePads([hostPad], hostPad.id, defaultPad).find((pad) => pad.id === padId);
    // Retain the host's selected tab when it shows the batch. Otherwise use the first drawing.
    const pad = visible ?? {
      id: padId,
      activeTabId: String(entries.indexOf(first)),
      tabs: entries.map(({ value }, index) => ({
        id: String(index),
        objects: [{ kind: "jsroot", value }],
      })),
    };
    updates.push(drawPad(pad, { ...context, scope, padId }, true, readValue));
  }
  await Promise.all(updates);
}

/** Interpret the selected pad for scene controls and export. */
export function readHistogramPad(
  pad: HistogramMessagePad | undefined,
  options: Pick<HistogramDrawingOptions, "source" | "scope"> = {},
) {
  return readPad(pad, options);
}

function readPad(
  pad: HistogramMessagePad | undefined,
  { source = defaultSource, scope = "" }: Pick<HistogramDrawingOptions, "source" | "scope">,
  readValue?: typeof readMessageValue,
) {
  const trees = treesBySource.get(source)?.get(scope);
  return interpretMessagePad(pad, pad ? trees?.get(pad.id) : undefined, readValue);
}

/** Redraw after a local pad, tab, or renderer change. */
export function showHistogramPad(
  pad: HistogramMessagePad | undefined,
  options: HistogramDrawingOptions = {},
) {
  return drawPad(pad, options, false);
}

/** Reconcile the room's scene with the pads selected in its viewport. */
export async function showHistogramPads(
  pads: readonly HistogramMessagePad[],
  options: HistogramDrawingOptions = {},
) {
  const updates = clearAbsentPads(
    options.source ?? defaultSource,
    new Set(pads.map(({ id }) => id)),
  );
  for (const pad of pads) {
    updates.push(showHistogramPad(pad, { ...options, padId: pad.id }));
  }
  await Promise.all(updates);
}

function clearAbsentPads(source: object, keep: ReadonlySet<string>) {
  const configured = configSubjectGet().getHistogramPadIds();
  const updates: Promise<void>[] = [];
  for (const id of new Set([...configured, ...pending.keys()])) {
    if (keep.has(id)) continue;
    const update = pending.get(id);
    const current = update ? undefined : currentHistogram(id);
    if (update?.source === source || (current && published.get(source)?.has(current))) {
      updates.push(clearHistogramPad(id, source));
    }
  }
  return updates;
}

/** Unmount the scene pad. The next drawing registers it again. */
export function clearHistogramPad(padId: string, source?: object) {
  return queuePadUpdate(padId, source, () => {
    const current = currentHistogram(padId);
    if (!current || (source && !published.get(source)?.has(current))) return;
    const config = configSubjectGet();
    const pads: { id: string }[] = config.getValue().config.environment.histogramPads;
    const remaining = pads.filter((pad) => pad.id !== padId);
    if (remaining.length !== pads.length) {
      config.next({ config: { environment: { histogramPads: remaining } } });
    }
  });
}

function currentHistogram(padId: string) {
  // ReplaySubject supplies the last object synchronously, including when the scene is closed.
  let histogram: HistogramData | undefined;
  histogramSubjectGet()
    .getStream(padId)
    .subscribe((value: HistogramData) => {
      histogram = value;
    })
    .unsubscribe();
  return histogram;
}

function queuePadUpdate(
  padId: string,
  source: object | undefined,
  run: (isLatest: () => boolean) => void | Promise<void>,
) {
  // Core preprocesses asynchronously. Finish an in-flight publish before the next
  // one, while letting draws skip work superseded by a frame or local selection.
  const isLatest = () => pending.get(padId) === update;
  const update: PadUpdate = {
    source,
    promise: (pending.get(padId)?.promise ?? Promise.resolve())
      .catch(() => {})
      .then(() => run(isLatest)),
  };
  pending.set(padId, update);
  return update.promise.finally(() => {
    if (isLatest()) pending.delete(padId);
  });
}

function drawPad(
  pad: HistogramMessagePad | undefined,
  options: HistogramDrawingOptions,
  fromMessage: boolean,
  readValue?: typeof readMessageValue,
) {
  const { source = defaultSource, scope = "", padId = pad?.id ?? "pad1" } = options;
  const drawing = readPad(pad, options, readValue);
  const renderer =
    options.renderer ?? (drawing.nested ? "ndmvr" : (options.defaultRenderer ?? "jsroot"));
  const tree = renderer === "ndmvr" ? drawing.tree : undefined;
  const value = tree?.value ?? drawing.activeValue;

  return queuePadUpdate(padId, source, async (isLatest) => {
    if (!isLatest() || (!tree && !isHistogramType(drawing.rootType))) return;

    const config = configSubjectGet();
    const configured = config.getHistogramPadIds().includes(padId);
    const current = currentHistogram(padId);
    const last = current && published.get(source)?.get(current);
    const sameObject =
      configured &&
      last?.scope === scope &&
      last.value === value &&
      current?.opts?.render === renderer;
    const root = tree?.nested ?? drawing.root;
    const obj =
      sameObject || !root
        ? undefined
        : !tree && drawing.list
          ? unwrapHistogramList(drawing.list)
          : copyHistogramRoot(root);
    if (!sameObject && !obj) return;

    if (!configured) registerPad(config, padId);
    if (renderer === "ndmvr" && (tree || options.sizeGrowth || options.frameScale)) {
      configureScale(config, padId, options, tree);
    }
    if (!sameObject) {
      const histogram = {
        id: padId,
        obj,
        opts: { render: renderer, generation: tree?.generation, treeIdentity: tree?.value },
      };
      await publishHistogram(histogram);
      let draws = published.get(source);
      if (!draws) {
        draws = new WeakMap();
        published.set(source, draws);
      }
      draws.set(histogram, { scope, value });
    }

    if (!isLatest() || (!fromMessage && sameObject) || tree?.content === undefined) return;
    const selectedArray = tree.content === "id" ? "content" : tree.content;
    const state = getCorePadState(padId);
    if (state && state.selectedArray !== selectedArray) {
      publishPadState(padId, { ...state, selectedArray });
    }
  });
}

function registerPad(config: ReturnType<typeof configSubjectGet>, padId: string) {
  const grid = config.getHistogramGridConfig();
  const scale = grid?.scale ?? { x: 20, y: 10, z: 10 };
  const padding = grid?.padding ?? { x: 0, y: 0, z: 0 };
  const origin = grid?.origin ?? { x: -10, y: 0, z: -5 };
  const pads: { position?: { x: number }; scale?: { x: number } }[] =
    config.getValue().config.environment.histogramPads;
  const occupied = pads
    .flatMap(({ position, scale }) =>
      position && scale
        ? [{ left: position.x - scale.x / 2, right: position.x + scale.x / 2 }]
        : [],
    )
    .sort((a, b) => a.left - b.left);
  // Core starts each append at the supplied origin. Find a slot clear of existing pads.
  let x = origin.x;
  for (const { left, right } of occupied) {
    if (x + scale.x <= left) break;
    x = Math.max(x, right + padding.x);
  }
  config.appendPads([padId], "simple", { scale, padding, origin: { ...origin, x } });
}

function configureScale(
  config: ReturnType<typeof configSubjectGet>,
  padId: string,
  { sizeGrowth = "cubic", frameScale = "structure", idCellScale }: HistogramDrawingOptions,
  tree: MessageDrawing | undefined,
) {
  const levels = treeLevels(tree?.nested);
  const scale = {
    size: sizeGrowth === "cubic" ? "cubeRoot" : "linear",
    parameter: sizeGrowth === "cubic" && levels <= 1 ? "relative" : "fixed",
    layer:
      frameScale === "structure"
        ? Array.from({ length: Math.max(0, levels - 1) }, () => ({ min: 1, max: 1 }))
        : [],
    scaleBy: tree?.errors ? "error" : "value",
    content: tree?.content === "id" && idCellScale === "same" ? "structure" : "fixed",
  };
  const existing = config.getValue();
  const targets = [existing.target.id].flat();
  const current = existing.config.histogram.scale;
  if (
    (targets.includes(padId) || targets.includes("*")) &&
    current.size === scale.size &&
    current.parameter === scale.parameter &&
    current.scaleBy === scale.scaleBy &&
    current.content === scale.content &&
    current.layer?.length === scale.layer.length &&
    current.layer.every(({ min, max }: { min: number; max: number }) => min === 1 && max === 1)
  ) {
    return;
  }
  config.next({ target: { id: padId }, config: { histogram: { scale } } });
}
