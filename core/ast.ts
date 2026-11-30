import { safeErrorCause, captureArrayLength } from './input';
import { CoreError, Result, err, ok } from './errors';

export type UnaryOperator = 'not' | 'box' | 'diamond' | 'bapal';
export type BinaryOperator = 'and' | 'or' | 'implies' | 'iff';

export interface AtomNode {
  readonly type: 'atom';
  readonly name: string;
}

export interface UnaryNode {
  readonly type: UnaryOperator;
  readonly operand: FormulaNode;
}

export interface KnowledgeNode {
  readonly type: 'knowledge';
  readonly agents: readonly string[];
  readonly operand: FormulaNode;
}

export interface AnnouncementNode {
  readonly type: 'announcement';
  readonly precondition: FormulaNode;
  readonly body: FormulaNode;
}

export interface BinaryNode {
  readonly type: BinaryOperator;
  readonly left: FormulaNode;
  readonly right: FormulaNode;
}

export type FormulaNode =
  | AtomNode
  | UnaryNode
  | KnowledgeNode
  | AnnouncementNode
  | BinaryNode;

export interface Formula {
  readonly format: 'bapal-formula';
  readonly version: 1;
  readonly formula: FormulaNode;
}

const FORMULA_ATOM_PATTERN = /^[A-Za-z0-9_]+$/;
const KNOWLEDGE_AGENT_PATTERN = /^[A-Za-z0-9_]$/;
const UNARY_TYPES: ReadonlySet<string> = new Set(['not', 'box', 'diamond', 'bapal']);
const BINARY_TYPES: ReadonlySet<string> = new Set(['and', 'or', 'implies', 'iff']);
const ALL_NODE_TYPES: ReadonlySet<string> = new Set([
  'atom',
  'not',
  'box',
  'diamond',
  'bapal',
  'knowledge',
  'announcement',
  'and',
  'or',
  'implies',
  'iff',
]);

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

/**
 * Validates and deeply clones a Formula Schema v1 AST node.
 * Every untrusted property and array element is captured strictly once into a
 * local binding before validation and copying, preventing getter-switching
 * TOCTOU inconsistencies.
 */
