import type { Spatial3DState } from '../types/daw';

export interface Cartesian3D {
  x: number; // +Right, -Left
  y: number; // +Up, -Down
  z: number; // +Front, -Back (AudioListener forward is -Z in Web Audio)
}

export interface BinauralCueResult {
  itdSeconds: number; // positive = sound arrives at Right ear earlier (source on right)
  gainLeft: number;
  gainRight: number;
  headShadowCutoffLeftHz: number;
  headShadowCutoffRightHz: number;
  distanceAttenuation: number;
}

/**
 * Converts spherical listener coordinates (Azimuth deg, Elevation deg, Distance m)
 * into Web Audio right-handed 3D Cartesian coordinates (Forward = -Z, Right = +X, Up = +Y).
 */
export function sphericalToCartesian(
  azimuthDeg: number,
  elevationDeg: number,
  distanceM: number
): Cartesian3D {
  const azRad = (azimuthDeg * Math.PI) / 180;
  const elRad = (elevationDeg * Math.PI) / 180;
  const r = Math.max(0.25, distanceM);

  const cosEl = Math.cos(elRad);
  const x = r * cosEl * Math.sin(azRad);
  const y = r * Math.sin(elRad);
  const z = -r * cosEl * Math.cos(azRad);

  return { x, y, z };
}

/**
 * Woodworth spherical-head Interaural Time Difference (ITD) model.
 * headRadiusM ~ 0.0875m, speedOfSound = 343 m/s.
 * Positive azimuth (+90 deg = right) yields positive ITD (left ear delayed).
 */
export function computeWoodworthItdSeconds(
  azimuthDeg: number,
  headRadiusM = 0.0875
): number {
  const speedOfSound = 343.0;
  const wrapped = ((azimuthDeg + 180) % 360 + 360) % 360 - 180;
  const sign = wrapped >= 0 ? 1 : -1;
  const absTheta = Math.abs(wrapped);
  // Fold front/back symmetry onto [0, 90] for Woodworth path around sphere
  const thetaRad = ((absTheta > 90 ? 180 - absTheta : absTheta) * Math.PI) / 180;
  const itd = (headRadiusM / speedOfSound) * (thetaRad + Math.sin(thetaRad));
  return sign * itd;
}

/**
 * Computes binaural ILD gains, head-shadowing low-pass frequencies, and inverse-distance rolloff.
 */
export function computeBinauralCues(
  azimuthDeg: number,
  elevationDeg: number,
  distanceM: number
): BinauralCueResult {
  const azRad = (azimuthDeg * Math.PI) / 180;
  const elFactor = Math.cos((elevationDeg * Math.PI) / 180);
  const lateral = Math.sin(azRad) * elFactor; // -1 (Left) .. +1 (Right)

  const distanceAttenuation = 1 / Math.max(1, distanceM * 0.65 + 0.35);
  const ildDb = lateral * 7.5; // up to +/-7.5 dB head shadow
  const gainLeft = Math.pow(10, -Math.max(0, ildDb) / 20) * distanceAttenuation;
  const gainRight = Math.pow(10, -Math.max(0, -ildDb) / 20) * distanceAttenuation;

  // Far-ear head-shadowing cutoff drops from 18kHz down to ~3.2kHz
  const headShadowCutoffLeftHz =
    lateral > 0 ? 18000 - lateral * 14200 : 18000;
  const headShadowCutoffRightHz =
    lateral < 0 ? 18000 - Math.abs(lateral) * 14200 : 18000;

  return {
    itdSeconds: computeWoodworthItdSeconds(azimuthDeg),
    gainLeft,
    gainRight,
    headShadowCutoffLeftHz,
    headShadowCutoffRightHz,
    distanceAttenuation,
  };
}

/**
 * Computes multichannel VBAP speaker bed gains for 5.1, 7.1, or 7.1.4 Atmos ADM beds.
 */
export function computeSurroundSpeakerGains(
  azimuthDeg: number,
  elevationDeg: number,
  mode: Spatial3DState['mode']
): Record<string, number> {
  const azRad = (azimuthDeg * Math.PI) / 180;
  const elNorm = Math.max(0, Math.min(1, elevationDeg / 90));
  const bedWeight = mode === 'atmos-7.1.4' ? 1 - elNorm * 0.7 : 1;
  const heightWeight = mode === 'atmos-7.1.4' ? elNorm : 0;

  const front = Math.max(0, Math.cos(azRad));
  const rear = Math.max(0, -Math.cos(azRad));
  const right = Math.max(0, Math.sin(azRad));
  const left = Math.max(0, -Math.sin(azRad));
  const center = Math.max(0, 1 - Math.abs(azimuthDeg) / 45);

  const gains: Record<string, number> = {
    L: Math.min(1, (front * (1 - center * 0.6) + left * 0.85) * bedWeight),
    R: Math.min(1, (front * (1 - center * 0.6) + right * 0.85) * bedWeight),
    C: Math.min(1, center * front * bedWeight),
    LFE: 0.15,
    Ls: Math.min(1, (rear * 0.7 + left * 0.75) * bedWeight),
    Rs: Math.min(1, (rear * 0.7 + right * 0.75) * bedWeight),
  };

  if (mode === 'surround-7.1' || mode === 'atmos-7.1.4') {
    gains.Lrs = Math.min(1, rear * (0.6 + left * 0.4) * bedWeight);
    gains.Rrs = Math.min(1, rear * (0.6 + right * 0.4) * bedWeight);
  }

  if (mode === 'atmos-7.1.4') {
    gains.Ltf = Math.min(1, (front * 0.7 + left * 0.6) * heightWeight);
    gains.Rtf = Math.min(1, (front * 0.7 + right * 0.6) * heightWeight);
    gains.Ltr = Math.min(1, (rear * 0.7 + left * 0.6) * heightWeight);
    gains.Rtr = Math.min(1, (rear * 0.7 + right * 0.6) * heightWeight);
  }

  return gains;
}
