import * as THREE from 'three';
import { WebGpuFluidComputeBackend } from './webgpuFluidCompute';

export type VolumeEmitterMode = 'fire' | 'smoke' | 'explosion';

export interface VolumeEmitterSettings {
  mode: VolumeEmitterMode;
  rise: number;
  spread: number;
  turbulence: number;
  size: number;
  density: number;
  buoyancy: number;
  dissipation: number;
  vorticity: number;
  particleCount: number;
  gravity: number;
  drag: number;
  restitution: number;
}

export interface VolumeFluidRig {
  settings: VolumeEmitterSettings;
  readonly backend: 'WebGPU compute' | 'CPU stable-fluids';
  step(deltaSeconds: number): void;
  dispose(): void;
}

/**
 * A bounded 3D stable-fluids solver for real-time fire and smoke previews.
 * Velocities are stored in grid-cells per second; scalars use cell-centred
 * samples. Semi-Lagrangian advection, pressure projection, buoyancy and
 * vorticity confinement keep the simulation stable at interactive frame rates.
 */
export class StableFluidVolumeSimulation {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly density: Float32Array;
  readonly temperature: Float32Array;
  readonly fuel: Float32Array;
  readonly oxygen: Float32Array;
  readonly soot: Float32Array;
  readonly u: Float32Array;
  readonly v: Float32Array;
  readonly w: Float32Array;
  private readonly pressure: Float32Array;
  private readonly divergence: Float32Array;
  private readonly u0: Float32Array;
  private readonly v0: Float32Array;
  private readonly w0: Float32Array;
  private readonly density0: Float32Array;
  private readonly temperature0: Float32Array;
  private readonly fuel0: Float32Array;
  private readonly oxygen0: Float32Array;
  private readonly soot0: Float32Array;
  private readonly scratchA: Float32Array;
  private readonly curlX: Float32Array;
  private readonly curlY: Float32Array;
  private readonly curlZ: Float32Array;
  private readonly curlMagnitude: Float32Array;
  private elapsed = 0;
  private explosionImpulseApplied = false;
  private textSourceMask: Float32Array | null = null;

  constructor(nx = 18, ny = 32, nz = 18) {
    this.nx = Math.max(10, Math.min(32, Math.round(nx)));
    this.ny = Math.max(12, Math.min(48, Math.round(ny)));
    this.nz = Math.max(10, Math.min(32, Math.round(nz)));
    const count = this.nx * this.ny * this.nz;
    const allocate = () => new Float32Array(count);
    this.density = allocate();
    this.temperature = allocate();
    this.fuel = allocate();
    this.oxygen = allocate();
    this.oxygen.fill(1);
    this.soot = allocate();
    this.u = allocate();
    this.v = allocate();
    this.w = allocate();
    this.pressure = allocate();
    this.divergence = allocate();
    this.u0 = allocate();
    this.v0 = allocate();
    this.w0 = allocate();
    this.density0 = allocate();
    this.temperature0 = allocate();
    this.fuel0 = allocate();
    this.oxygen0 = allocate();
    this.soot0 = allocate();
    this.scratchA = allocate();
    this.curlX = allocate();
    this.curlY = allocate();
    this.curlZ = allocate();
    this.curlMagnitude = allocate();
  }

  reset(): void {
    for (const field of [
      this.density, this.temperature, this.fuel, this.oxygen, this.soot, this.u, this.v, this.w,
      this.pressure, this.divergence, this.u0, this.v0, this.w0,
      this.density0, this.temperature0, this.fuel0, this.scratchA,
      this.curlX, this.curlY, this.curlZ, this.curlMagnitude,
    ]) field.fill(0);
    this.oxygen.fill(1);
    this.elapsed = 0;
    this.explosionImpulseApplied = false;
  }

  /** Seed a 3D fluid volume from a text alpha mask for timeline pyro effects. */
  seedFromTextMask(alpha: ArrayLike<number>, width: number, height: number, mode: 'fire' | 'smoke'): void {
    if (width < 1 || height < 1 || alpha.length < width * height) {
      throw new RangeError('Text alpha mask dimensions do not match its data.');
    }
    this.reset();
    this.textSourceMask = new Float32Array(this.density.length);
    for (let z = 1; z < this.nz - 1; z++) {
      for (let y = 1; y < this.ny - 1; y++) {
        for (let x = 1; x < this.nx - 1; x++) {
          const px = Math.round(((x - 1) / Math.max(1, this.nx - 3)) * (width - 1));
          const py = Math.round((1 - (y - 1) / Math.max(1, this.ny - 3)) * (height - 1));
          const mask = THREE.MathUtils.clamp(Number(alpha[py * width + px]) / 255, 0, 1);
          const i = this.index(x, y, z);
          this.textSourceMask[i] = mask;
          this.oxygen[i] = 1;
          if (mode === 'fire') {
            this.fuel[i] = mask * 0.72;
            this.soot[i] = mask * 0.03;
            this.temperature[i] = mask * 2.4;
            this.density[i] = mask * 0.16;
            this.v[i] = mask * 0.35;
          } else {
            this.density[i] = mask * 0.72;
            this.soot[i] = mask * 0.34;
            this.temperature[i] = mask * 0.18;
            this.v[i] = mask * 0.12;
          }
        }
      }
    }
  }

