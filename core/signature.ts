/**
 * Signature profile boundary types for Stage 1.
 *
 * Round 1.1 implements only the legacy open-vocabulary profile ("legacy-v1").
 * "explicit-v2" is reserved as a design boundary for Round 1.3.
 */
export type Profile = 'legacy-v1' | 'explicit-v2';

export interface LegacySignatureProfile {
  readonly profile: 'legacy-v1';
}

export interface ExplicitSignatureProfile {
  readonly profile: 'explicit-v2';
  readonly atoms: readonly string[];
  readonly agents: readonly string[];
}

export type ModelSignature = LegacySignatureProfile | ExplicitSignatureProfile;

export const LEGACY_V1_SIGNATURE: LegacySignatureProfile = Object.freeze({
  profile: 'legacy-v1',
});