function cloneAndFreezeNode(
  node: unknown,
  path: string,
  ancestors: Set<object>
): Result<FormulaNode> {
  if (!isRecord(node)) {
    return err('INVALID_NODE', 'Formula nodes must be non-null objects.', path);
  }
  if (ancestors.has(node)) {
    return err('CYCLIC_FORMULA', 'Formula documents must not contain cycles.', path);
  }
  ancestors.add(node);

  try {
    if (!hasOwn(node, 'type')) {
      return err('MISSING_PROPERTY', 'Required property "type" is missing.', `${path}/type`, {
        property: 'type',
      });
    }
    const nodeType: unknown = node.type;
    if (typeof nodeType !== 'string' || !ALL_NODE_TYPES.has(nodeType)) {
      return err(
        'INVALID_NODE_TYPE',
        `Unknown Formula Schema v1 node type ${JSON.stringify(nodeType)}.`,
        `${path}/type`,
        { actual: nodeType }
      );
    }

    if (nodeType === 'atom') {
      const propErr = validateExactProperties(node, ['type', 'name'], ['type', 'name'], path);
      if (propErr) return { ok: false, error: propErr };
      const name: unknown = node.name;
      if (typeof name !== 'string' || !FORMULA_ATOM_PATTERN.test(name)) {
        return err(
          'INVALID_FORMULA_ATOM',
          'Formula atom names must be nonempty ASCII word identifiers.',
          `${path}/name`,
          { actual: name }
        );
      }
      return ok(Object.freeze({ type: 'atom', name }));
    }

    if (UNARY_TYPES.has(nodeType)) {
      const propErr = validateExactProperties(node, ['type', 'operand'], ['type', 'operand'], path);
      if (propErr) return { ok: false, error: propErr };
      const operandRaw: unknown = node.operand;
      const operand = cloneAndFreezeNode(operandRaw, `${path}/operand`, ancestors);
      if (!operand.ok) return operand;
      return ok(
        Object.freeze({
          type: nodeType as UnaryOperator,
          operand: operand.value,
        })
      );
    }

    if (nodeType === 'knowledge') {
      const propErr = validateExactProperties(
        node,
        ['type', 'agents', 'operand'],
        ['type', 'agents', 'operand'],
        path
      );
      if (propErr) return { ok: false, error: propErr };
      const agentsRaw: unknown = node.agents;
      if (!Array.isArray(agentsRaw)) {
        return err('INVALID_KNOWLEDGE_AGENTS', 'Knowledge agents must be an array.', `${path}/agents`);
      }
      const agentCount = captureArrayLength(agentsRaw);
      if (agentCount === 0) {
        return err('EMPTY_KNOWLEDGE_AGENTS', 'Knowledge agents must not be empty.', `${path}/agents`);
      }
      const agents: string[] = [];
      for (let i = 0; i < agentCount; i++) {
        const agent: unknown = agentsRaw[i];
        if (typeof agent !== 'string' || !KNOWLEDGE_AGENT_PATTERN.test(agent)) {
          return err(
            'INVALID_KNOWLEDGE_AGENT',
            'Each knowledge shorthand unit must be exactly one ASCII letter, digit, or underscore.',
            `${path}/agents/${i}`,
            { actual: agent }
          );
        }
        agents.push(agent);
      }
      const operandRaw: unknown = node.operand;
      const operand = cloneAndFreezeNode(operandRaw, `${path}/operand`, ancestors);
      if (!operand.ok) return operand;
      return ok(
        Object.freeze({
          type: 'knowledge',
          agents: Object.freeze(agents),
          operand: operand.value,
        })
      );
    }

    if (nodeType === 'announcement') {
      const propErr = validateExactProperties(
        node,
        ['type', 'precondition', 'body'],
        ['type', 'precondition', 'body'],
        path
      );
      if (propErr) return { ok: false, error: propErr };
      const preconditionRaw: unknown = node.precondition;
      const precondition = cloneAndFreezeNode(preconditionRaw, `${path}/precondition`, ancestors);
      if (!precondition.ok) return precondition;
      const bodyRaw: unknown = node.body;
      const body = cloneAndFreezeNode(bodyRaw, `${path}/body`, ancestors);
      if (!body.ok) return body;
      return ok(
        Object.freeze({
          type: 'announcement',
          precondition: precondition.value,
          body: body.value,
        })
      );
    }

    if (BINARY_TYPES.has(nodeType)) {
      const propErr = validateExactProperties(
        node,
        ['type', 'left', 'right'],
        ['type', 'left', 'right'],
        path
      );
      if (propErr) return { ok: false, error: propErr };
      const leftRaw: unknown = node.left;
      const left = cloneAndFreezeNode(leftRaw, `${path}/left`, ancestors);
      if (!left.ok) return left;
      const rightRaw: unknown = node.right;
      const right = cloneAndFreezeNode(rightRaw, `${path}/right`, ancestors);
      if (!right.ok) return right;
      return ok(
        Object.freeze({
          type: nodeType as BinaryOperator,
          left: left.value,
          right: right.value,
        })
      );
    }

    return err(
      'INVALID_NODE_TYPE',
      `Unsupported formula node type ${JSON.stringify(nodeType)}.`,
      `${path}/type`
    );
  } finally {
    ancestors.delete(node);
  }
}

export function createFormulaFromNode(node: unknown, rootPath: string = '/formula'): Result<Formula> {
  const safeRootPath = typeof rootPath === 'string' ? rootPath : '/formula';
  try {
    const validated = cloneAndFreezeNode(node, safeRootPath, new Set());
    if (!validated.ok) return validated;
    return ok(
      Object.freeze({
        format: 'bapal-formula',
        version: 1,
        formula: validated.value,
      })
    );
  } catch (error) {
    return err(
      'DOCUMENT_ACCESS_FAILED',
      'The formula node could not be inspected safely.',
      safeRootPath,
      { cause: safeErrorCause(error) }
    );
  }
}

function unfreezeNodeCopy(node: FormulaNode): FormulaNode {
  switch (node.type) {
    case 'atom':
      return { type: 'atom', name: node.name };
    case 'not':
    case 'box':
    case 'diamond':
    case 'bapal':
      return { type: node.type, operand: unfreezeNodeCopy(node.operand) };
    case 'knowledge':
      return {
        type: 'knowledge',
        agents: [...node.agents],
        operand: unfreezeNodeCopy(node.operand),
      };
    case 'announcement':
      return {
        type: 'announcement',
        precondition: unfreezeNodeCopy(node.precondition),
        body: unfreezeNodeCopy(node.body),
      };
    case 'and':
    case 'or':
    case 'implies':
    case 'iff':
      return {
        type: node.type,
        left: unfreezeNodeCopy(node.left),
        right: unfreezeNodeCopy(node.right),
      };
  }
}

export function formulaToCanonicalV1Document(formula: Formula): {
  format: 'bapal-formula';
  version: 1;
  formula: FormulaNode;
} {
  return {
    format: 'bapal-formula',
    version: 1,
    formula: unfreezeNodeCopy(formula.formula),
  };
}