  /** Project the 3D text pyro volume to transparent RGBA pixels for Canvas compositing. */
  writeTextProjection(target: Uint8ClampedArray, width: number, height: number, mode: 'fire' | 'smoke'): void {
    if (width < 1 || height < 1 || target.length < width * height * 4) {
      throw new RangeError('Text fluid projection buffer is too small.');
    }
    for (let py = 0; py < height; py++) {
      const gy = 1 + (1 - py / Math.max(1, height - 1)) * (this.ny - 3);
      for (let px = 0; px < width; px++) {
        const gx = 1 + (px / Math.max(1, width - 1)) * (this.nx - 3);
        let accumR = 0, accumG = 0, accumB = 0, accumA = 0;
        for (let z = 1; z < this.nz - 1; z++) {
          const density = this.sample(this.density, gx, gy, z);
          const heat = THREE.MathUtils.clamp(this.sample(this.temperature, gx, gy, z) / 5, 0, 1);
          const fuel = THREE.MathUtils.clamp(this.sample(this.fuel, gx, gy, z) / 1.8, 0, 1);
          const soot = THREE.MathUtils.clamp(this.sample(this.soot, gx, gy, z) / 1.8, 0, 1);
          let r: number, g: number, b: number, opacity: number;
          if (mode === 'fire') {
            const energy = THREE.MathUtils.clamp(Math.max(heat * 0.92 + fuel * 0.2, density * 0.18 + soot * 0.12), 0, 1);
            const hot = THREE.MathUtils.smoothstep(energy, 0.12, 0.88);
            r = 0.28 + hot * 0.72;
            g = 0.012 + hot * 0.66;
            b = 0.001 + Math.max(0, (hot - 0.58) * 1.5) * 0.72;
            opacity = 1 - Math.exp(-Math.max(0, density * 0.22 + heat * 0.12 + fuel * 0.08) * 0.7);
            opacity = Math.min(0.28, opacity);
          } else {
            const smokeSoot = THREE.MathUtils.clamp(density * 0.38 + soot * 0.72 + heat * 0.06, 0, 0.72);
            r = 0.23 + smokeSoot * 0.48;
            g = 0.25 + smokeSoot * 0.48;
            b = 0.29 + smokeSoot * 0.45;
            opacity = 1 - Math.exp(-Math.max(0, density * 0.72 + soot * 0.68) * 0.055);
            opacity = Math.min(0.16, opacity);
          }
          const contribution = (1 - accumA) * opacity;
          accumR += r * contribution;
          accumG += g * contribution;
          accumB += b * contribution;
          accumA += contribution;
          if (accumA > 0.94) break;
        }
        const offset = (py * width + px) * 4;
        target[offset] = Math.round(THREE.MathUtils.clamp(accumR, 0, 1) * 255);
        target[offset + 1] = Math.round(THREE.MathUtils.clamp(accumG, 0, 1) * 255);
        target[offset + 2] = Math.round(THREE.MathUtils.clamp(accumB, 0, 1) * 255);
        target[offset + 3] = Math.round(THREE.MathUtils.clamp(accumA, 0, 1) * 255);
      }
    }
  }

  private index(x: number, y: number, z: number): number {
    return x + this.nx * (y + this.ny * z);
  }

