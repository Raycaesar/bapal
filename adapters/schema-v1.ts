import { safeErrorCause } from '../core/input';
import { decodeV1Worlds } from '../core/model';
import {
  CanonicalV1ModelDocument,
  CoreError,
  Formula,
  ModelSnapshot,
  Result,
  createFormulaFromNode,
  err,
  formulaToCanonicalV1Document,
  ok,
} from '../core';

const MODEL_FORMAT = 'bapal-model';
const FORMULA_FORMAT = 'bapal-formula';
const VERSION = 1;

interface PrefetchedFormat {
  readonly hasOwnFormat: boolean;
  readonly value: unknown;
}

const hasOwn = (obj: object, prop: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, prop);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function escapePointerToken(value: string): string {
  return String(value).replace(/~/g, '~0').replace(/\//g, '~1');
}

function propertyPath(parent: string, property: string): string {
  return `${parent}/${escapePointerToken(property)}`;
}

function validateExactProperties(
  obj: Record<string, unknown>,
  required: readonly string[],
  allowed: readonly string[],
  path: string
): CoreError | null {
  for (const prop of required) {
    if (!hasOwn(obj, prop)) {
      return {
        code: 'MISSING_PROPERTY',
        message: `Required property ${JSON.stringify(prop)} is missing.`,
        path: propertyPath(path, prop),
        details: { property: prop },
      };
    }
  }
  for (const prop of Object.keys(obj)) {
    if (!allowed.includes(prop)) {
      return {
        code: 'UNEXPECTED_PROPERTY',
        message: `Property ${JSON.stringify(prop)} is not allowed.`,
        path: propertyPath(path, prop),
        details: { property: prop },
      };
    }
  }
  return null;
}

function decodeModelInternal(
  document: unknown,
  prefetchedFormat?: PrefetchedFormat
): Result<ModelSnapshot> {
  if (!isRecord(document)) {
    return err('INVALID_DOCUMENT', 'Model document must be a non-null object.', '');
  }

  const hasFormat = prefetchedFormat !== undefined
    ? prefetchedFormat.hasOwnFormat
    : hasOwn(document, 'format');
  if (!hasFormat) {
    return err('MISSING_PROPERTY', 'Required property "format" is missing.', '/format', {
      property: 'format',
    });
  }
  const format: unknown = prefetchedFormat !== undefined
    ? prefetchedFormat.value
    : document.format;
  if (format !== MODEL_FORMAT) {
    return err('INVALID_FORMAT', `Model format must be ${JSON.stringify(MODEL_FORMAT)}.`, '/format', {
      expected: MODEL_FORMAT,
      actual: format,
    });
  }

  if (!hasOwn(document, 'version')) {
    return err('MISSING_PROPERTY', 'Required property "version" is missing.', '/version', {
      property: 'version',
    });
  }
  const version: unknown = document.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return err('INVALID_VERSION_TYPE', 'Model version must be an integer.', '/version', {
      actual: version,
    });
  }
  if (version !== VERSION) {
    return err('UNSUPPORTED_VERSION', `Unsupported bapal-model version ${version}.`, '/version', {
      supportedVersion: VERSION,
      actual: version,
    });
  }

  if (!hasOwn(document, 'worlds')) {
    return err('MISSING_PROPERTY', 'Required property "worlds" is missing.', '/worlds', {
      property: 'worlds',
    });
  }

  const topLevelErr = validateExactProperties(
    document,
    ['format', 'version', 'worlds'],
    ['format', 'version', 'worlds'],
    ''
  );
  if (topLevelErr) return { ok: false, error: topLevelErr };

  // Validate and construct in one traversal of the world array. A separate
  // shape-only pass could select a later error before an earlier value error.
  return decodeV1Worlds(document.worlds);
}

export function decodeModelV1(document: unknown): Result<ModelSnapshot> {
  try {
    return decodeModelInternal(document);
  } catch (error) {
    return err('DOCUMENT_ACCESS_FAILED', 'The model document could not be inspected safely.', '', {
      cause: safeErrorCause(error),
    });
  }
}

