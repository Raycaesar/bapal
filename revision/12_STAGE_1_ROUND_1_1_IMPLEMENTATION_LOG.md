# Stage 1 Round 1.1 Implementation Log (Post-Review Focused Repair)

**Date:** 2026-12-01
**Baseline commit:** `f81bf5c50b440523a6791cbb6d830c58a28ac6af` (`bapal-core`)
**Scope:** Round 1.1 — Typed AST, immutable Model Schema v1 snapshot, active-domain operations, v1 boundary adapters, pinned TypeScript configuration, generated-artifact policy, and permanent Round 1.1 + adversarial/differential checks (incorporating focused repairs F-1 through F-5).
**Out-of-scope untouched:** `js/MPL.js`, `js/app.js`, `js/schema-v1.js`, `js/s5-policy.js`, `index.html`, `zh.html`, `schemas/*`, `oracle/*`, `conformance/*`, `scripts/check-all.js`, and all historical `audit/*` files remain unmodified.

## 1. Round 1.1 Source Package Files

- `.gitignore` — Excludes generated build artifacts (`dist/`) and `node_modules/` from Git tracking.
- `package.json` — Pinned `typescript@5.8.3` devDependency (zero runtime dependencies), clean fresh-build `build` / `typecheck` / `check:core-r1` scripts, Stage 0 `check:stage0` script, and aggregate `check:all` (`npm run check:stage0 && npm run check:core-r1`).
- `tsconfig.json` — Strict TypeScript compiler configuration (`strict: true`, `noImplicitAny: true`, `strictNullChecks: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`, `noEmitOnError: true`, `target: ES2022`, `module: CommonJS`, `outDir: ./dist`).
- `core/errors.ts` — Discriminated `Result<T>` and `CoreError` / `CoreErrorCode` boundary types.
- `core/signature.ts` — Signature profile boundary types (`legacy-v1` active; `explicit-v2` reserved for Round 1.3).
- `core/ast.ts` — Immutable Formula Schema v1 AST (`createFormulaFromNode`, `formulaToCanonicalV1Document`) with single-read property capture and exception-safe `Result` boundary handling.
- `core/model.ts` — Immutable `ModelSnapshot` backed by a module-private `WeakMap` and guarded at runtime by a module-private construction `Symbol` (`MODEL_CONSTRUCT_TOKEN`). Exposes no internal state accessor (`getModelInternal` is strictly module-private) and no unchecked static constructor. Exports pure boolean predicate `isModelSnapshot`.
- `core/domain.ts` — `Domain` handle bound to its owning `ModelSnapshot`, guarded at runtime by a module-private construction `Symbol` (`DOMAIN_CONSTRUCT_TOKEN`) with no unchecked `_create` factory, strict `isModelSnapshot` check in `fullDomain`, and exception-safe `restrict`.
- `core/index.ts` — Public Round 1.1 core barrel exports (zero internal helpers or mutable state accessors).
- `adapters/schema-v1.ts` — Zero-browser-global Schema v1 adapter (`decodeModelV1`, `encodeModelV1`, `decodeFormulaV1`, `encodeFormulaV1`, `canonicalStringifyV1`) with single-read property capture across all fields (including single-read `document.format` dispatch in `canonicalStringifyV1`) and full `try/catch` boundary safety.
- `scripts/check-core-round1-1.js` — Permanent Round 1.1 verification suite covering original Sections 1–6, expanded differential Schema v1 parity (including all 73 `conformance/v1/core-corpus.jsonl` entries), and minimized adversarial regressions for F-1 through F-5.
- `revision/12_STAGE_1_ROUND_1_1_IMPLEMENTATION_LOG.md` — This implementation and repair log.

## 2. Generated-Artifact & Git Ignore Policy (F-4)