  private sample(field: Float32Array, x: number, y: number, z: number): number {
    const px = THREE.MathUtils.clamp(x, 1, this.nx - 2);
    const py = THREE.MathUtils.clamp(y, 1, this.ny - 2);
    const pz = THREE.MathUtils.clamp(z, 1, this.nz - 2);
    const x0 = Math.floor(px), y0 = Math.floor(py), z0 = Math.floor(pz);
    const x1 = Math.min(this.nx - 2, x0 + 1);
    const y1 = Math.min(this.ny - 2, y0 + 1);
    const z1 = Math.min(this.nz - 2, z0 + 1);
    const tx = px - x0, ty = py - y0, tz = pz - z0;
    const c00 = THREE.MathUtils.lerp(field[this.index(x0, y0, z0)], field[this.index(x1, y0, z0)], tx);
    const c10 = THREE.MathUtils.lerp(field[this.index(x0, y1, z0)], field[this.index(x1, y1, z0)], tx);
    const c01 = THREE.MathUtils.lerp(field[this.index(x0, y0, z1)], field[this.index(x1, y0, z1)], tx);
    const c11 = THREE.MathUtils.lerp(field[this.index(x0, y1, z1)], field[this.index(x1, y1, z1)], tx);
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(c00, c10, ty), THREE.MathUtils.lerp(c01, c11, ty), tz);
  }

  private advect(
    destination: Float32Array,
    source: Float32Array,
    velocityU: Float32Array,
    velocityV: Float32Array,
    velocityW: Float32Array,
    dt: number,
  ): void {
    destination.fill(0);
    for (let z = 1; z < this.nz - 1; z++) {
      for (let y = 1; y < this.ny - 1; y++) {
        for (let x = 1; x < this.nx - 1; x++) {
          const i = this.index(x, y, z);
          destination[i] = this.sample(source,
            x - velocityU[i] * dt,
            y - velocityV[i] * dt,
            z - velocityW[i] * dt);
        }
      }
    }
  }

  private applyBoundaries(): void {
    for (let z = 0; z < this.nz; z++) {
      for (let y = 0; y < this.ny; y++) {
        this.u[this.index(0, y, z)] = 0;
        this.u[this.index(this.nx - 1, y, z)] = 0;
        this.v[this.index(0, y, z)] = 0;
        this.v[this.index(this.nx - 1, y, z)] = 0;
        this.w[this.index(0, y, z)] = 0;
        this.w[this.index(this.nx - 1, y, z)] = 0;
      }
    }
    for (let z = 0; z < this.nz; z++) {
      for (let x = 0; x < this.nx; x++) {
        this.u[this.index(x, 0, z)] = 0;
        this.u[this.index(x, this.ny - 1, z)] = 0;
        this.v[this.index(x, 0, z)] = 0;
        this.v[this.index(x, this.ny - 1, z)] = 0;
        this.w[this.index(x, 0, z)] = 0;
        this.w[this.index(x, this.ny - 1, z)] = 0;
      }
    }
    for (let y = 0; y < this.ny; y++) {
      for (let x = 0; x < this.nx; x++) {
        this.u[this.index(x, y, 0)] = 0;
        this.u[this.index(x, y, this.nz - 1)] = 0;
        this.v[this.index(x, y, 0)] = 0;
        this.v[this.index(x, y, this.nz - 1)] = 0;
        this.w[this.index(x, y, 0)] = 0;
        this.w[this.index(x, y, this.nz - 1)] = 0;
      }
    }
  }

  private injectSources(dt: number, settings: VolumeEmitterSettings): void {
    const mode = settings.mode;
    if (this.textSourceMask) {
      const wind = THREE.MathUtils.clamp(settings.turbulence, 0, 2);
      for (let z = 1; z < this.nz - 1; z++) {
        for (let y = 1; y < this.ny - 1; y++) {
          for (let x = 1; x < this.nx - 1; x++) {
            const i = this.index(x, y, z);
            const source = this.textSourceMask[i];
            if (source < 0.01) continue;
            if (mode === 'fire') {
              this.fuel[i] = Math.min(1.8, this.fuel[i] + source * dt * 0.62);
              this.temperature[i] = Math.min(5, this.temperature[i] + source * dt * 0.82);
              this.density[i] = Math.min(1.8, this.density[i] + source * dt * 0.12);
              this.v[i] += source * dt * THREE.MathUtils.clamp(settings.rise, 0.3, 5) * 0.34;
            } else {
              this.density[i] = Math.min(1.8, this.density[i] + source * dt * 0.24);
              this.temperature[i] = Math.min(1.2, this.temperature[i] + source * dt * 0.08);
              this.v[i] += source * dt * THREE.MathUtils.clamp(settings.rise, 0.3, 5) * 0.18;
            }
            const phase = this.elapsed * 4.1 + x * 0.73 + y * 0.41 + z * 0.59;
            this.u[i] += Math.sin(phase + z * 0.13) * wind * source * dt * 1.1;
            this.w[i] += Math.cos(phase * 0.91 + x * 0.17) * wind * source * dt * 1.1;
          }
        }
      }
      return;
    }
    if (mode === 'explosion' && this.explosionImpulseApplied && this.elapsed > 0.28) return;
    const cx = (this.nx - 1) * 0.5;
    const cz = (this.nz - 1) * 0.5;
    const cy = mode === 'explosion' ? this.ny * 0.36 : 1.7;
    const spread = THREE.MathUtils.clamp(settings.spread, 0.1, 3.5);
    const radiusX = Math.max(1.35, spread * this.nx * 0.12);
    const radiusZ = Math.max(1.35, spread * this.nz * 0.12);
    const radiusY = mode === 'explosion' ? radiusX : Math.max(1.5, spread * 1.25);
    const pulse = mode === 'explosion' ? Math.max(0, 1 - this.elapsed / 0.28) : 1;
    const wind = THREE.MathUtils.clamp(settings.turbulence, 0, 2);
    for (let z = 1; z < this.nz - 1; z++) {
      for (let y = 1; y < this.ny - 1; y++) {
        for (let x = 1; x < this.nx - 1; x++) {
          const dx = (x - cx) / radiusX;
          const dy = (y - cy) / radiusY;
          const dz = (z - cz) / radiusZ;
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 > 5.5) continue;
          const weight = Math.exp(-r2 * (mode === 'explosion' ? 1.2 : 1.7)) * pulse;
          const i = this.index(x, y, z);
          if (mode === 'smoke') {
            this.density[i] = Math.min(1.6, this.density[i] + weight * dt * 3.4);
            this.soot[i] = Math.min(1.8, this.soot[i] + weight * dt * 1.4);
            this.temperature[i] = Math.min(1.2, this.temperature[i] + weight * dt * 0.95);
          } else if (mode === 'fire') {
            this.fuel[i] = Math.min(1.6, this.fuel[i] + weight * dt * 4.8);
            this.temperature[i] = Math.min(4.5, this.temperature[i] + weight * dt * 5.2);
            this.density[i] = Math.min(1.5, this.density[i] + weight * dt * 0.8);
          } else {
            this.fuel[i] = Math.min(1.8, this.fuel[i] + weight * dt * 3.8);
            this.temperature[i] = Math.min(5.0, this.temperature[i] + weight * dt * 9.0);
            this.density[i] = Math.min(1.8, this.density[i] + weight * dt * 4.2);
            this.soot[i] = Math.min(1.8, this.soot[i] + weight * dt * 0.85);
            const radius = Math.max(0.15, Math.sqrt(r2));
            const impulse = weight * pulse * dt * 16 / radius;
            this.u[i] += dx * impulse;
            this.v[i] += dy * impulse;
            this.w[i] += dz * impulse;
          }
          const phase = this.elapsed * 4.1 + x * 0.73 + y * 0.41 + z * 0.59;
          this.u[i] += Math.sin(phase + z * 0.13) * wind * weight * dt * 1.7;
          this.v[i] += THREE.MathUtils.clamp(settings.rise, 0.3, 5) * 0.72 * weight * dt;
          this.w[i] += Math.cos(phase * 0.91 + x * 0.17) * wind * weight * dt * 1.7;
        }
      }
    }
    if (mode === 'explosion' && this.elapsed + dt >= 0.28) this.explosionImpulseApplied = true;
  }

  private applyCombustion(dt: number, settings: VolumeEmitterSettings): void {
    for (let i = 0; i < this.density.length; i++) {
      // Ambient oxygen diffuses into the plume; fuel oxidation consumes it and creates soot.
      const oxygenMix = THREE.MathUtils.clamp((0.08 + settings.turbulence * 0.08) * dt, 0, 0.025);
      this.oxygen[i] = THREE.MathUtils.clamp(this.oxygen[i] + (1 - this.oxygen[i]) * oxygenMix, 0, 1);
      const fuel = this.fuel[i];
      if (fuel > 0.0001) {
        const reactionRate = 0.28 + this.temperature[i] * 0.32;
        const oxidizerLimit = this.oxygen[i] * 0.62;
        const burn = Math.min(fuel, oxidizerLimit, fuel * reactionRate * dt);
        this.fuel[i] = fuel - burn;
        this.oxygen[i] = Math.max(0, this.oxygen[i] - burn * 0.82);
        this.temperature[i] = Math.min(5, this.temperature[i] + burn * 4.6);
        this.soot[i] = Math.min(1.8, this.soot[i] + burn * (0.28 + (1 - this.oxygen[i]) * 0.2));
        this.density[i] = Math.min(1.8, this.density[i] + burn * 0.28 + this.soot[i] * dt * 0.025);
      }
      // Oxygen-rich hot gas oxidises some soot; cooling and expansion reduce smoke opacity.
      const sootOxidation = Math.max(0, this.oxygen[i] - 0.62) * dt * 0.12;
      this.soot[i] = Math.max(0, this.soot[i] - sootOxidation);
      this.soot[i] *= Math.exp(-dt * 0.12);
      if (settings.mode === 'fire' || settings.mode === 'explosion') {
        const buoyancy = (this.temperature[i] * settings.buoyancy - this.density[i] * 0.2) * 2.1;
        this.v[i] += buoyancy * dt;
      } else {
        this.v[i] += (this.temperature[i] * settings.buoyancy - this.density[i] * 0.12) * dt * 1.4;
      }
    }
  }

  private applyVorticityConfinement(dt: number, strength: number): void {
    const { nx, ny, nz } = this;
    this.curlMagnitude.fill(0);
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = this.index(x, y, z);
      const wx = 0.5 * ((this.w[this.index(x, y + 1, z)] - this.w[this.index(x, y - 1, z)]) -
        (this.v[this.index(x, y, z + 1)] - this.v[this.index(x, y, z - 1)]));
      const wy = 0.5 * ((this.u[this.index(x, y, z + 1)] - this.u[this.index(x, y, z - 1)]) -
        (this.w[this.index(x + 1, y, z)] - this.w[this.index(x - 1, y, z)]));
      const wz = 0.5 * ((this.v[this.index(x + 1, y, z)] - this.v[this.index(x - 1, y, z)]) -
        (this.u[this.index(x, y + 1, z)] - this.u[this.index(x, y - 1, z)]));
      this.curlX[i] = wx;
      this.curlY[i] = wy;
      this.curlZ[i] = wz;
      this.curlMagnitude[i] = Math.hypot(wx, wy, wz);
    }
    const epsilon = THREE.MathUtils.clamp(strength, 0, 2) * 0.65;
    if (epsilon <= 0) return;
    for (let z = 2; z < nz - 2; z++) for (let y = 2; y < ny - 2; y++) for (let x = 2; x < nx - 2; x++) {
      const i = this.index(x, y, z);
      let gx = this.curlMagnitude[this.index(x + 1, y, z)] - this.curlMagnitude[this.index(x - 1, y, z)];
      let gy = this.curlMagnitude[this.index(x, y + 1, z)] - this.curlMagnitude[this.index(x, y - 1, z)];
      let gz = this.curlMagnitude[this.index(x, y, z + 1)] - this.curlMagnitude[this.index(x, y, z - 1)];
      const magnitude = Math.max(1e-5, Math.hypot(gx, gy, gz));
      gx /= magnitude; gy /= magnitude; gz /= magnitude;
      const fx = epsilon * (gy * this.curlZ[i] - gz * this.curlY[i]);
      const fy = epsilon * (gz * this.curlX[i] - gx * this.curlZ[i]);
      const fz = epsilon * (gx * this.curlY[i] - gy * this.curlX[i]);
      this.u[i] += fx * dt;
      this.v[i] += fy * dt;
      this.w[i] += fz * dt;
    }
  }

  private project(iterations = 14): void {
    const { nx, ny, nz } = this;
    this.pressure.fill(0);
    this.divergence.fill(0);
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = this.index(x, y, z);
      this.divergence[i] = -0.5 * (
        this.u[this.index(x + 1, y, z)] - this.u[this.index(x - 1, y, z)] +
        this.v[this.index(x, y + 1, z)] - this.v[this.index(x, y - 1, z)] +
        this.w[this.index(x, y, z + 1)] - this.w[this.index(x, y, z - 1)]
      );
    }
    for (let iteration = 0; iteration < iterations; iteration++) {
      for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
        const i = this.index(x, y, z);
        this.scratchA[i] = (
          this.pressure[this.index(x - 1, y, z)] + this.pressure[this.index(x + 1, y, z)] +
          this.pressure[this.index(x, y - 1, z)] + this.pressure[this.index(x, y + 1, z)] +
          this.pressure[this.index(x, y, z - 1)] + this.pressure[this.index(x, y, z + 1)] +
          this.divergence[i]
        ) / 6;
      }
      this.pressure.set(this.scratchA);
    }
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = this.index(x, y, z);
      this.u[i] -= 0.5 * (this.pressure[this.index(x + 1, y, z)] - this.pressure[this.index(x - 1, y, z)]);
      this.v[i] -= 0.5 * (this.pressure[this.index(x, y + 1, z)] - this.pressure[this.index(x, y - 1, z)]);
      this.w[i] -= 0.5 * (this.pressure[this.index(x, y, z + 1)] - this.pressure[this.index(x, y, z - 1)]);
    }
    this.applyBoundaries();
  }

  private substep(dt: number, settings: VolumeEmitterSettings): void {
    this.injectSources(dt, settings);
    this.applyCombustion(dt, settings);

    this.u0.set(this.u);
    this.v0.set(this.v);
    this.w0.set(this.w);
    this.advect(this.u, this.u0, this.u0, this.v0, this.w0, dt);
    this.advect(this.v, this.v0, this.u0, this.v0, this.w0, dt);
    this.advect(this.w, this.w0, this.u0, this.v0, this.w0, dt);

    this.density0.set(this.density);
    this.temperature0.set(this.temperature);
    this.fuel0.set(this.fuel);
    this.oxygen0.set(this.oxygen);
    this.soot0.set(this.soot);
    this.advect(this.density, this.density0, this.u, this.v, this.w, dt);
    this.advect(this.temperature, this.temperature0, this.u, this.v, this.w, dt);
    this.advect(this.fuel, this.fuel0, this.u, this.v, this.w, dt);
    this.advect(this.oxygen, this.oxygen0, this.u, this.v, this.w, dt);
    this.advect(this.soot, this.soot0, this.u, this.v, this.w, dt);

    this.applyVorticityConfinement(dt, settings.vorticity);
    this.project(14);

    const densityDecay = Math.exp(-THREE.MathUtils.clamp(settings.dissipation, 0.1, 4) * dt * 0.72);
    const heatDecay = Math.exp(-dt * 1.55);
    const fuelDecay = Math.exp(-dt * 0.6);
    for (let i = 0; i < this.density.length; i++) {
      this.density[i] = THREE.MathUtils.clamp(this.density[i] * densityDecay, 0, 1.8);
      this.temperature[i] = THREE.MathUtils.clamp(this.temperature[i] * heatDecay, 0, 5);
      this.fuel[i] = THREE.MathUtils.clamp(this.fuel[i] * fuelDecay, 0, 1.8);
      this.u[i] = THREE.MathUtils.clamp(this.u[i], -26, 26);
      this.v[i] = THREE.MathUtils.clamp(this.v[i], -26, 26);
      this.w[i] = THREE.MathUtils.clamp(this.w[i], -26, 26);
    }
    this.applyBoundaries();
    this.elapsed += dt;
  }

  step(deltaSeconds: number, settings: VolumeEmitterSettings): void {
    const safeDelta = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.06);
    if (safeDelta <= 0) return;
    const substeps = Math.max(1, Math.ceil(safeDelta / (1 / 60)));
    const dt = safeDelta / substeps;
    for (let i = 0; i < substeps; i++) this.substep(dt, settings);
  }

  writeTextureData(target: Uint8Array): void {
    if (target.length < this.density.length * 4) throw new RangeError('Volume texture buffer is too small.');
    for (let i = 0; i < this.density.length; i++) {
      const offset = i * 4;
      target[offset] = Math.round(THREE.MathUtils.clamp(this.density[i] / 1.4, 0, 1) * 255);
      target[offset + 1] = Math.round(THREE.MathUtils.clamp(this.temperature[i] / 5, 0, 1) * 255);
      target[offset + 2] = Math.round(THREE.MathUtils.clamp(this.fuel[i] / 1.8, 0, 1) * 255);
      target[offset + 3] = Math.round(THREE.MathUtils.clamp(this.soot[i] / 1.8, 0, 1) * 255);
    }
  }

  getTotalDensity(): number {
    let total = 0;
    for (const value of this.density) total += value;
    return total;
  }

  getMaxTemperature(): number {
    let maximum = 0;
    for (const value of this.temperature) maximum = Math.max(maximum, value);
    return maximum;
  }

  isFinite(): boolean {
    const fields = [this.density, this.temperature, this.fuel, this.oxygen, this.soot, this.u, this.v, this.w];
    for (const field of fields) {
      for (let index = 0; index < field.length; index++) {
        if (!Number.isFinite(field[index])) return false;
      }
    }
    return true;
  }
}

