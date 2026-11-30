#!/usr/bin/env node

'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const core = require(path.join(root, 'dist/core'));
const modelModule = require(path.join(root, 'dist/core/model'));
const domainModule = require(path.join(root, 'dist/core/domain'));
const astModule = require(path.join(root, 'dist/core/ast'));
const errorsModule = require(path.join(root, 'dist/core/errors'));
const signatureModule = require(path.join(root, 'dist/core/signature'));
const inputModule = require(path.join(root, 'dist/core/input'));
const schemaV1 = require(path.join(root, 'dist/adapters/schema-v1'));
const FormulaParser = require(path.join(root, 'lib/formula-parser.min.js'));

// Load legacy MPL.SchemaV1 in an isolated VM for differential boundary checks.
const legacyContext = { FormulaParser, console };
vm.createContext(legacyContext);
vm.runInContext(fs.readFileSync(path.join(root, 'js/MPL.js'), 'utf8'), legacyContext, {
  filename: 'js/MPL.js',
});
vm.runInContext(fs.readFileSync(path.join(root, 'js/schema-v1.js'), 'utf8'), legacyContext, {
  filename: 'js/schema-v1.js',
});
const LegacySchemaV1 = legacyContext.MPL.SchemaV1;

function assertOk(result, label) {
  assert.ok(result && result.ok === true, `${label}: expected ok=true, got ${JSON.stringify(result)}`);
  return result.value;
}

function assertErr(result, expectedCode, label) {
  assert.ok(result && result.ok === false, `${label}: expected ok=false, got ${JSON.stringify(result)}`);
  assert.strictEqual(result.error.code, expectedCode, `${label}: unexpected error code (${result.error.code} !== ${expectedCode})`);
  return result.error;
}

function clonePlain(value) {
  return JSON.parse(JSON.stringify(value));
}