- **Authoritative source:** TypeScript files under `core/**/*.ts` and `adapters/**/*.ts` are the sole authoritative source for the Stage 1 core.
- **Excluded generated artifacts:** `dist/` and `node_modules/` are listed in `.gitignore` and must NOT be committed to Git or shipped as manually edited JavaScript.
- **Reproducible builds & lockfile:** `package.json` pins `"typescript": "5.8.3"` and `tsconfig.json` enables `"noEmitOnError": true`. `npm run build` deletes `dist/` first (`npm run clean`) and runs `tsc -p tsconfig.json`. `npm run check:core-r1` invokes `npm run build` before running `node scripts/check-core-round1-1.js`, ensuring tests always evaluate freshly compiled JavaScript.
- **Lockfile (`package-lock.json`):** Tracked in Git once generated in the owner's networked environment via `npm install` (followed by `npm ci` in CI). **Limitation:** Because this offline sandbox has no `typescript` package installed and outbound network access is disabled, `package-lock.json` was NOT fabricated and `tsc` compilation was NOT executed here.

## 3. Focused Repairs Summary (F-1 through F-5)

| Finding | Root Cause | Implemented Repair |
| --- | --- | --- |
| **F-1** | `core/model.ts` exported `getModelInternal()`, exposing mutable `Set`/`Map` backing state (`trueAtomSet`, `liveWorldSet`, `successorsByAgent`). | Removed `export` from `getModelInternal` so it is strictly module-private. Audited all 7 modules (`core/*`, `adapters/*`) to confirm zero exported mutable backing collections or `_`-prefixed internal helpers. |
| **F-2** | `ModelSnapshot._createFromValidatedSlots()`, `Domain._create()`, unguarded runtime constructors after TS compilation, and unguarded `fullDomain()` allowed invalid/duplicate IDs and caller-owned array aliasing. | Removed `_createFromValidatedSlots` and `_create`. Gated `ModelSnapshot` and `Domain` constructors with module-private `Symbol` tokens initialized via ES2022 `static {}` blocks (throwing `TypeError` on direct `new` in compiled JS). Added `isModelSnapshot` runtime guard in `fullDomain()` and `resolveDomainForModel()`. Deep-copied and froze all caller-owned arrays/objects in `buildLegacyModelSnapshot`, `restrict`, and `createFormulaFromNode`. |
| **F-3** | Repeated reads of untrusted properties (e.g., `node.name` in `createFormulaFromNode`, `t.target`/`t.agent` in `buildLegacyModelSnapshot`, `document.format` in `canonicalStringifyV1`) allowed getter-switching TOCTOU inconsistency; missing `try/catch` and shape checks allowed unhandled exceptions in Result-returning APIs. | Captured every untrusted property and array element strictly once into local `const` bindings before validation and copying (including single-read `format` dispatch in `canonicalStringifyV1`). Added full runtime shape validation and `try/catch` returning typed `CoreError` (`DOCUMENT_ACCESS_FAILED`, `INVALID_WORLDS`, `INVALID_WORLD`, `INVALID_TRUE_ATOMS`, `INVALID_TRANSITIONS`, `INVALID_TRANSITION`, `INVALID_WORLD_ID`, `DOMAIN_MODEL_MISMATCH`) across all public Result-returning functions while preserving Schema v1 behavior for ordinary valid JSON documents. |
| **F-4** | `tsconfig.json` lacked `noEmitOnError`, `package.json` did not rebuild before `check:core-r1`, `dist/` was shipped as manually emitted JS without `.gitignore`, and no lockfile existed. | Pinned `typescript@5.8.3` in `package.json`, enabled `noEmitOnError: true` in `tsconfig.json`, added `.gitignore` excluding `dist/` and `node_modules/`, wired `check:core-r1` through `npm run build` (`clean` + `tsc`), and removed manually emitted `dist/` from the source package. Explicitly documented that `tsc` compilation and `package-lock.json` generation are pending in the owner's networked environment. |
| **F-5** | Missing adversarial regressions for F-1–F-4, small Schema v1 differential set, and `check:all` omitted Round 1.1 checks. | Added Sections 8–13 to `scripts/check-core-round1-1.js` covering all 8 required adversarial regression categories; expanded Section 7 differential parity to 130 model cases and 112 formula cases (including all 73 `conformance/v1/core-corpus.jsonl` entries) checking `ok`, `error.code`, `error.path`, `canonicalDocument`, and `canonicalStringify` JSON; wired `npm run check:all` to run `npm run check:stage0 && npm run check:core-r1` while leaving `scripts/check-all.js` untouched. |

## 4. Verification Executed vs. Pending in Owner Environment

### Executed in Offline Sandbox (`Node v18.20.4`, `npm 9.2.0`, `@babel/core 7.20.12` local type-stripping only)