/**
 * Secondary Newtonian particles for embers, ash and explosion debris.
 * The volumetric grid carries the continuous fluid; these are individually
 * integrated ballistic particles with drag, buoyancy/gravity and ground bounce.
 */
export class PhysicsParticleEmitter {
  readonly capacity = 520;
  readonly positions = new Float32Array(this.capacity * 3);
  readonly lifeRatio = new Float32Array(this.capacity);
  readonly pointSize = new Float32Array(this.capacity);
  readonly seed = new Float32Array(this.capacity);
  readonly velocityX = new Float32Array(this.capacity);
  readonly velocityY = new Float32Array(this.capacity);
  readonly velocityZ = new Float32Array(this.capacity);
  readonly age = new Float32Array(this.capacity);
  readonly lifetime = new Float32Array(this.capacity);
  private mode: VolumeEmitterMode = 'fire';
  private activeCount = 220;
  private spawnCursor = 0;
  private spawnAccumulator = 0;
  private stepAccumulator = 0;
  private readonly fixedStepSeconds = 1 / 60;
  private randomState = 0x6D2B79F5;

  constructor(mode: VolumeEmitterMode) {
    for (let i = 0; i < this.capacity; i++) this.seed[i] = this.random();
    this.setMode(mode);
  }

  private random(): number {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  private spawn(index: number): void {
    const r = () => this.random();
    const p = index * 3;
    this.age[index] = 0;
    if (this.mode === 'explosion') {
      const theta = r() * Math.PI * 2;
      const z = r() * 2 - 1;
      const radial = Math.sqrt(Math.max(0, 1 - z * z));
      const speed = 4.5 + r() * 9.5;
      this.positions[p] = (r() - 0.5) * 0.08;
      this.positions[p + 1] = 0.48 + (r() - 0.5) * 0.08;
      this.positions[p + 2] = (r() - 0.5) * 0.08;
      this.velocityX[index] = Math.cos(theta) * radial * speed;
      this.velocityY[index] = z * speed + 1.2 + r() * 2.4;
      this.velocityZ[index] = Math.sin(theta) * radial * speed;
      this.lifetime[index] = 0.75 + r() * 1.7;
      this.pointSize[index] = 0.035 + r() * 0.07;
    } else if (this.mode === 'fire') {
      this.positions[p] = (r() - 0.5) * 0.2;
      this.positions[p + 1] = 0.04 + r() * 0.12;
      this.positions[p + 2] = (r() - 0.5) * 0.2;
      this.velocityX[index] = (r() - 0.5) * 0.9;
      this.velocityY[index] = 0.9 + r() * 1.7;
      this.velocityZ[index] = (r() - 0.5) * 0.9;
      this.lifetime[index] = 0.75 + r() * 1.0;
      this.pointSize[index] = 0.018 + r() * 0.032;
    } else {
      this.positions[p] = (r() - 0.5) * 0.2;
      this.positions[p + 1] = 0.05 + r() * 0.12;
      this.positions[p + 2] = (r() - 0.5) * 0.2;
      this.velocityX[index] = (r() - 0.5) * 0.42;
      this.velocityY[index] = 0.24 + r() * 0.58;
      this.velocityZ[index] = (r() - 0.5) * 0.42;
      this.lifetime[index] = 1.8 + r() * 2.3;
      this.pointSize[index] = 0.025 + r() * 0.055;
    }
    this.lifeRatio[index] = 0;
  }

  setMode(mode: VolumeEmitterMode): void {
    this.mode = mode;
    this.activeCount = mode === 'explosion' ? this.capacity : mode === 'fire' ? 220 : 120;
    this.spawnCursor = 0;
    this.spawnAccumulator = 0;
    this.stepAccumulator = 0;
    this.age.fill(-1);
    this.lifeRatio.fill(-1);
    if (mode === 'explosion') {
      for (let i = 0; i < this.activeCount; i++) this.spawn(i);
      this.spawnCursor = this.activeCount;
    } else {
      const initialCount = mode === 'fire' ? 88 : 32;
      for (let i = 0; i < initialCount; i++) this.spawn(i);
      this.spawnCursor = initialCount;
    }
  }

  step(deltaSeconds: number, settings: VolumeEmitterSettings): void {
    if (settings.mode !== this.mode) this.setMode(settings.mode);
    const incoming = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.06);
    if (incoming <= 0) return;
    this.stepAccumulator = Math.min(0.12, this.stepAccumulator + incoming);
    let substeps = 0;
    while (this.stepAccumulator + 1e-8 >= this.fixedStepSeconds && substeps < 4) {
      this.stepSubstep(this.fixedStepSeconds, settings);
      this.stepAccumulator -= this.fixedStepSeconds;
      substeps += 1;
    }
  }

