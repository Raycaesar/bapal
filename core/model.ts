import { safeErrorCause, captureArrayLength } from './input';
import { Result, err, ok } from './errors';
import { LEGACY_V1_SIGNATURE, ModelSignature } from './signature';

export type WorldId = number;

export interface Transition {
  readonly target: WorldId;
  readonly agent: string;
}

export interface WorldInput {
  readonly trueAtoms: readonly string[];
  readonly transitions: readonly Transition[];
}

export interface CanonicalV1World {
  trueAtoms: string[];
  transitions: Array<{ target: WorldId; agent: string }>;
}

export interface CanonicalV1ModelDocument {
  format: 'bapal-model';
  version: 1;
  worlds: Array<CanonicalV1World | null>;
}

interface InternalWorld {
  readonly trueAtomsSorted: readonly string[];
  readonly trueAtomSet: ReadonlySet<string>;
  readonly transitionsSorted: readonly Transition[];
  readonly successorsByAgent: ReadonlyMap<string, readonly WorldId[]>;
  readonly allSuccessorsSorted: readonly WorldId[];
}

interface ModelInternal {
  readonly signature: ModelSignature;
  readonly slots: ReadonlyArray<InternalWorld | null>;
  readonly liveWorldIds: readonly WorldId[];
  readonly liveWorldSet: ReadonlySet<WorldId>;
}

const MODEL_INTERNALS = new WeakMap<ModelSnapshot, ModelInternal>();
const MODEL_CONSTRUCT_TOKEN = Symbol('ModelSnapshot.construct');

let createModelSnapshotInternal!: (token: symbol, internal: ModelInternal) => ModelSnapshot;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getModelInternal(model: ModelSnapshot): ModelInternal {
  const internal = MODEL_INTERNALS.get(model);
  if (!internal) {
    throw new TypeError('Invalid ModelSnapshot instance.');
  }
  return internal;
}

export function isModelSnapshot(value: unknown): value is ModelSnapshot {
  return value !== null && typeof value === 'object' && MODEL_INTERNALS.has(value as ModelSnapshot);
}

export function isUnicodeScalarString(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      if (index + 1 >= value.length) return false;
      const next = value.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) return false;
      index++;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

export function compareUnicodeScalars(left: string, right: string): number {
  const leftChars = Array.from(left);
  const rightChars = Array.from(right);
  const len = Math.min(leftChars.length, rightChars.length);
  for (let i = 0; i < len; i++) {
    const leftCp = leftChars[i]!.codePointAt(0)!;
    const rightCp = rightChars[i]!.codePointAt(0)!;
    if (leftCp !== rightCp) return leftCp - rightCp;
  }
  return leftChars.length - rightChars.length;
}

