#!/usr/bin/env node
// Independent seeded differential replay: valid and compound-invalid JSON,
// canonical byte parity, stable slots and domain-filtered successors.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const core = require('../dist/core'), next = require('../dist/adapters/schema-v1');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const ctx = { FormulaParser: require(path.join(root, 'lib/formula-parser.min.js')), console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/MPL.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/schema-v1.js'), 'utf8'), ctx);
const legacy = ctx.MPL.SchemaV1;
let seed = 0x1a2b2026;
const rnd = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
const choose = a => a[rnd(a.length)], atoms = ['p', 'q', 'p_1', '__proto__', 'a,b', 'α', '😀', 'e\u0301', 'é'], agents = ['a', 'b', 'ab', 'α', '😀', '__proto__'];
const modelDoc = worlds => ({ format: 'bapal-model', version: 1, worlds });
const formulaDoc = formula => ({ format: 'bapal-formula', version: 1, formula });
function model() { const n = rnd(10), w = Array.from({ length: n }, () => rnd(5) === 0 ? null : { trueAtoms: [], transitions: [] }); const live = w.flatMap((a, i) => a ? [i] : []); for (const a of w) {
    if (!a)
        continue;
    for (const p of atoms)
        if (rnd(4) === 0)
            a.trueAtoms.push(p);
    for (const k of live)
        for (const ag of agents)
            if (rnd(12) === 0)
                a.transitions.push({ target: k, agent: ag });
    a.trueAtoms.reverse();
    a.transitions.reverse();
} return modelDoc(w); }
function corruptModel(doc) {
    if (!doc.worlds.length)
        doc.worlds.push({ trueAtoms: [], transitions: [] });
    const i = rnd(doc.worlds.length);
    switch (rnd(13)) {
        case 0:
            doc.worlds[i] = null;
            break;
        case 1:
            doc.worlds[i] = {};
            break;
        case 2:
            doc.worlds[i] = 42;
            break;
        case 3:
            doc.worlds[i] = { trueAtoms: ['', 'p'], transitions: [{}] };
            break;
        case 4:
            doc.worlds[i] = { trueAtoms: ['p', 'p'], transitions: [] };
            break;
        case 5:
            doc.worlds[i] = { trueAtoms: [12], transitions: [{ agent: 'a' }] };
            break;
        case 6:
            doc.worlds[i] = { trueAtoms: [], transitions: [{ target: -1, agent: 'a' }, {}] };
            break;
        case 7:
            doc.worlds[i] = { trueAtoms: [], transitions: [{ target: 1e20, agent: 'a' }] };
            break;
        case 8:
            doc.worlds[i] = { trueAtoms: [], transitions: [{ target: 100, agent: 'a' }] };
            break;
        case 9:
            doc.worlds[i] = { trueAtoms: [], transitions: [{ target: 0, agent: '' }] };
            break;
        case 10:
            doc.worlds[i] = { trueAtoms: [], transitions: [{ target: 0, agent: 'a' }, { target: 0, agent: 'a' }] };
            break;
        case 11:
            doc.worlds[i] = { trueAtoms: [], transitions: [], extra: 0 };
            break;
        case 12:
            doc.worlds[i] = { trueAtoms: [], transitions: [{ target: 0, agent: 'a', extra: true }] };
            break;
    }
}
function ast(d) { const t = d ? rnd(11) : 0; const sub = () => ast(d - 1); if (t === 0)
    return { type: 'atom', name: choose(['p', 'q', 'p_1', '__proto__', 'constructor', '12', '_']) }; if (t <= 4)
    return { type: ['not', 'box', 'diamond', 'bapal'][t - 1], operand: sub() }; if (t === 5)
    return { type: 'knowledge', agents: Array.from({ length: 1 + rnd(5) }, () => choose(['a', 'b', '0', '_'])), operand: sub() }; if (t === 6)
    return { type: 'announcement', precondition: sub(), body: sub() }; return { type: ['and', 'or', 'implies', 'iff'][t - 7], left: sub(), right: sub() }; }
function corruptFormula(doc) {
    const nodes = [];
    const visit = x => { if (!x || typeof x !== 'object')
        return; nodes.push(x); for (const k of ['operand', 'precondition', 'body', 'left', 'right'])
        if (k in x)
            visit(x[k]); };
    visit(doc.formula);
    const n = choose(nodes);
    switch (rnd(8)) {
        case 0:
            delete n.type;
            break;
        case 1:
            n.type = 'bad';
            break;
        case 2:
            n.extra = true;
            break;
        case 3:
            n.type = 'atom';
            n.name = 'bad-name';
            break;
        case 4:
            n.type = 'knowledge';
            n.agents = [];
            break;
        case 5:
            delete n[choose(['name', 'operand', 'agents', 'left', 'right', 'precondition', 'body'])];
            break;
        case 6:
            n.type = 0;
            break;
        case 7:
            if ('agents' in n)
                n.agents = ['ab'];
            else
                n.extra = 0;
            break;
    }
}
const counts = { model: { accepted: 0, rejected: 0 }, formula: { accepted: 0, rejected: 0 }, domainSuccessors: 0 };
function compare(doc, kind) { const a = kind === 'model' ? legacy.validateModelDocument(doc) : legacy.validateFormulaDocument(doc); const b = kind === 'model' ? next.decodeModelV1(doc) : next.decodeFormulaV1(doc); assert.equal(b.ok, a.ok, JSON.stringify(doc)); if (!a.ok) {
    counts[kind].rejected++;
    assert.equal(b.error.code, a.error.code, JSON.stringify(doc));
    assert.equal(b.error.path, a.error.path, JSON.stringify(doc));
    return;
} counts[kind].accepted++; const canon = kind === 'model' ? next.encodeModelV1(b.value) : next.encodeFormulaV1(b.value); assert.equal(JSON.stringify(canon), JSON.stringify(a.canonicalDocument)); assert.equal(next.canonicalStringifyV1(doc).value.json, legacy.canonicalStringify(doc).json); if (kind === 'model') {
    const m = b.value;
    const live = doc.worlds.flatMap((a, i) => a ? [i] : []);
    assert.deepEqual(m.getLiveWorldIds(), live);
    const active = live.filter(() => rnd(2) === 0);
    const d = core.restrict(m, core.fullDomain(m), active).value;
    assert.deepEqual(core.domainWorlds(m, d).value, active);
    for (const w of active) {
        for (const ag of [...agents, undefined]) {
            const expect = [...new Set(doc.worlds[w].transitions.filter(t => active.includes(t.target) && (ag === undefined || t.agent === ag)).map(t => t.target))].sort((a, b) => a - b);
            assert.deepEqual(core.domainSuccessors(m, d, w, ag).value, expect);
            counts.domainSuccessors++;
        }
        for (const p of atoms)
            assert.equal(m.isAtomTrue(w, p).value, doc.worlds[w].trueAtoms.includes(p));
    }
} }
for (let i = 0; i < 5000; i++) {
    const m = model(), f = formulaDoc(ast(4));
    for (let j = 0, n = rnd(4); j < n; j++)
        corruptModel(m);
    for (let j = 0, n = rnd(4); j < n; j++)
        corruptFormula(f);
    compare(m, 'model');
    compare(f, 'formula');
}
console.log('PASS: independent seeded parity, seed 0x1a2b2026, 5000 models + 5000 formulas.');
console.log(JSON.stringify(counts));