  private stepSubstep(dt: number, settings: VolumeEmitterSettings): void {
    const requestedCount = THREE.MathUtils.clamp(Math.round(settings.particleCount), 0, this.capacity);
    if (requestedCount !== this.activeCount) {
      this.activeCount = requestedCount;
      this.age.fill(-1);
      this.lifeRatio.fill(-1);
      this.spawnCursor = 0;
      this.spawnAccumulator = 0;
      if (settings.mode === 'explosion') {
        for (let i = 0; i < this.activeCount; i++) this.spawn(i);
        this.spawnCursor = this.activeCount;
      } else {
        const initialCount = Math.min(this.activeCount, settings.mode === 'fire' ? 88 : 32);
        for (let i = 0; i < initialCount; i++) this.spawn(i);
        this.spawnCursor = initialCount;
      }
    }
    const gravityScale = settings.mode === 'explosion' ? 1 : settings.mode === 'fire' ? 0.04 : 0.12;
    const thermalLift = settings.mode === 'fire' ? settings.buoyancy * 1.3 : settings.mode === 'smoke' ? settings.buoyancy * 0.28 : 0;
    const drag = Math.exp(-dt * THREE.MathUtils.clamp(settings.drag, 0, 5));
    const turbulence = THREE.MathUtils.clamp(settings.turbulence, 0, 2);
    for (let i = 0; i < this.activeCount; i++) {
      if (this.age[i] < 0) continue;
      this.age[i] += dt;
      if (this.age[i] >= this.lifetime[i]) {
        if (settings.mode === 'explosion') {
          this.age[i] = -1;
          this.lifeRatio[i] = -1;
          continue;
        }
        this.spawn(i);
      }
      const p = i * 3;
      const phase = this.age[i] * 5.2 + this.seed[i] * 29.0;
      const windX = Math.sin(phase * 0.91) * turbulence * 0.62;
      const windZ = Math.cos(phase * 1.07) * turbulence * 0.62;
      this.velocityX[i] = (this.velocityX[i] + windX * dt) * drag;
      this.velocityZ[i] = (this.velocityZ[i] + windZ * dt) * drag;
      this.velocityY[i] = (this.velocityY[i] + (thermalLift - settings.gravity * gravityScale) * dt) * drag;
      this.positions[p] += this.velocityX[i] * dt;
      this.positions[p + 1] += this.velocityY[i] * dt;
      this.positions[p + 2] += this.velocityZ[i] * dt;
      if (settings.mode === 'explosion' && this.positions[p + 1] < 0.025) {
        this.positions[p + 1] = 0.025;
        if (this.velocityY[i] < 0) this.velocityY[i] = -this.velocityY[i] * THREE.MathUtils.clamp(settings.restitution, 0, 0.95);
        this.velocityX[i] *= 0.72;
        this.velocityZ[i] *= 0.72;
      }
      this.lifeRatio[i] = THREE.MathUtils.clamp(this.age[i] / Math.max(0.001, this.lifetime[i]), 0, 1);
    }
    if (settings.mode !== 'explosion') {
      const rate = settings.mode === 'fire' ? 122 : 38;
      this.spawnAccumulator += dt * rate;
      const spawnCount = Math.min(this.activeCount, Math.floor(this.spawnAccumulator));
      this.spawnAccumulator -= spawnCount;
      for (let n = 0; n < spawnCount; n++) {
        const index = this.spawnCursor % this.activeCount;
        this.spawn(index);
        this.spawnCursor = (this.spawnCursor + 1) % this.activeCount;
      }
    }
  }

