export type { CoreError, CoreErrorCode, Result } from './errors';
export { err, ok } from './errors';

export type {
  ExplicitSignatureProfile,
  LegacySignatureProfile,
  ModelSignature,
  Profile,
} from './signature';
export { LEGACY_V1_SIGNATURE } from './signature';

export type {
  AnnouncementNode,
  AtomNode,
  BinaryNode,
  BinaryOperator,
  Formula,
  FormulaNode,
  KnowledgeNode,
  UnaryNode,
  UnaryOperator,
} from './ast';
export { createFormulaFromNode, formulaToCanonicalV1Document } from './ast';

export type {
  CanonicalV1ModelDocument,
  CanonicalV1World,
  Transition,
  WorldId,
  WorldInput,
} from './model';
export {
  ModelSnapshot,
  buildLegacyModelSnapshot,
  compareUnicodeScalars,
  isModelSnapshot,
  isUnicodeScalarString,
  isValidWorldIdValue,
} from './model';

export {
  Domain,
  domainContains,
  domainSize,
  domainSuccessors,
  domainWorlds,
  fullDomain,
  isDomainEmpty,
  restrict,
} from './domain';
