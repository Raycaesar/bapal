import { safeErrorCause, captureArrayLength } from './input';
import { Result, err, ok } from './errors';
import { ModelSnapshot, WorldId, isModelSnapshot, isValidWorldIdValue } from './model';

interface DomainInternal {
  readonly model: ModelSnapshot;
  readonly worldIdsSorted: readonly WorldId[];
  readonly worldSet: ReadonlySet<WorldId>;
}

const DOMAIN_INTERNALS = new WeakMap<Domain, DomainInternal>();
const DOMAIN_CONSTRUCT_TOKEN = Symbol('Domain.construct');

let createDomainInternal!: (token: symbol, internal: DomainInternal) => Domain;

/**
 * Active-domain handle bound to an immutable ModelSnapshot.
 * World IDs are never renumbered or compacted by restriction.
 * Construction is gated by a module-private symbol so no runtime caller
 * (TypeScript or compiled JavaScript) can bypass domain invariants.
 */
export class Domain {
  static {
    createDomainInternal = (token: symbol, internal: DomainInternal): Domain =>
      new Domain(token, internal);
  }

  private constructor(token: symbol, internal: DomainInternal) {
    if (token !== DOMAIN_CONSTRUCT_TOKEN) {
      throw new TypeError('Domain cannot be constructed directly; use fullDomain() or restrict().');
    }
    DOMAIN_INTERNALS.set(this, internal);
    Object.freeze(this);
  }
}

function createValidatedDomain(model: ModelSnapshot, sortedIds: readonly WorldId[]): Domain {
  const frozenIds = Object.freeze([...sortedIds]);
  return createDomainInternal(
    DOMAIN_CONSTRUCT_TOKEN,
    Object.freeze({
      model,
      worldIdsSorted: frozenIds,
      worldSet: new Set(frozenIds),
    })
  );
}

function resolveDomainForModel(model: ModelSnapshot, domain: Domain): Result<DomainInternal> {
  if (!isModelSnapshot(model) || domain === null || typeof domain !== 'object') {
    return err(
      'DOMAIN_MODEL_MISMATCH',
      'Domain does not belong to the supplied ModelSnapshot.',
      ''
    );
  }
  const internal = DOMAIN_INTERNALS.get(domain);
  if (!internal || internal.model !== model) {
    return err(
      'DOMAIN_MODEL_MISMATCH',
      'Domain does not belong to the supplied ModelSnapshot.',
      ''
    );
  }
  return ok(internal);
}

/**
 * Returns the full live-world domain of the given ModelSnapshot.
 */
export function fullDomain(model: ModelSnapshot): Domain {
  if (!isModelSnapshot(model)) {
    throw new TypeError('fullDomain requires a valid ModelSnapshot instance.');
  }
  return createValidatedDomain(model, model.getLiveWorldIds());
}

/**
 * Restricts a domain to `retained` world IDs under a strict subset contract:
 * every retained ID must be a valid WorldId already present in `domain`.
 * Invalid IDs, cross-model domains, malformed inputs, or IDs outside `domain`
 * return a typed error without throwing.
 */
export function restrict(
  model: ModelSnapshot,
  domain: Domain,
  retained: readonly WorldId[]
): Result<Domain> {
  const resolved = resolveDomainForModel(model, domain);
  if (!resolved.ok) return resolved;

  try {
    if (!Array.isArray(retained)) {
      return err('INVALID_WORLD_ID', 'Retained world IDs must be an array.', '/retained');
    }

    const { worldSet } = resolved.value;
    const retainedLength = captureArrayLength(retained);
    const nextSet = new Set<WorldId>();

    for (let i = 0; i < retainedLength; i++) {
      const worldId: unknown = retained[i];
      if (!isValidWorldIdValue(worldId)) {
        return err(
          'INVALID_WORLD_ID',
          'Retained world ID must be a non-negative safe integer.',
          `/retained/${i}`,
          { worldId }
        );
      }
      if (!worldSet.has(worldId)) {
        return err(
          'WORLD_NOT_IN_DOMAIN',
          `World ${worldId} is not in the current active domain.`,
          `/retained/${i}`,
          { worldId }
        );
      }
      nextSet.add(worldId);
    }

    const sorted = Array.from(nextSet).sort((a, b) => a - b);
    return ok(createValidatedDomain(model, sorted));
  } catch (error) {
    return err(
      'DOCUMENT_ACCESS_FAILED',
      'The retained world ID list could not be inspected safely.',
      '/retained',
      { cause: safeErrorCause(error) }
    );
  }
}

export function domainContains(
  model: ModelSnapshot,
  domain: Domain,
  worldId: WorldId
): Result<boolean> {
  const resolved = resolveDomainForModel(model, domain);
  if (!resolved.ok) return resolved;
  if (!isValidWorldIdValue(worldId)) {
    return err('INVALID_WORLD_ID', 'World ID must be a non-negative safe integer.', '', {
      worldId,
    });
  }
  return ok(resolved.value.worldSet.has(worldId));
}

export function domainWorlds(model: ModelSnapshot, domain: Domain): Result<readonly WorldId[]> {
  const resolved = resolveDomainForModel(model, domain);
  if (!resolved.ok) return resolved;
  return ok(Object.freeze([...resolved.value.worldIdsSorted]));
}

export function domainSize(model: ModelSnapshot, domain: Domain): Result<number> {
  const resolved = resolveDomainForModel(model, domain);
  if (!resolved.ok) return resolved;
  return ok(resolved.value.worldIdsSorted.length);
}

export function isDomainEmpty(model: ModelSnapshot, domain: Domain): Result<boolean> {
  const resolved = resolveDomainForModel(model, domain);
  if (!resolved.ok) return resolved;
  return ok(resolved.value.worldIdsSorted.length === 0);
}

/**
 * Returns domain-filtered successors from `worldId`.
 * Requires `worldId` to be a member of `domain`.
 * When `agent` is omitted, returns the union across all stored relation labels.
 */
export function domainSuccessors(
  model: ModelSnapshot,
  domain: Domain,
  worldId: WorldId,
  agent?: string
): Result<readonly WorldId[]> {
  const resolved = resolveDomainForModel(model, domain);
  if (!resolved.ok) return resolved;

  if (!isValidWorldIdValue(worldId)) {
    return err('INVALID_WORLD_ID', 'World ID must be a non-negative safe integer.', '', {
      worldId,
    });
  }
  if (!resolved.value.worldSet.has(worldId)) {
    return err(
      'WORLD_NOT_IN_DOMAIN',
      `World ${worldId} is not in the current active domain.`,
      '',
      { worldId }
    );
  }

  const baseSuccessors = model.getSuccessors(worldId, agent);
  if (!baseSuccessors.ok) return baseSuccessors;

  const filtered = baseSuccessors.value.filter((target) => resolved.value.worldSet.has(target));
  return ok(Object.freeze(filtered));
}