  isFinite(): boolean {
    const fields = [this.positions, this.velocityX, this.velocityY, this.velocityZ, this.age, this.lifetime, this.lifeRatio];
    for (const field of fields) {
      for (let index = 0; index < field.length; index++) {
        if (!Number.isFinite(field[index])) return false;
      }
    }
    return true;
  }

  get particleCount(): number {
    let count = 0;
    for (let i = 0; i < this.activeCount; i++) if (this.age[i] >= 0) count++;
    return count;
  }
}

const PARTICLE_VERTEX_SHADER = [
  'attribute float aLifeRatio;',
  'attribute float aPointSize;',
  'attribute float aSeed;',
  'uniform float uPointScale;',
  'varying float vLife;',
  'varying float vSeed;',
  'varying float vDepth;',
  'void main() {',
  '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);',
  '  gl_Position = projectionMatrix * mvPosition;',
  '  gl_PointSize = aLifeRatio < 0.0 ? 0.0 : clamp(aPointSize * uPointScale * (600.0 / max(1.0, -mvPosition.z)), 1.0, 28.0);',
  '  vLife = aLifeRatio;',
  '  vSeed = aSeed;',
  '  vDepth = clamp((-mvPosition.z) / 18.0, 0.0, 1.0);',
  '}',
].join('\n');