To test the repaired TypeScript sources at runtime in the offline sandbox where `tsc` is absent, the 7 `.ts` files were temporarily transpiled to `/tmp` overlay `dist/` using `@babel/core` + `@babel/preset-typescript` + `@babel/plugin-transform-modules-commonjs` (Babel strips types only; it does NOT perform TypeScript static type-checking).

- `node scripts/check-core-round1-1.js` — **PASS** (13/13 sections: Sections 1–6 core semantics, Section 7 expanded differential parity across 130 model cases + 112 formula cases including all 73 `conformance/v1/core-corpus.jsonl` entries, Sections 8–12 F-1/F-2/F-3 adversarial regressions, Section 13 build-policy config checks passed with live `tsc` compile explicitly reported `SKIP`).
- `node scripts/check-all.js` — **PASS** (all 7 existing Stage 0 baseline checks passed with zero Stage 0 files modified).
- `git status --short` — Confirmed zero modifications to any tracked Stage 0 file and confirmed `dist/` is ignored by `.gitignore`.

### Pending Execution in Owner's Networked Environment (TypeScript 5.8.3)

1. `npm install` — Install pinned `typescript@5.8.3` and generate authentic `package-lock.json` (commit `package-lock.json`).
2. `npm run typecheck` — Verify strict `tsc@5.8.3` static type-checking (`--noEmit`) with `noEmitOnError`, `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`.
3. `npm run build` — Verify clean `dist/` compilation via `tsc@5.8.3`.
4. `npm run check:core-r1` — Verify fresh-build execution of all 13 sections of `scripts/check-core-round1-1.js` (including the live `tsc` fresh-compile check in Section 13).
5. `npm run check:all` — Verify the full aggregate suite (Stage 0 + fresh-build Round 1.1).

**Note:** Independent certification is not claimed; final TypeScript 5.8.3 compilation, lockfile generation, and full aggregate verification must be confirmed in the owner's environment.

---

## 5. Independent follow-up review and narrow repair (2026-12-01)

The preceding sections are the implementer's historical report for the second
submission; they are preserved verbatim. This addendum records a subsequent
assistant review and the corrected candidate, not an independent Work Max audit
or an unconditional repository-level certification.

Baseline: `f81bf5c50b440523a6791cbb6d830c58a28ac6af` (`bapal-core`). The
submitted ZIP and standalone implementation log were inspected; the two copies
of the implementation log were byte-identical. The repository branch still
resolved to the baseline at the time of the read-only review. No GitHub files,
commits, or branches were created or changed.

### 5.1 Findings and disposition

| ID | Verified residual issue or gate | Disposition in corrected source |
| --- | --- | --- |
| R11-A | F-1/F-2 previously exposed mutable backing collections and unchecked runtime construction. | Neon repairs confirmed: module-private WeakMaps, guarded constructors, frozen/copy-owned outputs, genuine owner checks and deduplicated subset domains. No further change to these mechanisms. |
| R11-B | A separate adapter shape pass changes the first error for compound-invalid ordinary JSON. | Interleave exact document-shape and value checks in the model traversal, retaining the original direct typed builder's shape policy. The new fully validating `decodeV1Worlds` entry point is not an unchecked factory. |
| R11-C | `String(error)` or `error.message` in a catch block can itself throw. | Introduce `core/input.ts` with a total best-effort exception description; all affected Result boundaries now return `DOCUMENT_ACCESS_FAILED` even for uninspectable thrown values. |
| R11-D | A Proxy over an array can supply a negative or nonintegral length and silently produce an empty/partial model, formula, or domain. | Capture length once; require an integer in the JavaScript array-length range. Invalid length returns a typed access error. |
| R11-E | Integrated tests could skip the baseline corpus or compiler probe. | Require all 73 entries, the pinned compiler version and a fresh compile; add compound-error, non-Error-throw and array-length regressions. Add a deterministic generated differential replay to `check:core-r1`. |
| R11-F | Authentic npm lockfile and complete owner-environment gate. | OPEN: no registry cache/network in the review environment. Do not fabricate the lockfile. Owner must generate and verify it before commit. |

