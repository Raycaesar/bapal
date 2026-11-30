export type CoreErrorCode =
  | 'INVALID_DOCUMENT'
  | 'MISSING_PROPERTY'
  | 'UNEXPECTED_PROPERTY'
  | 'INVALID_FORMAT'
  | 'INVALID_VERSION_TYPE'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_WORLDS'
  | 'INVALID_WORLD'
  | 'INVALID_TRUE_ATOMS'
  | 'INVALID_TRANSITIONS'
  | 'INVALID_TRANSITION'
  | 'INVALID_IDENTIFIER'
  | 'DUPLICATE_ATOM'
  | 'DUPLICATE_TRANSITION'
  | 'TARGET_NOT_INTEGER'
  | 'UNSAFE_TARGET'
  | 'NEGATIVE_TARGET'
  | 'TARGET_OUT_OF_RANGE'
  | 'TARGET_NOT_LIVE'
  | 'DOCUMENT_ACCESS_FAILED'
  | 'INVALID_NODE'
  | 'CYCLIC_FORMULA'
  | 'INVALID_NODE_TYPE'
  | 'INVALID_FORMULA_ATOM'
  | 'INVALID_KNOWLEDGE_AGENTS'
  | 'EMPTY_KNOWLEDGE_AGENTS'
  | 'INVALID_KNOWLEDGE_AGENT'
  | 'INVALID_WORLD_ID'
  | 'UNKNOWN_WORLD_ID'
  | 'DOMAIN_MODEL_MISMATCH'
  | 'WORLD_NOT_IN_DOMAIN'
  | 'UNSUPPORTED_PROFILE';

export interface CoreError {
  readonly code: CoreErrorCode;
  readonly message: string;
  readonly path: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: CoreError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err<T = never>(
  code: CoreErrorCode,
  message: string,
  path: string = '',
  details?: Readonly<Record<string, unknown>>
): Result<T> {
  const error: CoreError = details !== undefined
    ? { code, message, path, details }
    : { code, message, path };
  return { ok: false, error };
}