const PARTICLE_FRAGMENT_SHADER = [
  'uniform float uMode;',
  'uniform float uDensity;',
  'varying float vLife;',
  'varying float vSeed;',
  'varying float vDepth;',
  'void main() {',
  '  if (vLife < 0.0) discard;',
  '  vec2 centered = gl_PointCoord - vec2(0.5);',
  '  float radius = length(centered);',
  '  float softDisc = exp(-radius * radius * 24.0) * (1.0 - smoothstep(0.3, 0.5, radius));',
  '  float fade = smoothstep(0.0, 0.06, vLife) * (1.0 - smoothstep(0.72, 1.0, vLife));',
  '  float flicker = 0.78 + 0.22 * sin(vSeed * 91.0 + vLife * 33.0);',
  '  vec3 color;',
  '  float opacity;',
  '  if (uMode > 1.5) {',
  '    float heat = 1.0 - vLife;',
  '    color = mix(vec3(0.55, 0.055, 0.012), vec3(1.0, 0.78, 0.25), smoothstep(0.3, 0.9, heat));',
  '    opacity = 0.82;',
  '  } else if (uMode > 0.5) {',
  '    color = mix(vec3(0.35, 0.39, 0.45), vec3(0.78, 0.8, 0.82), 1.0 - vLife);',
  '    opacity = 0.22;',
  '  } else {',
  '    float heat = 1.0 - vLife;',
  '    color = mix(vec3(0.8, 0.035, 0.004), vec3(1.0, 0.86, 0.32), smoothstep(0.52, 0.94, heat));',
  '    opacity = 0.92 * flicker;',
  '  }',
  '  float alpha = softDisc * fade * opacity * uDensity * (0.55 + 0.45 * (1.0 - vDepth));',
  '  if (alpha < 0.002) discard;',
  '  gl_FragColor = vec4(color, alpha);',
  '}',
].join('\n');

const VOLUME_VERTEX_SHADER = [
  'in vec3 position;',
  'uniform mat4 modelViewMatrix;',
  'uniform mat4 projectionMatrix;',
  'out vec3 vLocalPosition;',
  'void main() {',
  '  vLocalPosition = position;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}',
].join('\n');

const VOLUME_FRAGMENT_SHADER = [
  'precision highp float;',
  'precision highp sampler3D;',
  'uniform sampler3D uFluid;',
  'uniform vec3 uCameraLocal;',
  'uniform vec3 uHalfSize;',
  'uniform float uMode;',
  'uniform float uDensity;',
  'out vec4 outColor;',
  'in vec3 vLocalPosition;',
  'vec3 firePalette(float heat) {',
  '  float t = clamp(heat, 0.0, 1.0);',
  '  vec3 color = mix(vec3(0.055, 0.003, 0.001), vec3(0.72, 0.035, 0.002), smoothstep(0.015, 0.32, t));',
  '  color = mix(color, vec3(1.0, 0.25, 0.012), smoothstep(0.28, 0.62, t));',
  '  color = mix(color, vec3(1.0, 0.72, 0.12), smoothstep(0.62, 0.9, t));',
  '  return mix(color, vec3(1.0, 0.97, 0.78), smoothstep(0.92, 1.0, t));',
  '}',
  'void main() {',
  '  vec3 rayDirection = normalize(vLocalPosition - uCameraLocal);',
  '  vec3 edgeDistance = vec3(',
  '    abs(rayDirection.x) < 0.0001 ? 1.0e6 : (sign(rayDirection.x) * uHalfSize.x - vLocalPosition.x) / rayDirection.x,',
  '    abs(rayDirection.y) < 0.0001 ? 1.0e6 : (sign(rayDirection.y) * uHalfSize.y - vLocalPosition.y) / rayDirection.y,',
  '    abs(rayDirection.z) < 0.0001 ? 1.0e6 : (sign(rayDirection.z) * uHalfSize.z - vLocalPosition.z) / rayDirection.z);',



  '  float travel = max(0.0, min(edgeDistance.x, min(edgeDistance.y, edgeDistance.z)));',
  '  if (travel <= 0.0001) discard;',
  '  const int STEPS = 64;',
  '  float stepLength = travel / float(STEPS);',
  '  vec4 accumulated = vec4(0.0);',
  '  for (int stepIndex = 0; stepIndex < STEPS; stepIndex++) {',
  '    float distanceAlongRay = (float(stepIndex) + 0.5) * stepLength;',
  '    vec3 localPoint = vLocalPosition + rayDirection * distanceAlongRay;',
  '    vec3 uv = localPoint / (uHalfSize * 2.0) + 0.5;',
  '    vec4 sampleValue = texture(uFluid, clamp(uv, 0.001, 0.999));',
  '    float density = max(0.0, sampleValue.r * 1.4) * uDensity;',
  '    float soot = clamp(sampleValue.a, 0.0, 1.0);',
  '    float heat = clamp(sampleValue.g, 0.0, 1.0);',
  '    float fuel = clamp(sampleValue.b, 0.0, 1.0);',
  '    vec3 sampleColor;',
  '    float opacity;',
  '    float emission;',
  '    if (uMode < 0.5) {',
  '      float flameDensity = max(density * 0.72, heat * 0.18 + fuel * 0.1);',
  '      float smokeShell = soot * (1.0 - heat) * 0.18;',
  '      opacity = 1.0 - exp(-(flameDensity + smokeShell) * stepLength * 13.0);',
  '      sampleColor = mix(firePalette(clamp(heat * 0.9 + fuel * 0.18, 0.0, 1.0)), vec3(0.12, 0.13, 0.15), soot * (1.0 - heat) * 0.26);',
  '      emission = 0.55 + heat * 2.6;',
  '    } else if (uMode < 1.5) {',
  '      opacity = 1.0 - exp(-(density * 0.72 + soot * 1.1) * stepLength * 8.5);',
  '      float sootTint = clamp(soot * 0.72 + heat * 0.16 + 0.18, 0.0, 0.8);',
  '      sampleColor = mix(vec3(0.075, 0.082, 0.095), vec3(0.62, 0.65, 0.69), sootTint);',
  '      emission = 0.9;',
  '    } else {',
  '      float hotDensity = max(density * 0.55 + soot * 0.28, heat * 0.16 + fuel * 0.14);',
  '      opacity = 1.0 - exp(-hotDensity * stepLength * 11.0);',
  '      sampleColor = mix(vec3(0.18, 0.19, 0.22), firePalette(heat * 0.9 + fuel * 0.1), clamp(heat * 1.25, 0.0, 1.0));',
  '      emission = 0.7 + heat * 2.0;',
  '    }',
  '    opacity = clamp(opacity, 0.0, 0.24);',
  '    float contribution = (1.0 - accumulated.a) * opacity;',
  '    accumulated.rgb += sampleColor * emission * contribution;',
  '    accumulated.a += contribution;',
  '    if (accumulated.a > 0.965) break;',
  '  }',
  '  if (accumulated.a < 0.004) discard;',
  '  outColor = vec4(accumulated.rgb, accumulated.a);',
  '}',
].join('\n');