// 1. Zero browser-global dependency check (real VM execution without window/document/MPL/d3)
{
  const moduleCache = new Map();
  function isolatedRequire(baseDir, id) {
    if (!id.startsWith('.')) {
      throw new Error(`Unexpected external require: ${id}`);
    }
    const resolved = require.resolve(path.join(baseDir, id));
    if (moduleCache.has(resolved)) return moduleCache.get(resolved).exports;
    const mod = { exports: {} };
    moduleCache.set(resolved, mod);
    const code = fs.readFileSync(resolved, 'utf8');
    const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`;
    const fn = vm.runInContext(wrapped, isolated, { filename: resolved });
    fn(mod.exports, (childId) => isolatedRequire(path.dirname(resolved), childId), mod, resolved, path.dirname(resolved));
    return mod.exports;
  }

  const isolated = {
    console,
    Set,
    Map,
    WeakMap,
    Object,
    Array,
    Number,
    String,
    Symbol,
    JSON,
    Error,
    TypeError,
    Math,
  };
  vm.createContext(isolated);
  const isolatedAdapter = isolatedRequire(path.join(root, 'dist/adapters'), './schema-v1.js');
  const res = isolatedAdapter.decodeModelV1({
    format: 'bapal-model',
    version: 1,
    worlds: [{ trueAtoms: ['p'], transitions: [{ target: 0, agent: 'a' }] }],
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(typeof isolated.window, 'undefined');
  assert.strictEqual(typeof isolated.document, 'undefined');
  assert.strictEqual(typeof isolated.MPL, 'undefined');
  console.log('PASS: pure core has zero browser-global dependency.');
}

// 2. Aliasing & immutability tests (input mutation + output mutation)
{
  const inputModel = {
    format: 'bapal-model',
    version: 1,
    worlds: [
      {
        trueAtoms: ['q', 'p'],
        transitions: [
          { target: 0, agent: 'b' },
          { target: 0, agent: 'a' },
        ],
      },
    ],
  };
  const snapshot = assertOk(schemaV1.decodeModelV1(inputModel), 'decode valid model');

  // Mutate input after decoding
  inputModel.worlds[0].trueAtoms.push('z');
  inputModel.worlds[0].transitions[0].target = 99;
  inputModel.worlds.push({ trueAtoms: ['x'], transitions: [] });

  assert.strictEqual(snapshot.slotCount, 1);
  assert.strictEqual(snapshot.liveCount, 1);
  assert.deepStrictEqual(assertOk(snapshot.getTrueAtoms(0), 'trueAtoms'), ['p', 'q']);
  assert.deepStrictEqual(assertOk(snapshot.getTransitions(0), 'transitions'), [
    { target: 0, agent: 'a' },
    { target: 0, agent: 'b' },
  ]);

  // Attempt to mutate exposed outputs
  const liveIds = snapshot.getLiveWorldIds();
  assert.throws(() => {
    liveIds.push(5);
  }, TypeError);
  const atoms = assertOk(snapshot.getTrueAtoms(0), 'atoms');
  assert.throws(() => {
    atoms[0] = 'mutated';
  }, TypeError);
  const transitions = assertOk(snapshot.getTransitions(0), 'transitions');
  assert.throws(() => {
    transitions[0].agent = 'mutated';
  }, TypeError);

  // Mutate canonical export
  const exported = schemaV1.encodeModelV1(snapshot);
  exported.worlds[0].trueAtoms.push('evil');
  assert.deepStrictEqual(assertOk(snapshot.getTrueAtoms(0), 're-check'), ['p', 'q']);

  // Formula aliasing & immutability
  const inputFormula = {
    format: 'bapal-formula',
    version: 1,
    formula: {
      type: 'knowledge',
      agents: ['a', 'b', 'a'],
      operand: { type: 'atom', name: 'p' },
    },
  };
  const formula = assertOk(schemaV1.decodeFormulaV1(inputFormula), 'decode formula');
  inputFormula.formula.agents.push('c');
  inputFormula.formula.operand.name = 'q';
  assert.deepStrictEqual(formula.formula.agents, ['a', 'b', 'a']);
  assert.strictEqual(formula.formula.operand.name, 'p');
  assert.throws(() => {
    formula.formula.agents.push('d');
  }, TypeError);
  console.log('PASS: aliasing & immutability guarantees hold.');
}

// 3. Sparse slots, null positions, multi-digit targets
{
  const sparseDoc = {
    format: 'bapal-model',
    version: 1,
    worlds: [
      { trueAtoms: ['p'], transitions: [{ target: 12, agent: 'a' }] },
      null,
      { trueAtoms: [], transitions: [{ target: 0, agent: 'b' }, { target: 2, agent: 'a' }] },
      null, null, null, null, null, null, null, null, null,
      { trueAtoms: ['q'], transitions: [{ target: 2, agent: 'a' }] },
    ],
  };
  const model = assertOk(schemaV1.decodeModelV1(sparseDoc), 'sparse decode');
  assert.strictEqual(model.slotCount, 13);
  assert.strictEqual(model.liveCount, 3);
  assert.deepStrictEqual(model.getLiveWorldIds(), [0, 2, 12]);
  assert.strictEqual(model.hasLiveWorld(1), false);
  assert.strictEqual(model.hasLiveWorld(12), true);
  assert.deepStrictEqual(assertOk(model.getSuccessors(0, 'a'), 'succ 0 a'), [12]);
  assert.deepStrictEqual(assertOk(model.getSuccessors(2), 'succ 2 all'), [0, 2]);
  assertErr(model.getTrueAtoms(1), 'UNKNOWN_WORLD_ID', 'null slot atoms');
  assertErr(model.getTrueAtoms(-1), 'INVALID_WORLD_ID', 'negative world id');
  assertErr(model.getTrueAtoms(1.5), 'INVALID_WORLD_ID', 'float world id');

  const roundTrip = schemaV1.encodeModelV1(model);
  assert.strictEqual(roundTrip.worlds[1], null);
  assert.strictEqual(roundTrip.worlds[12].trueAtoms[0], 'q');
  console.log('PASS: sparse slots, null positions, and multi-digit targets preserved.');
}

// 4. Unicode / punctuation raw identifiers & exact set identity
{
  const unicodeDoc = {
    format: 'bapal-model',
    version: 1,
    worlds: [
      {
        trueAtoms: ['a,b', 'α', '🚀', 'e\u0301', 'P'],
        transitions: [
          { target: 0, agent: 'a,b' },
          { target: 0, agent: 'a' },
          { target: 0, agent: 'b' },
        ],
      },
      {
        trueAtoms: ['b', 'a'],
        transitions: [],
      },
    ],
  };
  const model = assertOk(schemaV1.decodeModelV1(unicodeDoc), 'unicode raw identifiers');
  assert.strictEqual(assertOk(model.isAtomTrue(0, 'a,b'), 'comma atom'), true);
  assert.strictEqual(assertOk(model.isAtomTrue(0, 'a'), 'single a'), false);
  assert.strictEqual(assertOk(model.isAtomTrue(0, 'p'), 'case sensitive P vs p'), false);
  assert.strictEqual(assertOk(model.isAtomTrue(0, ' P'), 'no trim'), false);
  assert.strictEqual(assertOk(model.isAtomTrue(0, '\u00e9'), 'no Unicode NFC folding'), false);
  assert.strictEqual(assertOk(model.isAtomTrue(0, 'e\u0301'), 'exact NFD match'), true);
  assert.strictEqual(assertOk(model.isAtomTrue(1, 'a'), 'world 1 a'), true);
  assert.strictEqual(assertOk(model.isAtomTrue(1, 'a,b'), 'world 1 a,b'), false);

  // Reject isolated UTF-16 surrogate
  const badSurrogate = {
    format: 'bapal-model',
    version: 1,
    worlds: [{ trueAtoms: ['\uD800'], transitions: [] }],
  };
  assertErr(schemaV1.decodeModelV1(badSurrogate), 'INVALID_IDENTIFIER', 'isolated surrogate');
  console.log('PASS: raw Unicode/punctuation identifiers and exact set identity.');
}

// 5. Active domain, nested restrictions, cross-model rejection & filtered successors
{
  const docA = {
    format: 'bapal-model',
    version: 1,
    worlds: [
      { trueAtoms: ['p'], transitions: [{ target: 0, agent: 'a' }, { target: 2, agent: 'a' }, { target: 3, agent: 'b' }] },
      null,
      { trueAtoms: ['q'], transitions: [{ target: 0, agent: 'a' }, { target: 3, agent: 'a' }] },
      { trueAtoms: [], transitions: [{ target: 0, agent: 'b' }] },
    ],
  };
  const docB = {
    format: 'bapal-model',
    version: 1,
    worlds: [{ trueAtoms: ['p'], transitions: [] }],
  };
  const modelA = assertOk(schemaV1.decodeModelV1(docA), 'modelA');
  const modelB = assertOk(schemaV1.decodeModelV1(docB), 'modelB');

  const d0 = core.fullDomain(modelA);
  assert.deepStrictEqual(assertOk(core.domainWorlds(modelA, d0), 'd0 worlds'), [0, 2, 3]);
  assert.strictEqual(assertOk(core.domainSize(modelA, d0), 'd0 size'), 3);
  assert.strictEqual(assertOk(core.isDomainEmpty(modelA, d0), 'd0 non-empty'), false);

  // Cross-model rejection
  assertErr(core.domainWorlds(modelB, d0), 'DOMAIN_MODEL_MISMATCH', 'cross-model domainWorlds');
  assertErr(core.restrict(modelB, d0, [0]), 'DOMAIN_MODEL_MISMATCH', 'cross-model restrict');

  // Nested restrictions preserve original IDs
  const d1 = assertOk(core.restrict(modelA, d0, [3, 0, 3]), 'd1');
  assert.deepStrictEqual(assertOk(core.domainWorlds(modelA, d1), 'd1 worlds'), [0, 3]);
  assert.deepStrictEqual(assertOk(core.domainSuccessors(modelA, d1, 0, 'a'), 'd1 succ 0 a'), [0]);
  assert.deepStrictEqual(assertOk(core.domainSuccessors(modelA, d1, 0), 'd1 succ 0 all'), [0, 3]);
  assertErr(core.domainSuccessors(modelA, d1, 2, 'a'), 'WORLD_NOT_IN_DOMAIN', 'world 2 excluded from d1');
  assertErr(core.restrict(modelA, d1, [2]), 'WORLD_NOT_IN_DOMAIN', 'cannot add back excluded world 2');
  assertErr(core.restrict(modelA, d1, [-1]), 'INVALID_WORLD_ID', 'negative retained id');

  // Restrict to empty domain
  const dEmpty = assertOk(core.restrict(modelA, d1, []), 'dEmpty');
  assert.strictEqual(assertOk(core.isDomainEmpty(modelA, dEmpty), 'dEmpty'), true);
  assert.strictEqual(assertOk(core.domainSize(modelA, dEmpty), 'dEmpty size'), 0);
  assert.deepStrictEqual(assertOk(core.domainWorlds(modelA, dEmpty), 'dEmpty worlds'), []);
  assertErr(core.domainSuccessors(modelA, dEmpty, 0), 'WORLD_NOT_IN_DOMAIN', 'empty domain succ');

  // Original snapshot unchanged
  assert.deepStrictEqual(modelA.getLiveWorldIds(), [0, 2, 3]);
  console.log('PASS: active domains, nested restrictions, and filtered successors.');
}

// 6. Empty model handling
{
  const emptyDoc = { format: 'bapal-model', version: 1, worlds: [] };
  const emptyModel = assertOk(schemaV1.decodeModelV1(emptyDoc), 'empty model');
  const d = core.fullDomain(emptyModel);
  assert.strictEqual(emptyModel.slotCount, 0);
  assert.strictEqual(emptyModel.liveCount, 0);
  assert.strictEqual(assertOk(core.isDomainEmpty(emptyModel, d), 'empty model domain'), true);

  const allNullDoc = { format: 'bapal-model', version: 1, worlds: [null, null] };
  const allNullModel = assertOk(schemaV1.decodeModelV1(allNullDoc), 'all null model');
  assert.strictEqual(allNullModel.slotCount, 2);
  assert.strictEqual(allNullModel.liveCount, 0);
  assert.strictEqual(assertOk(core.isDomainEmpty(allNullModel, core.fullDomain(allNullModel)), 'all null domain'), true);
  console.log('PASS: empty model and all-null model handling.');
}

// 7. Expanded differential check against legacy MPL.SchemaV1
{
  const throwingModelDoc = {
    format: 'bapal-model',
    version: 1,
    get worlds() {
      throw new Error('boom worlds');
    },
  };
  const throwingFormulaDoc = {
    format: 'bapal-formula',
    version: 1,
    get formula() {
      throw new Error('boom formula');
    },
  };
  const cyclicNode = { type: 'not', operand: null };
  cyclicNode.operand = cyclicNode;

  const modelCases = [
    // Valid boundary cases
    { format: 'bapal-model', version: 1, worlds: [] },
    { format: 'bapal-model', version: 1, worlds: [null] },
    { format: 'bapal-model', version: 1, worlds: [null, null, null] },
    {
      format: 'bapal-model',
      version: 1,
      worlds: [
        { trueAtoms: ['q', 'p'], transitions: [{ target: 2, agent: 'b' }, { target: 0, agent: 'a' }] },
        null,
        { trueAtoms: [], transitions: [] },
      ],
    },
    {
      format: 'bapal-model',
      version: 1,
      worlds: [
        {
          trueAtoms: ['🚀', 'e\u0301', '\u00e9', 'a,b', 'a/b', 'a~b', ' ', 'P', 'p'],
          transitions: [
            { target: 0, agent: 'β' },
            { target: 0, agent: 'α' },
            { target: 0, agent: 'a,b' },
          ],
        },
      ],
    },
    // Invalid top-level & property cases
    null,
    undefined,
    42,
    'bapal-model',
    [],
    {},
    { version: 1, worlds: [] },
    { format: 'other', version: 1, worlds: [] },
    { format: 123, version: 1, worlds: [] },
    { format: 'bapal-model', worlds: [] },
    { format: 'bapal-model', version: '1', worlds: [] },
    { format: 'bapal-model', version: 1.5, worlds: [] },
    { format: 'bapal-model', version: NaN, worlds: [] },
    { format: 'bapal-model', version: 0, worlds: [] },
    { format: 'bapal-model', version: 2, worlds: [] },
    { format: 'bapal-model', version: -1, worlds: [] },
    { format: 'bapal-model', version: 1 },
    { format: 'bapal-model', version: 1, worlds: [], extra: true },
    { format: 'bapal-model', version: 1, worlds: {} },
    { format: 'bapal-model', version: 1, worlds: 'none' },
    // Invalid world / atom / transition cases
    { format: 'bapal-model', version: 1, worlds: [undefined] },
    { format: 'bapal-model', version: 1, worlds: [42] },
    { format: 'bapal-model', version: 1, worlds: [[]] },
    { format: 'bapal-model', version: 1, worlds: [{}] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [], extra: 1 }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: 'p', transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: {} }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [''], transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [123], transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: ['\uD800'], transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: ['\uDC00'], transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: ['a\uD800b'], transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: ['p', 'p'], transitions: [] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [null] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{}] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 0 }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 0, agent: 'a', extra: 1 }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: '0', agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 0.5, agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: NaN, agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: Infinity, agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: Number.MAX_SAFE_INTEGER + 1, agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: -1, agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 0, agent: '' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 0, agent: '\uD800' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 0, agent: 'a' }, { target: 0, agent: 'a' }] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 1, agent: 'a' }] }, null] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: 5, agent: 'a' }] }] },
    // Multiple errors must preserve the legacy first diagnostic.
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [''], transitions: [{}] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: [], transitions: [{ target: -1, agent: 'a' }, {}] }] },
    { format: 'bapal-model', version: 1, worlds: [{ trueAtoms: ['p', 'p'], transitions: [] }, {}] },
    throwingModelDoc,
  ];

  const formulaCases = [
    // Valid boundary cases covering every constructor
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: 'p_0' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'not', operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'box', operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'diamond', operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'bapal', operand: { type: 'knowledge', agents: ['a', 'b', 'a'], operand: { type: 'atom', name: 'p_1' } } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'and', left: { type: 'atom', name: 'p' }, right: { type: 'or', left: { type: 'atom', name: 'q' }, right: { type: 'iff', left: { type: 'atom', name: 'r' }, right: { type: 'atom', name: 's' } } } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'announcement', precondition: { type: 'atom', name: 'p' }, body: { type: 'implies', left: { type: 'box', operand: { type: 'atom', name: 'p' } }, right: { type: 'diamond', operand: { type: 'not', operand: { type: 'atom', name: 'q' } } } } } },
    // Invalid top-level & node cases
    null,
    undefined,
    [],
    {},
    { version: 1, formula: { type: 'atom', name: 'p' } },
    { format: 'bapal-model', version: 1, formula: { type: 'atom', name: 'p' } },
    { format: 'bapal-formula', formula: { type: 'atom', name: 'p' } },
    { format: 'bapal-formula', version: '1', formula: { type: 'atom', name: 'p' } },
    { format: 'bapal-formula', version: 2, formula: { type: 'atom', name: 'p' } },
    { format: 'bapal-formula', version: 1 },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: 'p' }, extra: true },
    { format: 'bapal-formula', version: 1, formula: null },
    { format: 'bapal-formula', version: 1, formula: [] },
    { format: 'bapal-formula', version: 1, formula: {} },
    { format: 'bapal-formula', version: 1, formula: { type: 'unknown' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: 'p', extra: 1 } },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: '' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: 'bad-name' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: 'α' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'atom', name: 123 } },
    { format: 'bapal-formula', version: 1, formula: { type: 'not' } },
    { format: 'bapal-formula', version: 1, formula: { type: 'not', operand: { type: 'atom', name: 'p' }, extra: 1 } },
    { format: 'bapal-formula', version: 1, formula: { type: 'knowledge', agents: 'a', operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'knowledge', agents: [], operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'knowledge', agents: ['ab'], operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'knowledge', agents: ['-'], operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'knowledge', agents: [1], operand: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'announcement', precondition: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: { type: 'and', left: { type: 'atom', name: 'p' } } },
    { format: 'bapal-formula', version: 1, formula: cyclicNode },
    throwingFormulaDoc,
  ];

  // The permanent integrated gate requires all 73 baseline corpus entries.
  const corpusPath = path.join(root, 'conformance/v1/core-corpus.jsonl');
  let corpusCasesLoaded = 0;
  assert.ok(fs.existsSync(corpusPath), "Required baseline conformance corpus is missing");
  {
    const lines = fs.readFileSync(corpusPath, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      const entry = JSON.parse(line);
      modelCases.push(entry.model);
      formulaCases.push(entry.formula);
      corpusCasesLoaded++;
    }
  }

  assert.strictEqual(corpusCasesLoaded, 73, "Expected all 73 baseline corpus entries");

  for (let i = 0; i < modelCases.length; i++) {
    const doc = modelCases[i];
    const leg = LegacySchemaV1.validateModelDocument(doc);
    const nxt = schemaV1.decodeModelV1(doc);
    assert.strictEqual(nxt.ok, leg.ok, `model differential ok mismatch at case ${i}`);
    if (leg.ok) {
      assert.deepStrictEqual(schemaV1.encodeModelV1(nxt.value), clonePlain(leg.canonicalDocument));
      const legStr = LegacySchemaV1.canonicalStringify(doc);
      const nxtStr = schemaV1.canonicalStringifyV1(doc);
      assert.strictEqual(nxtStr.ok, true);
      assert.strictEqual(nxtStr.value.json, legStr.json);
    } else {
      assert.strictEqual(nxt.error.code, leg.error.code, `model differential error code mismatch at case ${i}: ${nxt.error.code} vs ${leg.error.code}`);
      assert.strictEqual(nxt.error.path, leg.error.path, `model differential error path mismatch at case ${i}: ${nxt.error.path} vs ${leg.error.path}`);
    }
  }

  for (let i = 0; i < formulaCases.length; i++) {
    const doc = formulaCases[i];
    const leg = LegacySchemaV1.validateFormulaDocument(doc);
    const nxt = schemaV1.decodeFormulaV1(doc);
    assert.strictEqual(nxt.ok, leg.ok, `formula differential ok mismatch at case ${i}`);
    if (leg.ok) {
      assert.deepStrictEqual(schemaV1.encodeFormulaV1(nxt.value), clonePlain(leg.canonicalDocument));
      const legStr = LegacySchemaV1.canonicalStringify(doc);
      const nxtStr = schemaV1.canonicalStringifyV1(doc);
      assert.strictEqual(nxtStr.ok, true);
      assert.strictEqual(nxtStr.value.json, legStr.json);
    } else {
      assert.strictEqual(nxt.error.code, leg.error.code, `formula differential error code mismatch at case ${i}: ${nxt.error.code} vs ${leg.error.code}`);
      assert.strictEqual(nxt.error.path, leg.error.path, `formula differential error path mismatch at case ${i}: ${nxt.error.path} vs ${leg.error.path}`);
    }
  }
  console.log(
    `PASS: expanded differential parity with legacy MPL.SchemaV1 (${modelCases.length} model cases, ${formulaCases.length} formula cases, including ${corpusCasesLoaded} corpus entries).`
  );
}

// 8. F-1 Adversarial regression: no mutable internal state exposure across ALL exported modules
{
  const allModules = [
    ['core/index', core],
    ['core/model', modelModule],
    ['core/domain', domainModule],
    ['core/ast', astModule],
    ['core/errors', errorsModule],
    ['core/signature', signatureModule],
    ['core/input', inputModule],
    ['adapters/schema-v1', schemaV1],
  ];

  for (const [modName, mod] of allModules) {
    assert.strictEqual(typeof mod.getModelInternal, 'undefined', `${modName} must not export getModelInternal`);
    assert.strictEqual(typeof mod.MODEL_INTERNALS, 'undefined', `${modName} must not export MODEL_INTERNALS`);
    assert.strictEqual(typeof mod.DOMAIN_INTERNALS, 'undefined', `${modName} must not export DOMAIN_INTERNALS`);
    for (const exportKey of Object.keys(mod)) {
      assert.ok(!exportKey.startsWith('_'), `${modName} must not export internal helper ${exportKey}`);
    }
  }

  const snap = assertOk(
    core.buildLegacyModelSnapshot([{ trueAtoms: ['p'], transitions: [{ target: 0, agent: 'a' }] }]),
    'f1 snapshot'
  );
  const dom = core.fullDomain(snap);

  assert.strictEqual(Object.isFrozen(snap), true, 'ModelSnapshot instance must be frozen');
  assert.strictEqual(Object.isFrozen(dom), true, 'Domain instance must be frozen');
  assert.deepStrictEqual(Object.getOwnPropertySymbols(snap), [], 'ModelSnapshot must not expose own symbol properties');
  assert.deepStrictEqual(Object.getOwnPropertySymbols(dom), [], 'Domain must not expose own symbol properties');
  for (const key of Object.getOwnPropertyNames(snap)) {
    const val = snap[key];
    assert.ok(!(val instanceof Set) && !(val instanceof Map) && !Array.isArray(val), `ModelSnapshot.${key} must not expose mutable collection`);
  }
  // Valuation accessors remain mutually consistent
  assert.strictEqual(assertOk(snap.isAtomTrue(0, 'p'), 'f1 isAtomTrue'), true);
  assert.deepStrictEqual(assertOk(snap.getTrueAtoms(0), 'f1 getTrueAtoms'), ['p']);
  console.log('PASS: F-1 regression — zero mutable internal state exposure across all modules.');
}

// 9. F-2 Adversarial regression: unchecked model/domain construction, invalid/duplicate domain IDs, runtime bypass
{
  // No unchecked static factories on classes
  assert.strictEqual(typeof core.ModelSnapshot._createFromValidatedSlots, 'undefined');
  assert.strictEqual(typeof modelModule.ModelSnapshot._createFromValidatedSlots, 'undefined');
  assert.strictEqual(typeof core.Domain._create, 'undefined');
  assert.strictEqual(typeof domainModule.Domain._create, 'undefined');

  for (const prop of Object.getOwnPropertyNames(core.ModelSnapshot)) {
    assert.ok(!prop.startsWith('_'), `ModelSnapshot must not expose static helper ${prop}`);
  }
  for (const prop of Object.getOwnPropertyNames(core.Domain)) {
    assert.ok(!prop.startsWith('_'), `Domain must not expose static helper ${prop}`);
  }

  // Runtime constructor bypass attempts after TypeScript compilation must throw TypeError
  assert.throws(() => new core.ModelSnapshot({}), TypeError);
  assert.throws(() => new core.ModelSnapshot(Symbol('ModelSnapshot.construct'), {}), TypeError);
  assert.throws(() => new core.Domain({}), TypeError);
  assert.throws(() => new core.Domain(Symbol('Domain.construct'), {}), TypeError);

  // Forged prototype instances cannot bypass invariants
  const forgedModel = Object.create(core.ModelSnapshot.prototype);
  const forgedDomain = Object.create(core.Domain.prototype);
  assert.strictEqual(core.isModelSnapshot(forgedModel), false);
  assert.throws(() => forgedModel.slotCount, TypeError);
  assert.throws(() => forgedModel.getTrueAtoms(0), TypeError);
  assert.throws(() => core.fullDomain(forgedModel), TypeError);
  assert.throws(() => core.fullDomain({ getLiveWorldIds: () => [99, 99, -1] }), TypeError);

  const realModel = assertOk(
    core.buildLegacyModelSnapshot([
      { trueAtoms: ['p'], transitions: [{ target: 2, agent: 'a' }] },
      null,
      { trueAtoms: ['q'], transitions: [] },
    ]),
    'f2 realModel'
  );
  const d0 = core.fullDomain(realModel);
  assertErr(core.domainWorlds(realModel, forgedDomain), 'DOMAIN_MODEL_MISMATCH', 'forged domain rejected');
  assertErr(core.domainWorlds(forgedModel, d0), 'DOMAIN_MODEL_MISMATCH', 'forged model rejected');
  assertErr(core.restrict(realModel, forgedDomain, [0]), 'DOMAIN_MODEL_MISMATCH', 'restrict forged domain');

  // Invalid and duplicate domain IDs via restrict
  assertErr(core.restrict(realModel, d0, [99, 99, -1]), 'WORLD_NOT_IN_DOMAIN', 'invalid world 99 rejected');
  assertErr(core.restrict(realModel, d0, [-1, 0]), 'INVALID_WORLD_ID', 'negative id rejected');
  assertErr(core.restrict(realModel, d0, [1]), 'WORLD_NOT_IN_DOMAIN', 'null slot 1 rejected');
  assertErr(core.restrict(realModel, d0, [NaN]), 'INVALID_WORLD_ID', 'NaN id rejected');
  assertErr(core.restrict(realModel, d0, [1.5]), 'INVALID_WORLD_ID', 'float id rejected');
  assertErr(core.restrict(realModel, d0, ['0']), 'INVALID_WORLD_ID', 'string id rejected');
  const deduped = assertOk(core.restrict(realModel, d0, [2, 0, 2, 0]), 'dedupe valid ids');
  assert.deepStrictEqual(assertOk(core.domainWorlds(realModel, deduped), 'deduped worlds'), [0, 2]);
  console.log('PASS: F-2 regression — unchecked construction, runtime bypass, and invalid/duplicate domain IDs blocked.');
}

// 10. F-2 Adversarial regression: caller-owned array aliasing across direct core constructors
{
  const callerAtoms = ['q', 'p'];
  const callerTransition = { target: 0, agent: 'a' };
  const callerTransitions = [callerTransition];
  const callerWorld = { trueAtoms: callerAtoms, transitions: callerTransitions };
  const callerWorlds = [callerWorld];

  const model = assertOk(core.buildLegacyModelSnapshot(callerWorlds), 'caller-owned model');
  callerAtoms.push('evil');
  callerTransition.target = 99;
  callerTransition.agent = 'evil';
  callerTransitions.push({ target: 0, agent: 'z' });
  callerWorlds.push({ trueAtoms: ['x'], transitions: [] });
  callerWorlds[0] = null;

  assert.strictEqual(model.slotCount, 1);
  assert.strictEqual(model.liveCount, 1);
  assert.deepStrictEqual(assertOk(model.getTrueAtoms(0), 'aliased atoms check'), ['p', 'q']);
  assert.deepStrictEqual(assertOk(model.getTransitions(0), 'aliased transitions check'), [{ target: 0, agent: 'a' }]);

  const d0 = core.fullDomain(model);
  const callerRetained = [0];
  const d1 = assertOk(core.restrict(model, d0, callerRetained), 'caller-owned retained');
  callerRetained.push(99);
  callerRetained[0] = -1;
  assert.deepStrictEqual(assertOk(core.domainWorlds(model, d1), 'aliased domain check'), [0]);

  const callerAgents = ['a'];
  const f = assertOk(
    core.createFormulaFromNode({ type: 'knowledge', agents: callerAgents, operand: { type: 'atom', name: 'p' } }),
    'caller-owned formula'
  );
  callerAgents.push('b');
  assert.deepStrictEqual(f.formula.agents, ['a']);
  console.log('PASS: F-2 regression — caller-owned array aliasing cannot mutate snapshots, domains, or formulas.');
}

// 11. F-3 Adversarial regression: validation/copy consistency (single-read capture against switching getters)
{
  // 11a. createFormulaFromNode atom.name switching getter
  let atomNameReads = 0;
  const switchingAtomNode = {
    type: 'atom',
    get name() {
      atomNameReads++;
      return atomNameReads === 1 ? 'p' : 'bad-name!';
    },
  };
  const atomRes = assertOk(core.createFormulaFromNode(switchingAtomNode), 'single-read atom name');
  assert.strictEqual(atomNameReads, 1, 'atom.name must be read strictly once');
  assert.strictEqual(atomRes.formula.name, 'p', 'stored atom name must match the single validated read');

  // 11b. createFormulaFromNode knowledge.agents element switching getter
  let agentReads = 0;
  const switchingAgents = [];
  Object.defineProperty(switchingAgents, 0, {
    enumerable: true,
    get() {
      agentReads++;
      return agentReads === 1 ? 'a' : 'INVALID_AGENT';
    },
  });
  const knoRes = assertOk(
    core.createFormulaFromNode({ type: 'knowledge', agents: switchingAgents, operand: { type: 'atom', name: 'p' } }),
    'single-read knowledge agent'
  );
  assert.strictEqual(agentReads, 1, 'knowledge.agents[0] must be read strictly once');
  assert.deepStrictEqual(knoRes.formula.agents, ['a']);

  // 11c. buildLegacyModelSnapshot transition target/agent switching getters
  let targetReads = 0;
  let relAgentReads = 0;
  const switchingTransition = {
    get target() {
      targetReads++;
      return targetReads === 1 ? 0 : 999;
    },
    get agent() {
      relAgentReads++;
      return relAgentReads === 1 ? 'a' : '';
    },
  };
  const modelRes = assertOk(
    core.buildLegacyModelSnapshot([{ trueAtoms: ['p'], transitions: [switchingTransition] }]),
    'single-read model transition'
  );
  assert.strictEqual(targetReads, 1, 'transition.target must be read strictly once');
  assert.strictEqual(relAgentReads, 1, 'transition.agent must be read strictly once');
  assert.deepStrictEqual(assertOk(modelRes.getTransitions(0), 'captured transition'), [{ target: 0, agent: 'a' }]);

  // 11d. canonicalStringifyV1 format switching getter
  let formatReads = 0;
  const switchingDoc = {
    get format() {
      formatReads++;
      return formatReads === 1 ? 'bapal-formula' : 'bapal-model';
    },
    version: 1,
    formula: { type: 'atom', name: 'p' },
  };
  const canonRes = assertOk(schemaV1.canonicalStringifyV1(switchingDoc), 'single-read canonicalStringifyV1 format');
  assert.strictEqual(formatReads, 1, 'document.format must be read strictly once in canonicalStringifyV1');
  assert.strictEqual(canonRes.json, '{"format":"bapal-formula","version":1,"formula":{"type":"atom","name":"p"}}');
  console.log('PASS: F-3 regression — single-read capture prevents validation/copy TOCTOU inconsistency.');
}

// 12. F-3 Adversarial regression: malformed input error handling (no unhandled exceptions)
{
  const revocable = Proxy.revocable({ format: 'bapal-model', version: 1, worlds: [] }, {});
  revocable.revoke();

  const throwingGetterObj = {
    get type() {
      throw new Error('throwing type');
    },
    get format() {
      throw new Error('throwing format');
    },
  };

  // createFormulaFromNode malformed inputs
  assertErr(core.createFormulaFromNode(throwingGetterObj), 'DOCUMENT_ACCESS_FAILED', 'throwing formula node');
  assertErr(core.createFormulaFromNode(revocable.proxy), 'DOCUMENT_ACCESS_FAILED', 'revoked proxy formula node');
  assertErr(core.createFormulaFromNode(null, 123), 'INVALID_NODE', 'null formula node with non-string rootPath');

  // buildLegacyModelSnapshot malformed inputs
  assertErr(core.buildLegacyModelSnapshot(null), 'INVALID_WORLDS', 'null rawWorlds');
  assertErr(core.buildLegacyModelSnapshot(undefined), 'INVALID_WORLDS', 'undefined rawWorlds');
  assertErr(core.buildLegacyModelSnapshot({}), 'INVALID_WORLDS', 'object rawWorlds');
  assertErr(core.buildLegacyModelSnapshot([42]), 'INVALID_WORLD', 'primitive world');
  assertErr(core.buildLegacyModelSnapshot([{}]), 'INVALID_TRUE_ATOMS', 'missing trueAtoms');
  assertErr(core.buildLegacyModelSnapshot([{ trueAtoms: 'p', transitions: [] }]), 'INVALID_TRUE_ATOMS', 'string trueAtoms');
  assertErr(core.buildLegacyModelSnapshot([{ trueAtoms: [], transitions: null }]), 'INVALID_TRANSITIONS', 'null transitions');
  assertErr(core.buildLegacyModelSnapshot([{ trueAtoms: [], transitions: [null] }]), 'INVALID_TRANSITION', 'null transition');
  assertErr(
    core.buildLegacyModelSnapshot([{ get trueAtoms() { throw new Error('boom'); }, transitions: [] }]),
    'DOCUMENT_ACCESS_FAILED',
    'throwing trueAtoms getter'
  );

  // restrict & domain helpers malformed inputs
  const m = assertOk(core.buildLegacyModelSnapshot([{ trueAtoms: ['p'], transitions: [] }]), 'm');
  const d = core.fullDomain(m);
  assertErr(core.restrict(m, d, null), 'INVALID_WORLD_ID', 'null retained');
  assertErr(core.restrict(m, d, {}), 'INVALID_WORLD_ID', 'object retained');
  const throwingRetained = [];
  Object.defineProperty(throwingRetained, 0, {
    enumerable: true,
    get() {
      throw new Error('boom retained');
    },
  });
  assertErr(core.restrict(m, d, throwingRetained), 'DOCUMENT_ACCESS_FAILED', 'throwing retained getter');
  assertErr(core.domainWorlds(null, d), 'DOMAIN_MODEL_MISMATCH', 'null model in domainWorlds');
  assertErr(core.domainSize(m, null), 'DOMAIN_MODEL_MISMATCH', 'null domain in domainSize');
  assertErr(core.isDomainEmpty(m, undefined), 'DOMAIN_MODEL_MISMATCH', 'undefined domain in isDomainEmpty');
  assertErr(core.domainContains(m, 123, 0), 'DOMAIN_MODEL_MISMATCH', 'primitive domain in domainContains');
  assertErr(core.domainSuccessors(m, {}, 0), 'DOMAIN_MODEL_MISMATCH', 'object domain in domainSuccessors');

  // canonicalStringifyV1 throwing getters & revoked proxy
  assertErr(schemaV1.canonicalStringifyV1(throwingGetterObj), 'DOCUMENT_ACCESS_FAILED', 'throwing format in canonicalStringifyV1');
  assertErr(schemaV1.canonicalStringifyV1(revocable.proxy), 'DOCUMENT_ACCESS_FAILED', 'revoked proxy in canonicalStringifyV1');
  assertErr(schemaV1.decodeModelV1(revocable.proxy), 'DOCUMENT_ACCESS_FAILED', 'revoked proxy in decodeModelV1');
  assertErr(schemaV1.decodeFormulaV1(revocable.proxy), 'DOCUMENT_ACCESS_FAILED', 'revoked proxy in decodeFormulaV1');
  console.log('PASS: F-3 regression — all Result-returning APIs return typed errors without unhandled exceptions.');
}

// 13. F-4 / F-5 Regression: reproducible build configuration & fresh-build execution
{
  const tsconfig = JSON.parse(fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8'));
  assert.strictEqual(tsconfig.compilerOptions.strict, true, 'tsconfig strict must be true');
  assert.strictEqual(tsconfig.compilerOptions.noEmitOnError, true, 'tsconfig noEmitOnError must be true');
  assert.strictEqual(tsconfig.compilerOptions.outDir, './dist', 'tsconfig outDir must be ./dist');

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const tsVersion = pkg.devDependencies && pkg.devDependencies.typescript;
  assert.ok(typeof tsVersion === 'string' && /^\d+\.\d+\.\d+$/.test(tsVersion), `typescript must be pinned to an exact version, got ${tsVersion}`);
  assert.ok(pkg.scripts.build.includes('tsc'), 'build script must invoke tsc');
  assert.ok(pkg.scripts['check:core-r1'].includes('npm run build'), 'check:core-r1 must build freshly before running tests');
  assert.ok(pkg.scripts['check:stage0'].includes('scripts/check-all.js'), 'check:stage0 must preserve Stage 0 regression suite');
  assert.ok(
    pkg.scripts['check:all'].includes('check:stage0') && pkg.scripts['check:all'].includes('check:core-r1'),
    'check:all must aggregate Stage 0 and Round 1.1 core checks'
  );

  const gitignorePath = path.join(root, '.gitignore');
  assert.ok(fs.existsSync(gitignorePath), '.gitignore must exist');
  const gitignore = fs.readFileSync(gitignorePath, 'utf8');
  assert.ok(/(^|\n)dist\/?(\r?\n|$)/.test(gitignore), '.gitignore must ignore dist/');
  assert.ok(/(^|\n)node_modules\/?(\r?\n|$)/.test(gitignore), '.gitignore must ignore node_modules/');

  const localTsc = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  const tscBin = fs.existsSync(localTsc) ? localTsc : 'tsc';
  const tscProbe = spawnSync(tscBin, ['--version'], { encoding: 'utf8' });
  assert.strictEqual(tscProbe.status, 0, 'The pinned TypeScript compiler must be available.');
  assert.strictEqual(tscProbe.stdout.trim(), `Version ${tsVersion}`, 'Compiler version must match the pin.');
  if (!tscProbe.error && tscProbe.status === 0) {
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'bapal-r1-fresh-build-'));
    try {
      const compile = spawnSync(tscBin, ['-p', path.join(root, 'tsconfig.json'), '--outDir', tmpOut], {
        encoding: 'utf8',
      });
      assert.strictEqual(compile.status, 0, `Fresh tsc compile failed:\n${compile.stdout}\n${compile.stderr}`);
      const freshAdapter = require(path.join(tmpOut, 'adapters', 'schema-v1.js'));
      const smoke = assertOk(
        freshAdapter.decodeModelV1({
          format: 'bapal-model',
          version: 1,
          worlds: [{ trueAtoms: ['p'], transitions: [{ target: 0, agent: 'a' }] }],
        }),
        'fresh-compiled smoke test'
      );
      assert.strictEqual(smoke.liveCount, 1);
      console.log(`PASS: F-4/F-5 regression — build policy verified and live fresh tsc compile passed (${tscProbe.stdout.trim()}).`);
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  }
}

// 14. Independent follow-up regressions: compound invalid JSON and non-Error throws.
{
  const docs = [
    [{ trueAtoms: [''], transitions: [{}] }],
    [{ trueAtoms: [], transitions: [{ target: -1, agent: 'a' }, {}] }],
    [{ trueAtoms: ['p', 'p'], transitions: [] }, {}],
  ];
  const expected = [
    ['INVALID_IDENTIFIER', '/worlds/0/trueAtoms/0'],
    ['NEGATIVE_TARGET', '/worlds/0/transitions/0/target'],
    ['DUPLICATE_ATOM', '/worlds/0/trueAtoms/1'],
  ];
  for (let i = 0; i < docs.length; i++) {
    const doc = { format: 'bapal-model', version: 1, worlds: docs[i] };
    const error = assertErr(schemaV1.decodeModelV1(doc), expected[i][0], 'compound invalid document');
    assert.strictEqual(error.path, expected[i][1]);
  }
  const uninspectable = Object.create(null);
  const throwing = () => { throw uninspectable; };
  assertErr(core.createFormulaFromNode({type:'atom', get name(){return throwing();}}), 'DOCUMENT_ACCESS_FAILED', 'non-Error throw in AST');
  assertErr(schemaV1.decodeModelV1({format:'bapal-model', version:1, get worlds(){return throwing();}}), 'DOCUMENT_ACCESS_FAILED', 'non-Error throw in model');
  assertErr(schemaV1.decodeFormulaV1({format:'bapal-formula',version:1,get formula(){return throwing();}}), 'DOCUMENT_ACCESS_FAILED', 'non-Error throw in formula');
  assertErr(schemaV1.canonicalStringifyV1({get format(){return throwing();}}), 'DOCUMENT_ACCESS_FAILED', 'non-Error throw in canonicalization');
  assertErr(core.buildLegacyModelSnapshot([{get trueAtoms(){return throwing();},transitions:[]}]), 'DOCUMENT_ACCESS_FAILED', 'non-Error throw in builder');
  const m = assertOk(core.buildLegacyModelSnapshot([{trueAtoms:[],transitions:[]}]), 'valid model');
  const d = core.fullDomain(m);
  const retained = []; Object.defineProperty(retained, 0, {get:throwing});
  assertErr(core.restrict(m,d,retained), 'DOCUMENT_ACCESS_FAILED', 'non-Error throw in restriction');
  const fake = new Proxy([], {get(t,k){return k === 'length' ? -1 : Reflect.get(t,k);}});
  assertErr(schemaV1.decodeModelV1({format:'bapal-model',version:1,worlds:fake}), 'DOCUMENT_ACCESS_FAILED', 'invalid array length');
  assertErr(core.buildLegacyModelSnapshot([{trueAtoms:fake,transitions:[]}]), 'DOCUMENT_ACCESS_FAILED', 'invalid atom array length');
  assertErr(core.buildLegacyModelSnapshot([{trueAtoms:[],transitions:fake}]), 'DOCUMENT_ACCESS_FAILED', 'invalid transition array length');
  assertErr(core.createFormulaFromNode({type:'knowledge',agents:fake,operand:{type:'atom',name:'p'}}), 'DOCUMENT_ACCESS_FAILED', 'invalid agent array length');
  assertErr(core.restrict(m,d,fake), 'DOCUMENT_ACCESS_FAILED', 'invalid retained array length');
  console.log('PASS: compound invalid JSON preserves first diagnostic; arbitrary thrown values and invalid array lengths are rejected.');
}

console.log('\nPASS: all Round 1.1 core and adversarial regression tests passed.');