export function isValidWorldIdValue(value: unknown): value is WorldId {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

/**
 * Immutable finite semantic model snapshot.
 * All backing state is stored in a module-private WeakMap and construction is
 * gated by a module-private symbol so no runtime caller (TypeScript or compiled
 * JavaScript) can bypass validation or access mutable internal structures.
 */
export class ModelSnapshot {
  static {
    createModelSnapshotInternal = (token: symbol, internal: ModelInternal): ModelSnapshot =>
      new ModelSnapshot(token, internal);
  }

  readonly profile: 'legacy-v1' | 'explicit-v2';

  private constructor(token: symbol, internal: ModelInternal) {
    if (token !== MODEL_CONSTRUCT_TOKEN) {
      throw new TypeError(
        'ModelSnapshot cannot be constructed directly; use buildLegacyModelSnapshot() or decodeModelV1().'
      );
    }
    this.profile = internal.signature.profile;
    MODEL_INTERNALS.set(this, internal);
    Object.freeze(this);
  }

  get slotCount(): number {
    return getModelInternal(this).slots.length;
  }

  get liveCount(): number {
    return getModelInternal(this).liveWorldIds.length;
  }

  getSignature(): ModelSignature {
    const sig = getModelInternal(this).signature;
    if (sig.profile === 'legacy-v1') {
      return LEGACY_V1_SIGNATURE;
    }
    return Object.freeze({
      profile: 'explicit-v2',
      atoms: Object.freeze([...sig.atoms]),
      agents: Object.freeze([...sig.agents]),
    });
  }

  getLiveWorldIds(): readonly WorldId[] {
    return Object.freeze([...getModelInternal(this).liveWorldIds]);
  }

  hasLiveWorld(worldId: WorldId): boolean {
    const internal = getModelInternal(this);
    if (!isValidWorldIdValue(worldId)) return false;
    return internal.liveWorldSet.has(worldId);
  }

  isAtomTrue(worldId: WorldId, atom: string): Result<boolean> {
    const internal = getModelInternal(this);
    if (!isValidWorldIdValue(worldId)) {
      return err('INVALID_WORLD_ID', 'World ID must be a non-negative safe integer.', '', {
        worldId,
      });
    }
    const world = internal.slots[worldId];
    if (world === undefined || world === null) {
      return err('UNKNOWN_WORLD_ID', `World ${worldId} is not a live world in this model.`, '', {
        worldId,
      });
    }
    return ok(world.trueAtomSet.has(atom));
  }

  getTrueAtoms(worldId: WorldId): Result<readonly string[]> {
    const internal = getModelInternal(this);
    if (!isValidWorldIdValue(worldId)) {
      return err('INVALID_WORLD_ID', 'World ID must be a non-negative safe integer.', '', {
        worldId,
      });
    }
    const world = internal.slots[worldId];
    if (world === undefined || world === null) {
      return err('UNKNOWN_WORLD_ID', `World ${worldId} is not a live world in this model.`, '', {
        worldId,
      });
    }
    return ok(Object.freeze([...world.trueAtomsSorted]));
  }

  getTransitions(worldId: WorldId): Result<readonly Transition[]> {
    const internal = getModelInternal(this);
    if (!isValidWorldIdValue(worldId)) {
      return err('INVALID_WORLD_ID', 'World ID must be a non-negative safe integer.', '', {
        worldId,
      });
    }
    const world = internal.slots[worldId];
    if (world === undefined || world === null) {
      return err('UNKNOWN_WORLD_ID', `World ${worldId} is not a live world in this model.`, '', {
        worldId,
      });
    }
    const copy = world.transitionsSorted.map((t) =>
      Object.freeze({ target: t.target, agent: t.agent })
    );
    return ok(Object.freeze(copy));
  }

  getSuccessors(worldId: WorldId, agent?: string): Result<readonly WorldId[]> {
    const internal = getModelInternal(this);
    if (!isValidWorldIdValue(worldId)) {
      return err('INVALID_WORLD_ID', 'World ID must be a non-negative safe integer.', '', {
        worldId,
      });
    }
    const world = internal.slots[worldId];
    if (world === undefined || world === null) {
      return err('UNKNOWN_WORLD_ID', `World ${worldId} is not a live world in this model.`, '', {
        worldId,
      });
    }
    if (agent === undefined) {
      return ok(Object.freeze([...world.allSuccessorsSorted]));
    }
    const list = world.successorsByAgent.get(agent);
    return ok(Object.freeze(list ? [...list] : []));
  }

  toCanonicalV1Document(): CanonicalV1ModelDocument {
    const internal = getModelInternal(this);
    const worlds: Array<CanonicalV1World | null> = internal.slots.map((world) => {
      if (world === null) return null;
      return {
        trueAtoms: [...world.trueAtomsSorted],
        transitions: world.transitionsSorted.map((t) => ({
          target: t.target,
          agent: t.agent,
        })),
      };
    });
    return {
      format: 'bapal-model',
      version: 1,
      worlds,
    };
  }
}

function checkDocumentProperties(
  value: Record<string, unknown>,
  required: readonly string[],
  path: string
): Result<never> | null {
  const pointer = (key: string): string => `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      return err('MISSING_PROPERTY', `Required property ${JSON.stringify(key)} is missing.`, pointer(key), { property: key });
    }
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key)) {
      return err('UNEXPECTED_PROPERTY', `Property ${JSON.stringify(key)} is not allowed.`, pointer(key), { property: key });
    }
  }
  return null;
}

function buildLegacyModelSnapshotInternal(
  rawWorlds: unknown,
  strictDocumentShape: boolean
): Result<ModelSnapshot> {
  if (!Array.isArray(rawWorlds)) {
    return err('INVALID_WORLDS', 'Property "worlds" must be an array.', '/worlds');
  }

  const worldCount = captureArrayLength(rawWorlds);
  const slots: Array<InternalWorld | null> = [];
  const liveWorldIds: WorldId[] = [];
  const targetRefs: Array<{ worldIndex: number; transitionIndex: number; target: WorldId }> = [];

  for (let worldIndex = 0; worldIndex < worldCount; worldIndex++) {
    const raw: unknown = rawWorlds[worldIndex];
    const worldPath = `/worlds/${worldIndex}`;
    if (raw === null) {
      slots.push(null);
      continue;
    }
    if (!isRecord(raw)) {
      return err('INVALID_WORLD', 'Each world must be null or an object.', worldPath, {
        worldIndex,
      });
    }

    if (strictDocumentShape) {
      const shapeError = checkDocumentProperties(raw, ['trueAtoms', 'transitions'], worldPath);
      if (shapeError) return shapeError;
    }

    const rawTrueAtoms: unknown = raw.trueAtoms;
    if (!Array.isArray(rawTrueAtoms)) {
      return err(
        'INVALID_TRUE_ATOMS',
        'Property "trueAtoms" must be an array.',
        `${worldPath}/trueAtoms`,
        { worldIndex }
      );
    }

    const rawTransitions: unknown = raw.transitions;
    if (!Array.isArray(rawTransitions)) {
      return err(
        'INVALID_TRANSITIONS',
        'Property "transitions" must be an array.',
        `${worldPath}/transitions`,
        { worldIndex }
      );
    }

    const atomCount = captureArrayLength(rawTrueAtoms);
    const trueAtomSet = new Set<string>();
    const trueAtoms: string[] = [];
    for (let atomIndex = 0; atomIndex < atomCount; atomIndex++) {
      const atom: unknown = rawTrueAtoms[atomIndex];
      const atomPath = `${worldPath}/trueAtoms/${atomIndex}`;
      if (!isUnicodeScalarString(atom)) {
        return err(
          'INVALID_IDENTIFIER',
          'Model atom name must be a nonempty string containing only well-formed Unicode scalar values.',
          atomPath,
          { identifierKind: 'Model atom name' }
        );
      }
      if (trueAtomSet.has(atom)) {
        return err('DUPLICATE_ATOM', `Duplicate true atom ${JSON.stringify(atom)}.`, atomPath, {
          worldIndex,
          atom,
        });
      }
      trueAtomSet.add(atom);
      trueAtoms.push(atom);
    }

    const transitionCount = captureArrayLength(rawTransitions);
    const seenTransitions = new Map<number, Set<string>>();
    const transitions: Transition[] = [];
    const successorsMap = new Map<string, number[]>();
    const allSuccessorsSet = new Set<number>();

    for (let tIndex = 0; tIndex < transitionCount; tIndex++) {
      const t: unknown = rawTransitions[tIndex];
      const tPath = `${worldPath}/transitions/${tIndex}`;
      if (!isRecord(t)) {
        return err('INVALID_TRANSITION', 'Each transition must be an object.', tPath, {
          worldIndex,
          transitionIndex: tIndex,
        });
      }

      if (strictDocumentShape) {
        const shapeError = checkDocumentProperties(t, ['target', 'agent'], tPath);
        if (shapeError) return shapeError;
      }
      const target: unknown = t.target;

      if (typeof target !== 'number' || !Number.isFinite(target) || !Number.isInteger(target)) {
        return err('TARGET_NOT_INTEGER', 'Transition target must be an integer.', `${tPath}/target`);
      }
      if (!Number.isSafeInteger(target)) {
        return err('UNSAFE_TARGET', 'Transition target must be a safe integer.', `${tPath}/target`);
      }
      if (target < 0) {
        return err('NEGATIVE_TARGET', 'Transition target must be non-negative.', `${tPath}/target`);
      }
      const agent: unknown = t.agent;
      if (!isUnicodeScalarString(agent)) {
        return err(
          'INVALID_IDENTIFIER',
          'Model relation label must be a nonempty string containing only well-formed Unicode scalar values.',
          `${tPath}/agent`,
          { identifierKind: 'Model relation label' }
        );
      }

      let agentsAtTarget = seenTransitions.get(target);
      if (!agentsAtTarget) {
        agentsAtTarget = new Set<string>();
        seenTransitions.set(target, agentsAtTarget);
      }
      if (agentsAtTarget.has(agent)) {
        return err(
          'DUPLICATE_TRANSITION',
          `Duplicate transition to ${target} for agent ${JSON.stringify(agent)}.`,
          tPath,
          { worldIndex, transitionIndex: tIndex, target, agent }
        );
      }
      agentsAtTarget.add(agent);
      transitions.push(Object.freeze({ target, agent }));
      targetRefs.push({ worldIndex, transitionIndex: tIndex, target });

      let agentTargets = successorsMap.get(agent);
      if (!agentTargets) {
        agentTargets = [];
        successorsMap.set(agent, agentTargets);
      }
      agentTargets.push(target);
      allSuccessorsSet.add(target);
    }

    trueAtoms.sort(compareUnicodeScalars);
    transitions.sort(
      (left, right) => left.target - right.target || compareUnicodeScalars(left.agent, right.agent)
    );

    const frozenSuccessorsByAgent = new Map<string, readonly WorldId[]>();
    for (const [agent, targets] of successorsMap.entries()) {
      targets.sort((a, b) => a - b);
      frozenSuccessorsByAgent.set(agent, Object.freeze(targets));
    }
    const allSuccessorsSorted = Array.from(allSuccessorsSet).sort((a, b) => a - b);

    slots.push(
      Object.freeze({
        trueAtomsSorted: Object.freeze(trueAtoms),
        trueAtomSet,
        transitionsSorted: Object.freeze(transitions),
        successorsByAgent: frozenSuccessorsByAgent,
        allSuccessorsSorted: Object.freeze(allSuccessorsSorted),
      })
    );
    liveWorldIds.push(worldIndex);
  }

  for (const ref of targetRefs) {
    const path = `/worlds/${ref.worldIndex}/transitions/${ref.transitionIndex}/target`;
    if (ref.target >= slots.length) {
      return err(
        'TARGET_OUT_OF_RANGE',
        `Transition target ${ref.target} is outside the worlds array.`,
        path,
        {
          worldIndex: ref.worldIndex,
          transitionIndex: ref.transitionIndex,
          target: ref.target,
          worldCount: slots.length,
        }
      );
    }
    if (slots[ref.target] === null) {
      return err(
        'TARGET_NOT_LIVE',
        `Transition target ${ref.target} refers to a null world.`,
        path,
        {
          worldIndex: ref.worldIndex,
          transitionIndex: ref.transitionIndex,
          target: ref.target,
        }
      );
    }
  }

  const frozenSlots = Object.freeze(slots);
  const frozenLiveIds = Object.freeze(liveWorldIds);
  const internal: ModelInternal = Object.freeze({
    signature: LEGACY_V1_SIGNATURE,
    slots: frozenSlots,
    liveWorldIds: frozenLiveIds,
    liveWorldSet: new Set(frozenLiveIds),
  });

  return ok(createModelSnapshotInternal(MODEL_CONSTRUCT_TOKEN, internal));
}

export function buildLegacyModelSnapshot(
  rawWorlds: ReadonlyArray<WorldInput | null>
): Result<ModelSnapshot> {
  try {
    return buildLegacyModelSnapshotInternal(rawWorlds, false);
  } catch (error) {
    return err(
      'DOCUMENT_ACCESS_FAILED',
      'The model input could not be inspected safely.',
      '',
      { cause: safeErrorCause(error) }
    );
  }
}

/** Strict Schema v1 world-array decoder used by the interchange adapter.
 * Shape and value validation are interleaved in legacy order, so malformed
 * JSON with multiple defects has the same first error code/path as v1.
 * This is a fully validating entry point, not an internal-state accessor.
 */
export function decodeV1Worlds(rawWorlds: unknown): Result<ModelSnapshot> {
  try {
    return buildLegacyModelSnapshotInternal(rawWorlds, true);
  } catch (error) {
    return err('DOCUMENT_ACCESS_FAILED', 'The model document could not be inspected safely.', '', {
      cause: safeErrorCause(error),
    });
  }
}