export function encodeModelV1(model: ModelSnapshot): CanonicalV1ModelDocument {
  return model.toCanonicalV1Document();
}

function decodeFormulaInternal(
  document: unknown,
  prefetchedFormat?: PrefetchedFormat
): Result<Formula> {
  if (!isRecord(document)) {
    return err('INVALID_DOCUMENT', 'Formula document must be a non-null object.', '');
  }

  const hasFormat = prefetchedFormat !== undefined
    ? prefetchedFormat.hasOwnFormat
    : hasOwn(document, 'format');
  if (!hasFormat) {
    return err('MISSING_PROPERTY', 'Required property "format" is missing.', '/format', {
      property: 'format',
    });
  }
  const format: unknown = prefetchedFormat !== undefined
    ? prefetchedFormat.value
    : document.format;
  if (format !== FORMULA_FORMAT) {
    return err(
      'INVALID_FORMAT',
      `Formula format must be ${JSON.stringify(FORMULA_FORMAT)}.`,
      '/format',
      { expected: FORMULA_FORMAT, actual: format }
    );
  }

  if (!hasOwn(document, 'version')) {
    return err('MISSING_PROPERTY', 'Required property "version" is missing.', '/version', {
      property: 'version',
    });
  }
  const version: unknown = document.version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return err('INVALID_VERSION_TYPE', 'Formula version must be an integer.', '/version', {
      actual: version,
    });
  }
  if (version !== VERSION) {
    return err(
      'UNSUPPORTED_VERSION',
      `Unsupported bapal-formula version ${version}.`,
      '/version',
      { supportedVersion: VERSION, actual: version }
    );
  }

  if (!hasOwn(document, 'formula')) {
    return err('MISSING_PROPERTY', 'Required property "formula" is missing.', '/formula', {
      property: 'formula',
    });
  }
  const topLevelErr = validateExactProperties(
    document,
    ['format', 'version', 'formula'],
    ['format', 'version', 'formula'],
    ''
  );
  if (topLevelErr) return { ok: false, error: topLevelErr };

  const formulaRaw: unknown = document.formula;
  return createFormulaFromNode(formulaRaw, '/formula');
}

export function decodeFormulaV1(document: unknown): Result<Formula> {
  try {
    return decodeFormulaInternal(document);
  } catch (error) {
    return err(
      'DOCUMENT_ACCESS_FAILED',
      'The formula document could not be inspected safely.',
      '',
      { cause: safeErrorCause(error) }
    );
  }
}

export function encodeFormulaV1(formula: Formula): ReturnType<typeof formulaToCanonicalV1Document> {
  return formulaToCanonicalV1Document(formula);
}

export function canonicalStringifyV1(document: unknown): Result<{
  readonly json: string;
  readonly canonicalDocument: unknown;
}> {
  try {
    if (!isRecord(document)) {
      return err('INVALID_DOCUMENT', 'Model document must be a non-null object.', '');
    }

    const hasOwnFormat = hasOwn(document, 'format');
    const formatValue: unknown = hasOwnFormat ? document.format : undefined;
    const prefetched: PrefetchedFormat = { hasOwnFormat, value: formatValue };

    if (hasOwnFormat && formatValue === FORMULA_FORMAT) {
      const decoded = decodeFormulaInternal(document, prefetched);
      if (!decoded.ok) return decoded;
      const canonicalDocument = encodeFormulaV1(decoded.value);
      return ok({ json: JSON.stringify(canonicalDocument), canonicalDocument });
    }

    const decoded = decodeModelInternal(document, prefetched);
    if (!decoded.ok) return decoded;
    const canonicalDocument = encodeModelV1(decoded.value);
    return ok({ json: JSON.stringify(canonicalDocument), canonicalDocument });
  } catch (error) {
    return err(
      'DOCUMENT_ACCESS_FAILED',
      'The document could not be inspected safely.',
      '',
      { cause: safeErrorCause(error) }
    );
  }
}