Minimal compound-invalid JSON counterexample: a world containing `trueAtoms: ['']`
and `transitions: [{}]`. The actual frozen legacy validator returns
`INVALID_IDENTIFIER` at `/worlds/0/trueAtoms/0`, whereas the Neon submission
returned `MISSING_PROPERTY` at `/worlds/0/transitions/0/target`. The corrected
candidate returns the legacy diagnostic. Two further minimized examples cover
an earlier negative target and an earlier duplicate atom, respectively.

The ordinary JSON compatibility contract is distinct from defensive handling of
accessor-bearing JS objects. The latter uses a single-read observed snapshot,
not a guarantee that arbitrary Proxy behavior describes its underlying target.
Runtime alias safety concerns ordinary callers with untampered JS intrinsics;
this module is not an isolation sandbox for arbitrary code that replaces
language intrinsics, module exports, or class prototypes. Evaluation APIs in
Round 1.2 must explicitly enforce their validated-input preconditions. No
performance/resource-limit guarantee is added here.

### 5.2 Independently executed evidence

- Node `v22.16.0`, npm `10.9.2`, installed TypeScript **5.8.3** (matches the
  package pin; installed globally rather than by a new npm registry install).
- Original Neon second submission: `npm run typecheck` and `npm run build`
  passed. All original 13 test sections passed in the validator-only harness.
  Differential counts: 130 model documents, 112 formula documents, 73 corpus
  entries. The new independent counterexamples nonetheless reproduced.
- Corrected candidate: strict `npm run typecheck`, clean `npm run build`,
  generated JS syntax check, and all 14 supplied/extended test sections passed
  in the validator-only harness. Differential counts: **133 model documents,
  112 formula documents, 73 corpus entries**, with exact accepted canonical JSON
  and rejected first error code/path parity.
- Frozen legacy validator was retrieved from the exact baseline ref and
  transferred losslessly: Git blob `4ab4cff0886600fb4be38618405bd3142e84417f`,
  SHA-256 `7a29b93d11e45ca8261047b9b73175ed931beff42ce65a8c0f42f6bcdf9f6b76`.
  Corpus Git blob `1764413e94bfbf253724d99280626b0f0f0cf88a`, SHA-256
  `082341406c9b0cd50271e19c395801aff1e83229b6aaa19002b41e42396abc5a`.
  Both hashes were checked locally against the retrieved bytes. The actual
  `validateModelDocument`, `validateFormulaDocument`, and `canonicalStringify`
  functions were executed without modification. The temporary harness supplied
  an initialization-only dummy `MPL.Model` because the full frozen browser
  module was not mounted; the validators exercised do not invoke that dummy.
  The shipped scripts retain the normal full-repository loader.
- Independent seeded differential replay (`0x1a2b2026`): **5,000 model
  documents** (1,376 accepted, 3,624 rejected), **5,000 formula documents**
  (1,454 accepted, 3,546 rejected), and **16,534 domain-successor comparisons**;
  zero mismatches. This includes compound-invalid cases, sparse worlds, exact
  Unicode identifiers, canonical bytes, formula constructor variants, and
  domain restriction against direct set filtering. Replay script is
  `scripts/check-core-round1-1-generated.js`, wired to `check:core-r1`.

### 5.3 Corrected package and integration gate

The source-only corrected package adds `core/input.ts` and the generated
replay script and modifies only the new Round 1.1 files. No existing Stage 0
runtime, schema, browser, oracle, corpus, CI, or historical audit file is shipped
or changed. The temporary harness and retrieved baseline files are excluded
from the package, as are `dist/` and `node_modules/`.

An offline attempt at `npm install --package-lock-only --offline --ignore-scripts
--no-audit --no-fund` failed with `ENOTCACHED`. No lockfile is supplied. Full
Stage 0 regressions and the normal repository loader were not independently
executed in this review environment. The earlier implementer's reported Stage 0
results are historical evidence, not a substitute for an integrated run.

Before committing, apply the corrected package to a clean checkout of the
baseline, generate `package-lock.json` using the real npm registry, run `npm ci`,
`npm run typecheck`, `npm run check:all`, the independent oracle core/sensitivity
checks, and the FAST profile. Check the staged file inventory and whitespace.
Archive the implementation log with the source. Do not include generated output.
The next round remains out of scope until these gates pass. No claim of a fully
independently certified or mathematically proved implementation is made.