/** Creates a real 3D fluid volume mesh backed by a CPU stable-fluids solver. */
export function createVolumetricFluidRig(
  settings: VolumeEmitterSettings,
  resolution: { x?: number; y?: number; z?: number } = {},
): { root: THREE.Group; rig: VolumeFluidRig } {
  const solver = new StableFluidVolumeSimulation(resolution.x ?? 18, resolution.y ?? 32, resolution.z ?? 18);
  let gpuBackend: WebGpuFluidComputeBackend | null = null;
  let disposed = false;
  let activeMode = settings.mode;
  let gpuGeneration = 0;
  const initialiseGpuBackend = () => {
    const generation = ++gpuGeneration;
    // CPU simulation remains active until the adapter/device is ready.
    void WebGpuFluidComputeBackend.create(solver).then((backend) => {
      if (disposed || generation !== gpuGeneration) backend?.dispose();
      else gpuBackend = backend;
    }).catch(() => {
      if (generation === gpuGeneration) gpuBackend = null;
    });
  };
  initialiseGpuBackend();
  const pixelData = new Uint8Array(solver.density.length * 4);
  solver.writeTextureData(pixelData);
  const texture = new THREE.Data3DTexture(pixelData, solver.nx, solver.ny, solver.nz);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.wrapR = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;

  const particleSystem = new PhysicsParticleEmitter(settings.mode);
  const particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(particleSystem.positions, 3).setUsage(THREE.DynamicDrawUsage));
  particleGeometry.setAttribute('aLifeRatio', new THREE.BufferAttribute(particleSystem.lifeRatio, 1).setUsage(THREE.DynamicDrawUsage));
  particleGeometry.setAttribute('aPointSize', new THREE.BufferAttribute(particleSystem.pointSize, 1));
  particleGeometry.setAttribute('aSeed', new THREE.BufferAttribute(particleSystem.seed, 1));
  const particleMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uMode: { value: settings.mode === 'fire' ? 0 : settings.mode === 'smoke' ? 1 : 2 },
      uDensity: { value: settings.density },
      uPointScale: { value: settings.size },
    },
    vertexShader: PARTICLE_VERTEX_SHADER,
    fragmentShader: PARTICLE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: settings.mode === 'smoke' ? THREE.NormalBlending : THREE.AdditiveBlending,
    toneMapped: false,
  });
  const particlePoints = new THREE.Points(particleGeometry, particleMaterial);
  particlePoints.name = 'Secondary Physics Particles';
  particlePoints.frustumCulled = false;
  particlePoints.renderOrder = 3;

  const halfSize = new THREE.Vector3(0.65, 1.2, 0.65);
  const cameraLocalScratch = new THREE.Vector3();
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      uFluid: { value: texture },
      uCameraLocal: { value: new THREE.Vector3(0, 0, 4) },
      uHalfSize: { value: halfSize },
      uMode: { value: settings.mode === 'fire' ? 0 : settings.mode === 'smoke' ? 1 : 2 },
      uDensity: { value: settings.density },
    },
    vertexShader: VOLUME_VERTEX_SHADER,
    fragmentShader: VOLUME_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const geometry = new THREE.BoxGeometry(halfSize.x * 2, halfSize.y * 2, halfSize.z * 2);
  const volume = new THREE.Mesh(geometry, material);
  volume.name = '3D Stable Fluid Volume';
  volume.position.y = halfSize.y;
  volume.frustumCulled = false;
  volume.renderOrder = 2;
  volume.onBeforeRender = (_renderer, _scene, camera) => {
    cameraLocalScratch.copy((camera as THREE.Camera).position);
    volume.worldToLocal(cameraLocalScratch);
    material.uniforms.uCameraLocal.value.copy(cameraLocalScratch);
    material.uniforms.uMode.value = settings.mode === 'fire' ? 0 : settings.mode === 'smoke' ? 1 : 2;
    material.uniforms.uDensity.value = THREE.MathUtils.clamp(settings.density, 0.05, 1.8);
    particleMaterial.uniforms.uMode.value = settings.mode === 'fire' ? 0 : settings.mode === 'smoke' ? 1 : 2;
    particleMaterial.uniforms.uDensity.value = THREE.MathUtils.clamp(settings.density, 0.05, 1.8);
    particleMaterial.uniforms.uPointScale.value = THREE.MathUtils.clamp(settings.size, 0.3, 3.5);
    const particleBlending = settings.mode === 'smoke' ? THREE.NormalBlending : THREE.AdditiveBlending;
    if (particleMaterial.blending !== particleBlending) {
      particleMaterial.blending = particleBlending;
      particleMaterial.needsUpdate = true;
    }
    volume.scale.setScalar(THREE.MathUtils.clamp(settings.size / 1.25, 0.25, 2.8));
  };

  const root = new THREE.Group();
  root.name = settings.mode === 'fire' ? '3D Fire Volume' : settings.mode === 'smoke' ? '3D Smoke Volume' : '3D Explosion Burst';
  root.add(volume, particlePoints);
  const rig: VolumeFluidRig = {
    settings,
    get backend() { return gpuBackend?.isReady ? 'WebGPU compute' : 'CPU stable-fluids'; },
    step(deltaSeconds) {
      if (settings.mode !== activeMode) {
        activeMode = settings.mode;
        solver.reset();
        particleSystem.setMode(settings.mode);
        gpuBackend?.dispose();
        gpuBackend = null;
        initialiseGpuBackend();
      }
      if (gpuBackend?.isReady) gpuBackend.enqueue(deltaSeconds, settings, solver);
      else solver.step(deltaSeconds, settings);
      particleSystem.step(deltaSeconds, settings);
      solver.writeTextureData(pixelData);
      texture.needsUpdate = true;
      (particleGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (particleGeometry.getAttribute('aLifeRatio') as THREE.BufferAttribute).needsUpdate = true;
    },
    dispose() {
      disposed = true;
      gpuBackend?.dispose();
      gpuBackend = null;
      geometry.dispose();
      material.dispose();
      texture.dispose();
      particleGeometry.dispose();
      particleMaterial.dispose();
    },
  };
  return { root, rig };
}
