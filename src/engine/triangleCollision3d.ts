import * as THREE from 'three';

/**
 * Collect visible collision meshes for deformable 3D surface solvers.
 * Solid cloth, PBD soft-body and FEM surfaces are eligible as peer colliders.
 * Fluid, hair, skinned/instanced geometry and editor helpers are excluded.
 */
export function collectTriangleColliderMeshes(scene: THREE.Scene): THREE.Mesh[] {
  const colliders: THREE.Mesh[] = [];
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh ||
      (mesh as THREE.SkinnedMesh).isSkinnedMesh || !mesh.visible ||
      !mesh.geometry?.getAttribute('position')) return;
    let ancestor: THREE.Object3D | null = mesh;
    while (ancestor && ancestor !== scene) {
      const simulation = ancestor.userData.kinetixSimulation as { type?: string } | undefined;
      if (!ancestor.visible || ancestor.userData.kinetixStudioHelper ||
        ancestor.userData.kinetixVolumeRig || ancestor.userData.kinetixParticleEmitter ||
        simulation?.type === 'fluid' || simulation?.type === 'hair') return;
      ancestor = ancestor.parent;
    }
    const position = mesh.geometry.getAttribute('position');
    const triangleCount = Math.floor((mesh.geometry.index?.count ?? position.count) / 3);
    if (triangleCount > 0) colliders.push(mesh);
  });
  return colliders;
}

type ColliderWorldNode = {
  bounds: THREE.Box3;
  left: ColliderWorldNode | null;
  right: ColliderWorldNode | null;
  entry: ColliderWorldEntry | null;
};
type ColliderWorldEntry = {
  mesh: THREE.Mesh;
  bounds: THREE.Box3;
  position: THREE.BufferAttribute;
  positionVersion: number;
  geometry: THREE.BufferGeometry;
};

/**
 * Two-level broad phase for large scenes:
 * scene mesh world-AABBs are indexed in a median-split hierarchy; each mesh
 * then uses its cached local triangle BVH for narrow-phase triangle queries.
 * Stable scene membership keeps the hierarchy topology and only refits bounds.
 */
export class TriangleColliderBroadPhase {
  /** Extra world-space margin accommodates peer deformable motion within a render frame. */
  readonly motionPadding: number;
  private entries: ColliderWorldEntry[] = [];
  private root: ColliderWorldNode | null = null;
  private readonly queryStack: ColliderWorldNode[] = [];

  constructor(motionPadding = 0.15) {
    this.motionPadding = Math.max(0, motionPadding);
  }

  update(meshes: readonly THREE.Mesh[]): void {
    let changed = meshes.length !== this.entries.length;
    if (!changed) {
      for (let index = 0; index < meshes.length; index++) {
        if (this.entries[index].mesh !== meshes[index]) { changed = true; break; }
      }
    }
    if (changed) {
      this.entries = meshes.map((mesh) => {
        const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        return {
          mesh,
          bounds: new THREE.Box3(),
          position,
          positionVersion: -1,
          geometry: mesh.geometry,
        };
      });
    }

    // Populate leaf bounds before building or refitting so the initial median
    // split is spatially meaningful rather than partitioning an empty tree.
    for (const entry of this.entries) {
      const position = entry.mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!position) {
        entry.bounds.makeEmpty();
        continue;
      }
      if (entry.geometry !== entry.mesh.geometry || entry.position !== position ||
        entry.positionVersion !== position.version || !entry.mesh.geometry.boundingBox) {
        entry.mesh.geometry.computeBoundingBox();
        entry.geometry = entry.mesh.geometry;
        entry.position = position;
        entry.positionVersion = position.version;
      }
      entry.mesh.updateWorldMatrix(true, false);
      if (entry.mesh.geometry.boundingBox) {
        entry.bounds.copy(entry.mesh.geometry.boundingBox).applyMatrix4(entry.mesh.matrixWorld);
        if (this.motionPadding > 0) entry.bounds.expandByScalar(this.motionPadding);
      } else {
        entry.bounds.makeEmpty();
      }
    }

    if (changed) this.root = this.entries.length ? this.buildNode(this.entries.slice()) : null;
    else if (this.root) this.refitNode(this.root);
  }

  query(bounds: THREE.Box3, output: THREE.Mesh[]): THREE.Mesh[] {
    output.length = 0;
    if (!this.root || bounds.isEmpty()) return output;
    this.queryStack.length = 0;
    this.queryStack.push(this.root);
    while (this.queryStack.length) {
      const node = this.queryStack.pop()!;
      if (!node.bounds.intersectsBox(bounds)) continue;
      if (node.entry) {
        output.push(node.entry.mesh);
        continue;
      }
      if (node.left) this.queryStack.push(node.left);
      if (node.right) this.queryStack.push(node.right);
    }
    return output;
  }

  private buildNode(entries: ColliderWorldEntry[]): ColliderWorldNode {
    const bounds = new THREE.Box3();
    for (const entry of entries) bounds.union(entry.bounds);
    if (entries.length === 1) return { bounds, left: null, right: null, entry: entries[0] };
    const centroidBounds = new THREE.Box3();
    const center = new THREE.Vector3();
    for (const entry of entries) {
      entry.bounds.getCenter(center);
      centroidBounds.expandByPoint(center);
    }
    const extent = centroidBounds.getSize(new THREE.Vector3());
    const axis = extent.x >= extent.y && extent.x >= extent.z ? 'x'
      : extent.y >= extent.z ? 'y' : 'z';
    const axisIndex = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
    entries.sort((a, b) =>
      (a.bounds.min.getComponent(axisIndex) + a.bounds.max.getComponent(axisIndex)) -
      (b.bounds.min.getComponent(axisIndex) + b.bounds.max.getComponent(axisIndex)));
    const middle = Math.floor(entries.length / 2);
    return {
      bounds,
      left: this.buildNode(entries.slice(0, middle)),
      right: this.buildNode(entries.slice(middle)),
      entry: null,
    };
  }

  private refitNode(node: ColliderWorldNode): void {
    if (node.entry) {
      node.bounds.copy(node.entry.bounds);
      return;
    }
    node.bounds.makeEmpty();
    if (node.left) {
      this.refitNode(node.left);
      node.bounds.union(node.left.bounds);
    }
    if (node.right) {
      this.refitNode(node.right);
      node.bounds.union(node.right.bounds);
    }
  }
}

type TriangleBvhNode = {
  bounds: THREE.Box3;
  start: number;
  end: number;
  left: TriangleBvhNode | null;
  right: TriangleBvhNode | null;
};

const triangleBvhCache = new WeakMap<THREE.BufferGeometry, {
  positionAttribute: THREE.BufferAttribute;
  indexAttribute: THREE.BufferAttribute | null;
  positionVersion: number;
  indexVersion: number;
  bvh: TriangleSurfaceBvh;
}>();

/**
 * Median-split triangle BVH for static-topology Three.js geometries.
 * The tree is cached by geometry; object transforms are evaluated per query.
 */
export class TriangleSurfaceBvh {
  readonly geometry: THREE.BufferGeometry;
  readonly position: THREE.BufferAttribute;
  readonly index: THREE.BufferAttribute | null;
  readonly triangleCount: number;
  private readonly orderedTriangles: number[];
  private readonly triangleBounds: Float32Array;
  private readonly root: TriangleBvhNode | null;
  private readonly centroidScratch = new THREE.Vector3();
  private readonly refitTriangle = new THREE.Triangle();
  private readonly queryStack: TriangleBvhNode[] = [];

  constructor(geometry: THREE.BufferGeometry, leafSize = 8) {
    const position = geometry.getAttribute('position');
    if (!position || position.itemSize < 3) throw new Error('Triangle collider geometry needs a 3D position attribute.');
    this.geometry = geometry;
    this.position = position as THREE.BufferAttribute;
    this.index = geometry.index;
    const elementCount = this.index ? this.index.count : this.position.count;
    this.triangleCount = Math.floor(elementCount / 3);
    if (this.triangleCount < 1) throw new Error('Triangle collider geometry has no triangles.');
    this.orderedTriangles = Array.from({ length: this.triangleCount }, (_, index) => index);
    this.triangleBounds = new Float32Array(this.triangleCount * 6);
    const triangle = new THREE.Triangle();
    const bounds = new THREE.Box3();
    const centroid = new THREE.Vector3();
    for (let id = 0; id < this.triangleCount; id++) {
      this.readTriangle(id, triangle);
      bounds.makeEmpty().setFromPoints([triangle.a, triangle.b, triangle.c]);
      const offset = id * 6;
      this.triangleBounds[offset] = bounds.min.x;
      this.triangleBounds[offset + 1] = bounds.min.y;
      this.triangleBounds[offset + 2] = bounds.min.z;
      this.triangleBounds[offset + 3] = bounds.max.x;
      this.triangleBounds[offset + 4] = bounds.max.y;
      this.triangleBounds[offset + 5] = bounds.max.z;
    }
    this.root = this.buildNode(0, this.triangleCount, Math.max(2, leafSize));
  }

  /** Refit bounds after vertex deformation while preserving the existing partition. */
  refit(): void {
    for (let id = 0; id < this.triangleCount; id++) {
      this.readTriangle(id, this.refitTriangle);
      const offset = id * 6;
      this.triangleBounds[offset] = Math.min(
        this.refitTriangle.a.x, this.refitTriangle.b.x, this.refitTriangle.c.x,
      );
      this.triangleBounds[offset + 1] = Math.min(
        this.refitTriangle.a.y, this.refitTriangle.b.y, this.refitTriangle.c.y,
      );
      this.triangleBounds[offset + 2] = Math.min(
        this.refitTriangle.a.z, this.refitTriangle.b.z, this.refitTriangle.c.z,
      );
      this.triangleBounds[offset + 3] = Math.max(
        this.refitTriangle.a.x, this.refitTriangle.b.x, this.refitTriangle.c.x,
      );
      this.triangleBounds[offset + 4] = Math.max(
        this.refitTriangle.a.y, this.refitTriangle.b.y, this.refitTriangle.c.y,
      );
      this.triangleBounds[offset + 5] = Math.max(
        this.refitTriangle.a.z, this.refitTriangle.b.z, this.refitTriangle.c.z,
      );
    }
    if (this.root) this.refitNode(this.root);
  }

  private refitNode(node: TriangleBvhNode): void {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    if (node.left || node.right) {
      if (node.left) this.refitNode(node.left);
      if (node.right) this.refitNode(node.right);
      const left = node.left;
      if (left) {
        minX = Math.min(minX, left.bounds.min.x);
        minY = Math.min(minY, left.bounds.min.y);
        minZ = Math.min(minZ, left.bounds.min.z);
        maxX = Math.max(maxX, left.bounds.max.x);
        maxY = Math.max(maxY, left.bounds.max.y);
        maxZ = Math.max(maxZ, left.bounds.max.z);
      }
      const right = node.right;
      if (right) {
        minX = Math.min(minX, right.bounds.min.x);
        minY = Math.min(minY, right.bounds.min.y);
        minZ = Math.min(minZ, right.bounds.min.z);
        maxX = Math.max(maxX, right.bounds.max.x);
        maxY = Math.max(maxY, right.bounds.max.y);
        maxZ = Math.max(maxZ, right.bounds.max.z);
      }
    } else {
      for (let cursor = node.start; cursor < node.end; cursor++) {
        const offset = this.orderedTriangles[cursor] * 6;
        minX = Math.min(minX, this.triangleBounds[offset]);
        minY = Math.min(minY, this.triangleBounds[offset + 1]);
        minZ = Math.min(minZ, this.triangleBounds[offset + 2]);
        maxX = Math.max(maxX, this.triangleBounds[offset + 3]);
        maxY = Math.max(maxY, this.triangleBounds[offset + 4]);
        maxZ = Math.max(maxZ, this.triangleBounds[offset + 5]);
      }
    }
    node.bounds.min.set(minX, minY, minZ);
    node.bounds.max.set(maxX, maxY, maxZ);
  }

  readTriangle(id: number, target: THREE.Triangle): THREE.Triangle {
    const first = id * 3;
    const ia = this.index ? this.index.getX(first) : first;
    const ib = this.index ? this.index.getX(first + 1) : first + 1;
    const ic = this.index ? this.index.getX(first + 2) : first + 2;
    target.a.fromBufferAttribute(this.position, ia);
    target.b.fromBufferAttribute(this.position, ib);
    target.c.fromBufferAttribute(this.position, ic);
    return target;
  }

  query(bounds: THREE.Box3, visit: (triangleId: number) => void): void {
    if (!this.root) return;
    this.queryStack.length = 0;
    this.queryStack.push(this.root);
    while (this.queryStack.length) {
      const node = this.queryStack.pop()!;
      if (!node.bounds.intersectsBox(bounds)) continue;
      if (node.left || node.right) {
        if (node.left) this.queryStack.push(node.left);
        if (node.right) this.queryStack.push(node.right);
        continue;
      }
      for (let cursor = node.start; cursor < node.end; cursor++) {
        const id = this.orderedTriangles[cursor];
        const offset = id * 6;
        if (
          this.triangleBounds[offset] <= bounds.max.x && this.triangleBounds[offset + 3] >= bounds.min.x &&
          this.triangleBounds[offset + 1] <= bounds.max.y && this.triangleBounds[offset + 4] >= bounds.min.y &&
          this.triangleBounds[offset + 2] <= bounds.max.z && this.triangleBounds[offset + 5] >= bounds.min.z
        ) visit(id);
      }
    }
  }

  private buildNode(start: number, end: number, leafSize: number): TriangleBvhNode {
    const bounds = new THREE.Box3();
    const centroidBounds = new THREE.Box3();
    const offsetFor = (id: number) => id * 6;
    for (let cursor = start; cursor < end; cursor++) {
      const offset = offsetFor(this.orderedTriangles[cursor]);
      bounds.expandByPoint(new THREE.Vector3(
        this.triangleBounds[offset], this.triangleBounds[offset + 1], this.triangleBounds[offset + 2],
      ));
      bounds.expandByPoint(new THREE.Vector3(
        this.triangleBounds[offset + 3], this.triangleBounds[offset + 4], this.triangleBounds[offset + 5],
      ));
      this.centroidScratch.set(
        (this.triangleBounds[offset] + this.triangleBounds[offset + 3]) * 0.5,
        (this.triangleBounds[offset + 1] + this.triangleBounds[offset + 4]) * 0.5,
        (this.triangleBounds[offset + 2] + this.triangleBounds[offset + 5]) * 0.5,
      );
      centroidBounds.expandByPoint(this.centroidScratch);
    }
    const node: TriangleBvhNode = { bounds, start, end, left: null, right: null };
    if (end - start <= leafSize) return node;
    const size = centroidBounds.getSize(new THREE.Vector3());
    const axis = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2;
    const sorted = this.orderedTriangles.slice(start, end).sort((a, b) => {
      const ao = offsetFor(a), bo = offsetFor(b);
      const ac = (this.triangleBounds[ao + axis] + this.triangleBounds[ao + axis + 3]) * 0.5;
      const bc = (this.triangleBounds[bo + axis] + this.triangleBounds[bo + axis + 3]) * 0.5;
      return ac - bc;
    });
    for (let index = 0; index < sorted.length; index++) this.orderedTriangles[start + index] = sorted[index];
    const middle = start + Math.floor((end - start) / 2);
    node.left = this.buildNode(start, middle, leafSize);
    node.right = this.buildNode(middle, end, leafSize);
    return node;
  }
}

function getTriangleSurfaceBvh(geometry: THREE.BufferGeometry): TriangleSurfaceBvh {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) throw new Error('Triangle collider has no position attribute.');
  const index = geometry.index;
  const indexVersion = index?.version ?? -1;
  const cached = triangleBvhCache.get(geometry);
  if (cached && cached.positionAttribute === position && cached.indexAttribute === index &&
    cached.indexVersion === indexVersion) {
    if (cached.positionVersion !== position.version) {
      cached.bvh.refit();
      cached.positionVersion = position.version;
    }
    return cached.bvh;
  }
  const bvh = new TriangleSurfaceBvh(geometry);
  triangleBvhCache.set(geometry, {
    positionAttribute: position,
    indexAttribute: index,
    positionVersion: position.version,
    indexVersion,
    bvh,
  });
  return bvh;
}

export type TriangleColliderSource = readonly THREE.Mesh[] | TriangleColliderBroadPhase;

export interface DeformableSurfaceState {
  positions: Float32Array;
  previous?: Float32Array;
  inverseMass: ArrayLike<number>;
  velocities?: Float32Array | Float64Array;
  root: THREE.Object3D;
}

type ColliderScratch = {
  inverseWorld: THREE.Matrix4;
  normalMatrix: THREE.Matrix3;
  worldScale: THREE.Vector3;
  startLocal: THREE.Vector3;
  endLocal: THREE.Vector3;
  resolvedLocal: THREE.Vector3;
  startWorld: THREE.Vector3;
  endWorld: THREE.Vector3;
  resolvedWorld: THREE.Vector3;
  queryBounds: THREE.Box3;
  triangle: THREE.Triangle;
  normal: THREE.Vector3;
  orientedNormal: THREE.Vector3;
  closestPoint: THREE.Vector3;
  candidate: THREE.Vector3;
  surfacePoint: THREE.Vector3;
  velocity: THREE.Vector3;
};

const colliderScratchCache = new WeakMap<THREE.Mesh, ColliderScratch>();

function getColliderScratch(mesh: THREE.Mesh): ColliderScratch {
  let scratch = colliderScratchCache.get(mesh);
  if (!scratch) {
    scratch = {
      inverseWorld: new THREE.Matrix4(),
      normalMatrix: new THREE.Matrix3(),
      worldScale: new THREE.Vector3(),
      startLocal: new THREE.Vector3(),
      endLocal: new THREE.Vector3(),
      resolvedLocal: new THREE.Vector3(),
      startWorld: new THREE.Vector3(),
      endWorld: new THREE.Vector3(),
      resolvedWorld: new THREE.Vector3(),
      queryBounds: new THREE.Box3(),
      triangle: new THREE.Triangle(),
      normal: new THREE.Vector3(),
      orientedNormal: new THREE.Vector3(),
      closestPoint: new THREE.Vector3(),
      candidate: new THREE.Vector3(),
      surfacePoint: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
    };
    colliderScratchCache.set(mesh, scratch);
  }
  return scratch;
}

type RootTransformScratch = {
  inverseWorld: THREE.Matrix4;
  linear: THREE.Matrix3;
  linearInverse: THREE.Matrix3;
  startWorld: THREE.Vector3;
  endWorld: THREE.Vector3;
  rootLocal: THREE.Vector3;
  worldBounds: THREE.Box3;
  broadPhaseMeshes: THREE.Mesh[];
};
const rootTransformScratchCache = new WeakMap<THREE.Object3D, RootTransformScratch>();

function getRootTransformScratch(root: THREE.Object3D): RootTransformScratch {
  let scratch = rootTransformScratchCache.get(root);
  if (!scratch) {
    scratch = {
      inverseWorld: new THREE.Matrix4(),
      linear: new THREE.Matrix3(),
      linearInverse: new THREE.Matrix3(),
      startWorld: new THREE.Vector3(),
      endWorld: new THREE.Vector3(),
      rootLocal: new THREE.Vector3(),
      worldBounds: new THREE.Box3(),
      broadPhaseMeshes: [],
    };
    rootTransformScratchCache.set(root, scratch);
  }
  scratch.inverseWorld.copy(root.matrixWorld).invert();
  scratch.linear.setFromMatrix4(root.matrixWorld);
  scratch.linearInverse.copy(scratch.linear).invert();
  return scratch;
}

/**
 * Resolve swept simulation vertices against actual scene-mesh triangles.
 * It handles face crossings and endpoint sphere-to-triangle proximity; edge
 * contacts are covered by endpoint proximity, but this is not a full swept
 * sphere/triangle CCD solver.
 */
export function resolveTriangleMeshCollisions(
  root: THREE.Object3D,
  positions: Float32Array,
  previous: Float32Array,
  inverseMass: ArrayLike<number>,
  colliders: TriangleColliderSource | undefined,
  radius = 0.02,
  velocities?: Float64Array | Float32Array,
): number {
  if (!colliders || (Array.isArray(colliders) && colliders.length === 0)) return 0;
  root.updateWorldMatrix(true, false);
  const rootScratch = getRootTransformScratch(root);
  const { inverseWorld: rootInverse, linear: rootLinear, linearInverse: rootLinearInverse,
    startWorld, endWorld, rootLocal } = rootScratch;
  let collisionMeshes: readonly THREE.Mesh[];
  if (colliders instanceof TriangleColliderBroadPhase) {
    rootScratch.worldBounds.makeEmpty();
    for (let vertex = 0; vertex < inverseMass.length; vertex++) {
      const offset = vertex * 3;
      rootLocal.set(previous[offset], previous[offset + 1], previous[offset + 2]);
      rootScratch.worldBounds.expandByPoint(rootLocal.applyMatrix4(root.matrixWorld));
      rootLocal.set(positions[offset], positions[offset + 1], positions[offset + 2]);
      rootScratch.worldBounds.expandByPoint(rootLocal.applyMatrix4(root.matrixWorld));
    }
    rootScratch.worldBounds.expandByScalar(radius);
    collisionMeshes = colliders.query(rootScratch.worldBounds, rootScratch.broadPhaseMeshes);
  } else {
    collisionMeshes = colliders;
  }
  let contacts = 0;

  for (const mesh of collisionMeshes) {
    let ancestor: THREE.Object3D | null = mesh;
    let belongsToSelf = false;
    while (ancestor) {
      if (ancestor === root) { belongsToSelf = true; break; }
      ancestor = ancestor.parent;
    }
    if (!mesh.visible || belongsToSelf || mesh.userData.kinetixStudioHelper) continue;
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry;
    if (!geometry?.getAttribute('position')) continue;
    const bvh = getTriangleSurfaceBvh(geometry);
    const scratch = getColliderScratch(mesh);
    scratch.inverseWorld.copy(mesh.matrixWorld).invert();
    scratch.normalMatrix.getNormalMatrix(mesh.matrixWorld);
    mesh.getWorldScale(scratch.worldScale);
    const minScale = Math.max(1e-5, Math.min(
      Math.abs(scratch.worldScale.x), Math.abs(scratch.worldScale.y), Math.abs(scratch.worldScale.z),
    ));
    const localRadius = radius / minScale;

    for (let vertex = 0; vertex < inverseMass.length; vertex++) {
      if (inverseMass[vertex] <= 0) continue;
      const offset = vertex * 3;
      rootLocal.set(previous[offset], previous[offset + 1], previous[offset + 2]);
      startWorld.copy(rootLocal).applyMatrix4(root.matrixWorld);
      rootLocal.set(positions[offset], positions[offset + 1], positions[offset + 2]);
      endWorld.copy(rootLocal).applyMatrix4(root.matrixWorld);
      scratch.startLocal.copy(startWorld).applyMatrix4(scratch.inverseWorld);
      scratch.endLocal.copy(endWorld).applyMatrix4(scratch.inverseWorld);
      scratch.queryBounds.min.copy(scratch.startLocal).min(scratch.endLocal);
      scratch.queryBounds.max.copy(scratch.startLocal).max(scratch.endLocal);
      scratch.queryBounds.expandByScalar(localRadius);
      let earliestTime = Infinity;
      let nearestDistanceSq = localRadius * localRadius;
      let hit = false;
      scratch.resolvedLocal.copy(scratch.endLocal);

      bvh.query(scratch.queryBounds, (triangleId) => {
        bvh.readTriangle(triangleId, scratch.triangle);
        scratch.triangle.getNormal(scratch.normal);
        if (scratch.normal.lengthSq() < 1e-12) return;
        const startSide =
          (scratch.startLocal.x - scratch.triangle.a.x) * scratch.normal.x +
          (scratch.startLocal.y - scratch.triangle.a.y) * scratch.normal.y +
          (scratch.startLocal.z - scratch.triangle.a.z) * scratch.normal.z;
        const rawEndSide =
          (scratch.endLocal.x - scratch.triangle.a.x) * scratch.normal.x +
          (scratch.endLocal.y - scratch.triangle.a.y) * scratch.normal.y +
          (scratch.endLocal.z - scratch.triangle.a.z) * scratch.normal.z;
        // When starting exactly on a face, use its winding normal as the
        // deterministic side. Choosing the side from motion direction would
        // let a point starting on the plane tunnel through in that direction.
        const side = startSide >= -1e-8 ? 1 : -1;
        const endSide = rawEndSide * side;
        const startDistance = Math.abs(startSide);
        if (startDistance > localRadius && endSide <= localRadius && startDistance - endSide > 1e-10) {
          const time = (startDistance - localRadius) / (startDistance - endSide);
          if (time >= 0 && time <= 1 && time < earliestTime) {
            scratch.candidate.lerpVectors(scratch.startLocal, scratch.endLocal, time);
            scratch.surfacePoint.copy(scratch.candidate).addScaledVector(scratch.normal, -side * localRadius);
            if (scratch.triangle.containsPoint(scratch.surfacePoint)) {
              earliestTime = time;
              scratch.resolvedLocal.copy(scratch.candidate);
              scratch.orientedNormal.copy(scratch.normal).multiplyScalar(side);
              hit = true;
            }
          }
        } else if (startDistance <= localRadius && endSide < -1e-8) {
          // A particle already touching/overlapping the face can still cross
          // the complete radius band in one step. Stop it at the face-entry
          // position instead of relying only on endpoint proximity.
          const time = startDistance / Math.max(1e-10, startDistance - endSide);
          scratch.candidate.lerpVectors(scratch.startLocal, scratch.endLocal, time);
          if (scratch.triangle.containsPoint(scratch.candidate)) {
            earliestTime = time;
            scratch.resolvedLocal.copy(scratch.candidate)
              .addScaledVector(scratch.normal, side * localRadius);
            scratch.orientedNormal.copy(scratch.normal).multiplyScalar(side);
            hit = true;
          }
        }

        scratch.triangle.closestPointToPoint(scratch.endLocal, scratch.closestPoint);
        const distanceSq = scratch.closestPoint.distanceToSquared(scratch.endLocal);
        if (distanceSq < nearestDistanceSq && !hit) {
          nearestDistanceSq = distanceSq;
          scratch.orientedNormal.copy(scratch.endLocal).sub(scratch.closestPoint);
          if (scratch.orientedNormal.lengthSq() < 1e-12) {
            scratch.orientedNormal.copy(scratch.normal).multiplyScalar(side);
          } else {
            scratch.orientedNormal.normalize();
          }
          scratch.resolvedLocal.copy(scratch.closestPoint).addScaledVector(scratch.orientedNormal, localRadius);
        }
      });

      if (!hit && nearestDistanceSq >= localRadius * localRadius) continue;
      scratch.resolvedWorld.copy(scratch.resolvedLocal).applyMatrix4(mesh.matrixWorld);
      endWorld.copy(scratch.resolvedWorld);
      rootLocal.copy(endWorld).applyMatrix4(rootInverse);
      positions[offset] = rootLocal.x;
      positions[offset + 1] = rootLocal.y;
      positions[offset + 2] = rootLocal.z;

      scratch.orientedNormal.applyMatrix3(scratch.normalMatrix).normalize();
      scratch.velocity.copy(endWorld).sub(startWorld);
      const normalVelocity = scratch.velocity.dot(scratch.orientedNormal);
      if (normalVelocity < 0) scratch.velocity.addScaledVector(scratch.orientedNormal, -normalVelocity);
      if (velocities) {
        const vx = velocities[offset], vy = velocities[offset + 1], vz = velocities[offset + 2];
        const worldVelocity = scratch.velocity.set(vx, vy, vz).applyMatrix3(rootLinear);
        const normalSpeed = worldVelocity.dot(scratch.orientedNormal);
        if (normalSpeed < 0) worldVelocity.addScaledVector(scratch.orientedNormal, -normalSpeed);
        const localVelocity = worldVelocity.applyMatrix3(rootLinearInverse);
        velocities[offset] = localVelocity.x;
        velocities[offset + 1] = localVelocity.y;
        velocities[offset + 2] = localVelocity.z;
      } else {
        const tangentPrevious = endWorld.sub(scratch.velocity);
        rootLocal.copy(tangentPrevious).applyMatrix4(rootInverse);
        previous[offset] = rootLocal.x;
        previous[offset + 1] = rootLocal.y;
        previous[offset + 2] = rootLocal.z;
      }
      contacts += 1;
    }
  }
  return contacts;
}

type TrianglePairScratch = {
  pointA: THREE.Vector3;
  pointB: THREE.Vector3;
  trialA: THREE.Vector3;
  trialB: THREE.Vector3;
  bestA: THREE.Vector3;
  bestB: THREE.Vector3;
  centroidA: THREE.Vector3;
  centroidB: THREE.Vector3;
  normal: THREE.Vector3;
  d1: THREE.Vector3;
  d2: THREE.Vector3;
  offset: THREE.Vector3;
  baryA: Float64Array;
  baryB: Float64Array;
  bestBaryA: Float64Array;
  bestBaryB: Float64Array;
  params: Float64Array;
  distanceSq: number;
};

function writeBarycentric(point: THREE.Vector3, triangle: THREE.Triangle, out: Float64Array): void {
  const v0x = triangle.b.x - triangle.a.x;
  const v0y = triangle.b.y - triangle.a.y;
  const v0z = triangle.b.z - triangle.a.z;
  const v1x = triangle.c.x - triangle.a.x;
  const v1y = triangle.c.y - triangle.a.y;
  const v1z = triangle.c.z - triangle.a.z;
  const v2x = point.x - triangle.a.x;
  const v2y = point.y - triangle.a.y;
  const v2z = point.z - triangle.a.z;
  const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
  const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
  const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
  const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
  const denominator = d00 * d11 - d01 * d01;
  if (Math.abs(denominator) < 1e-20) {
    out[0] = 1; out[1] = 0; out[2] = 0;
    return;
  }
  const v = (d11 * d20 - d01 * d21) / denominator;
  const w = (d00 * d21 - d01 * d20) / denominator;
  out[0] = 1 - v - w;
  out[1] = v;
  out[2] = w;
}

function closestSegmentPair(
  p1: THREE.Vector3,
  q1: THREE.Vector3,
  p2: THREE.Vector3,
  q2: THREE.Vector3,
  out1: THREE.Vector3,
  out2: THREE.Vector3,
  scratch: TrianglePairScratch,
): void {
  scratch.d1.subVectors(q1, p1);
  scratch.d2.subVectors(q2, p2);
  scratch.offset.subVectors(p1, p2);
  const a = scratch.d1.lengthSq();
  const e = scratch.d2.lengthSq();
  const f = scratch.d2.dot(scratch.offset);
  let first = 0, second = 0;
  if (a <= 1e-20 && e <= 1e-20) {
    first = 0; second = 0;
  } else if (a <= 1e-20) {
    second = THREE.MathUtils.clamp(f / e, 0, 1);
  } else {
    const c = scratch.d1.dot(scratch.offset);
    if (e <= 1e-20) {
      first = THREE.MathUtils.clamp(-c / a, 0, 1);
    } else {
      const b = scratch.d1.dot(scratch.d2);
      const denominator = a * e - b * b;
      first = denominator > 1e-20
        ? THREE.MathUtils.clamp((b * f - c * e) / denominator, 0, 1)
        : 0;
      second = (b * first + f) / e;
      if (second < 0) {
        second = 0;
        first = THREE.MathUtils.clamp(-c / a, 0, 1);
      } else if (second > 1) {
        second = 1;
        first = THREE.MathUtils.clamp((b - c) / a, 0, 1);
      }
    }
  }
  scratch.params[0] = first;
  scratch.params[1] = second;
  out1.copy(p1).addScaledVector(scratch.d1, first);
  out2.copy(p2).addScaledVector(scratch.d2, second);
}

/**
 * Finds closest triangle features: vertex-face, face-vertex and all nine
 * edge-edge combinations. The returned barycentrics distribute PBD impulses
 * to the participating mesh vertices without pinning a whole triangle.
 */
function closestTrianglePair(
  a: THREE.Triangle,
  b: THREE.Triangle,
  scratch: TrianglePairScratch,
): number {
  scratch.distanceSq = Infinity;
  const verticesA = [a.a, a.b, a.c];
  const verticesB = [b.a, b.b, b.c];
  for (let index = 0; index < 3; index++) {
    const vertex = verticesA[index];
    b.closestPointToPoint(vertex, scratch.trialB);
    const distanceSq = vertex.distanceToSquared(scratch.trialB);
    if (distanceSq < scratch.distanceSq) {
      scratch.distanceSq = distanceSq;
      scratch.bestA.copy(vertex);
      scratch.bestB.copy(scratch.trialB);
      scratch.bestBaryA.fill(0);
      scratch.bestBaryA[index] = 1;
      writeBarycentric(scratch.trialB, b, scratch.bestBaryB);
    }
    const opposite = verticesB[index];
    a.closestPointToPoint(opposite, scratch.trialA);
    const reverseDistanceSq = opposite.distanceToSquared(scratch.trialA);
    if (reverseDistanceSq < scratch.distanceSq) {
      scratch.distanceSq = reverseDistanceSq;
      scratch.bestA.copy(scratch.trialA);
      scratch.bestB.copy(opposite);
      writeBarycentric(scratch.trialA, a, scratch.bestBaryA);
      scratch.bestBaryB.fill(0);
      scratch.bestBaryB[index] = 1;
    }
  }

  const edges: Array<[number, number]> = [[0, 1], [1, 2], [2, 0]];
  for (let edgeA = 0; edgeA < 3; edgeA++) {
    const [a0, a1] = edges[edgeA];
    for (let edgeB = 0; edgeB < 3; edgeB++) {
      const [b0, b1] = edges[edgeB];
      closestSegmentPair(
        verticesA[a0], verticesA[a1], verticesB[b0], verticesB[b1],
        scratch.trialA, scratch.trialB, scratch,
      );
      const distanceSq = scratch.trialA.distanceToSquared(scratch.trialB);
      if (distanceSq >= scratch.distanceSq) continue;
      scratch.distanceSq = distanceSq;
      scratch.bestA.copy(scratch.trialA);
      scratch.bestB.copy(scratch.trialB);
      scratch.bestBaryA.fill(0);
      scratch.bestBaryB.fill(0);
      scratch.bestBaryA[a0] = 1 - scratch.params[0];
      scratch.bestBaryA[a1] = scratch.params[0];
      scratch.bestBaryB[b0] = 1 - scratch.params[1];
      scratch.bestBaryB[b1] = scratch.params[1];
    }
  }
  return scratch.distanceSq;
}

type SelfTriangle = { a: number; b: number; c: number; id: number };

/**
 * Vertex-versus-face self contact for folded cloth and deforming closed shells.
 * Triangles are broad-phased in a per-step spatial hash; topological one-ring
 * neighbours are excluded so the solver only resolves non-local surface folds.
 */
export class TriangleSelfCollisionSolver {
  private readonly triangles: SelfTriangle[] = [];
  private readonly adjacency: Set<number>[];
  private readonly radius: number;
  private readonly cellSize: number;
  private readonly buckets = new Map<string, number[]>();
  private readonly bucketPool: number[][] = [];
  private readonly largeTriangles: number[] = [];
  private readonly candidateVertices: Uint32Array | null;
  private readonly candidateSet = new Set<number>();
  private readonly trianglePairKeys = new Set<number>();
  private readonly trianglePairScratch: TrianglePairScratch = {
    pointA: new THREE.Vector3(),
    pointB: new THREE.Vector3(),
    trialA: new THREE.Vector3(),
    trialB: new THREE.Vector3(),
    bestA: new THREE.Vector3(),
    bestB: new THREE.Vector3(),
    centroidA: new THREE.Vector3(),
    centroidB: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    d1: new THREE.Vector3(),
    d2: new THREE.Vector3(),
    offset: new THREE.Vector3(),
    baryA: new Float64Array(3),
    baryB: new Float64Array(3),
    bestBaryA: new Float64Array(3),
    bestBaryB: new Float64Array(3),
    params: new Float64Array(2),
    distanceSq: Infinity,
  };
  private readonly triangle = new THREE.Triangle();
  private readonly triangleB = new THREE.Triangle();
  private readonly peerLocalTriangle = new THREE.Triangle();
  private readonly peerWorldTriangleA = new THREE.Triangle();
  private readonly peerWorldTriangleB = new THREE.Triangle();
  private readonly peerCandidates: THREE.Mesh[] = [];
  private readonly peerWorldBounds = new THREE.Box3();
  private readonly peerLocalBounds = new THREE.Box3();
  private readonly peerInverseWorld = new THREE.Matrix4();
  private readonly peerRootLinear = new THREE.Matrix3();
  private readonly peerRootLinearInverse = new THREE.Matrix3();
  private readonly peerMeshLinear = new THREE.Matrix3();
  private readonly peerMeshLinearInverse = new THREE.Matrix3();
  private readonly peerDelta = new THREE.Vector3();
  private readonly peerTargetDelta = new THREE.Vector3();
  private readonly peerVelocity = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly closest = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();

  constructor(
    indices: ArrayLike<number>,
    vertexCount: number,
    radius = 0.025,
    candidateVertices?: ArrayLike<number>,
  ) {
    this.radius = Math.max(1e-5, radius);
    this.candidateVertices = candidateVertices ? Uint32Array.from(candidateVertices) : null;
    this.cellSize = this.radius * 2;
    this.adjacency = Array.from({ length: vertexCount }, () => new Set<number>());
    for (let cursor = 0; cursor + 2 < indices.length; cursor += 3) {
      const a = Number(indices[cursor]), b = Number(indices[cursor + 1]), c = Number(indices[cursor + 2]);
      if ([a, b, c].some((value) => !Number.isInteger(value) || value < 0 || value >= vertexCount)) continue;
      this.triangles.push({ a, b, c, id: this.triangles.length });
      this.adjacency[a].add(b); this.adjacency[a].add(c);
      this.adjacency[b].add(a); this.adjacency[b].add(c);
      this.adjacency[c].add(a); this.adjacency[c].add(b);
    }
  }

  solve(
    positions: Float32Array,
    inverseMass: ArrayLike<number>,
    previous?: Float32Array,
    velocities?: Float32Array | Float64Array,
  ): number {
    if (!this.triangles.length || !(this.radius > 0)) return 0;
    for (const bucket of this.buckets.values()) {
      bucket.length = 0;
      this.bucketPool.push(bucket);
    }
    this.buckets.clear();
    this.largeTriangles.length = 0;
    const radius = this.radius;
    const cellSize = this.cellSize;
    const cell = (value: number) => Math.floor(value / cellSize);
    const key = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
    const add = (bucketKey: string, triangleId: number) => {
      let bucket = this.buckets.get(bucketKey);
      if (!bucket) {
        bucket = this.bucketPool.pop() ?? [];
        this.buckets.set(bucketKey, bucket);
      }
      bucket.push(triangleId);
    };

    for (const tri of this.triangles) {
      const ai = tri.a * 3, bi = tri.b * 3, ci = tri.c * 3;
      const minX = cell(Math.min(positions[ai], positions[bi], positions[ci]) - radius);
      const minY = cell(Math.min(positions[ai + 1], positions[bi + 1], positions[ci + 1]) - radius);
      const minZ = cell(Math.min(positions[ai + 2], positions[bi + 2], positions[ci + 2]) - radius);
      const maxX = cell(Math.max(positions[ai], positions[bi], positions[ci]) + radius);
      const maxY = cell(Math.max(positions[ai + 1], positions[bi + 1], positions[ci + 1]) + radius);
      const maxZ = cell(Math.max(positions[ai + 2], positions[bi + 2], positions[ci + 2]) + radius);
      const cellCount = (maxX - minX + 1) * (maxY - minY + 1) * (maxZ - minZ + 1);
      if (cellCount > 256) {
        this.largeTriangles.push(tri.id);
        continue;
      }
      for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) {
        add(key(x, y, z), tri.id);
      }
    }

    let contacts = 0;
    this.trianglePairKeys.clear();
    const candidateCount = this.candidateVertices?.length ?? inverseMass.length;
    for (let cursor = 0; cursor < candidateCount; cursor++) {
      const vertex = this.candidateVertices ? this.candidateVertices[cursor] : cursor;
      if (vertex >= inverseMass.length || inverseMass[vertex] <= 0) continue;
      const offset = vertex * 3;
      this.point.set(positions[offset], positions[offset + 1], positions[offset + 2]);
      this.candidateSet.clear();
      for (const triId of this.largeTriangles) this.candidateSet.add(triId);
      const bucket = this.buckets.get(key(cell(this.point.x), cell(this.point.y), cell(this.point.z)));
      if (bucket) for (const triId of bucket) this.candidateSet.add(triId);

      for (const triId of this.candidateSet) {
        const tri = this.triangles[triId];
        if (tri.a === vertex || tri.b === vertex || tri.c === vertex ||
          this.adjacency[vertex].has(tri.a) || this.adjacency[vertex].has(tri.b) || this.adjacency[vertex].has(tri.c)) continue;
        this.triangle.a.set(positions[tri.a * 3], positions[tri.a * 3 + 1], positions[tri.a * 3 + 2]);
        this.triangle.b.set(positions[tri.b * 3], positions[tri.b * 3 + 1], positions[tri.b * 3 + 2]);
        this.triangle.c.set(positions[tri.c * 3], positions[tri.c * 3 + 1], positions[tri.c * 3 + 2]);
        this.triangle.closestPointToPoint(this.point, this.closest);
        const dx = this.point.x - this.closest.x;
        const dy = this.point.y - this.closest.y;
        const dz = this.point.z - this.closest.z;
        const distanceSq = dx * dx + dy * dy + dz * dz;
        if (distanceSq >= radius * radius) continue;
        const distance = Math.sqrt(Math.max(0, distanceSq));
        if (distance > 1e-8) this.direction.set(dx / distance, dy / distance, dz / distance);
        else {
          this.triangle.getNormal(this.normal);
          const signed = previous
            ? (previous[offset] - this.triangle.a.x) * this.normal.x +
              (previous[offset + 1] - this.triangle.a.y) * this.normal.y +
              (previous[offset + 2] - this.triangle.a.z) * this.normal.z
            : 0;
          if (signed < 0 || (Math.abs(signed) < 1e-8 && vertex % 2 === 0)) this.normal.negate();
          this.direction.copy(this.normal);
        }
        const correction = radius - distance;
        positions[offset] += this.direction.x * correction;
        positions[offset + 1] += this.direction.y * correction;
        positions[offset + 2] += this.direction.z * correction;
        if (previous) {
          previous[offset] += this.direction.x * correction;
          previous[offset + 1] += this.direction.y * correction;
          previous[offset + 2] += this.direction.z * correction;
        }
        if (velocities) {
          const normalSpeed = velocities[offset] * this.direction.x +
            velocities[offset + 1] * this.direction.y + velocities[offset + 2] * this.direction.z;
          if (normalSpeed < 0) {
            velocities[offset] -= this.direction.x * normalSpeed;
            velocities[offset + 1] -= this.direction.y * normalSpeed;
            velocities[offset + 2] -= this.direction.z * normalSpeed;
          }
        }
        this.point.set(positions[offset], positions[offset + 1], positions[offset + 2]);
        contacts += 1;
      }
    }

    // Triangle/triangle contact includes edge/edge closest features. This
    // catches folded layers whose edges cross while all six vertices remain
    // outside the opposing triangle faces.
    const rememberPair = (first: number, second: number) => {
      if (first === second) return;
      const low = Math.min(first, second), high = Math.max(first, second);
      const key = low * this.triangles.length + high;
      if (this.trianglePairKeys.has(key)) return;
      this.trianglePairKeys.add(key);
      contacts += this.solveTrianglePair(
        this.triangles[low], this.triangles[high], positions, inverseMass, previous, velocities,
      );
    };
    for (const bucket of this.buckets.values()) {
      for (let first = 0; first < bucket.length; first++) {
        for (let second = first + 1; second < bucket.length; second++) {
          rememberPair(bucket[first], bucket[second]);
        }
      }
    }
    for (const large of this.largeTriangles) {
      for (let other = 0; other < this.triangles.length; other++) rememberPair(large, other);
    }
    return contacts;
  }

  /**
   * Resolve full triangle/triangle contacts against nearby scene surfaces.
   * Static meshes act as infinite-mass obstacles; other deformable rigs expose
   * their inverse masses so contact corrections are shared bilaterally.
   */
  solveAgainstMeshes(
    root: THREE.Object3D,
    positions: Float32Array,
    inverseMass: ArrayLike<number>,
    previous: Float32Array | undefined,
    colliders: TriangleColliderSource | undefined,
    velocities?: Float32Array | Float64Array,
  ): number {
    if (!colliders || !this.triangles.length) return 0;
    root.updateWorldMatrix(true, false);
    this.peerRootLinear.setFromMatrix4(root.matrixWorld);
    this.peerRootLinearInverse.copy(this.peerRootLinear).invert();
    let contacts = 0;
    const sourceOffset = (vertex: number) => vertex * 3;
    const meshes: readonly THREE.Mesh[] = colliders instanceof TriangleColliderBroadPhase
      ? this.peerCandidates
      : colliders;

    for (const source of this.triangles) {
      const sourceA = sourceOffset(source.a), sourceB = sourceOffset(source.b), sourceC = sourceOffset(source.c);
      this.peerLocalTriangle.a.set(positions[sourceA], positions[sourceA + 1], positions[sourceA + 2]);
      this.peerLocalTriangle.b.set(positions[sourceB], positions[sourceB + 1], positions[sourceB + 2]);
      this.peerLocalTriangle.c.set(positions[sourceC], positions[sourceC + 1], positions[sourceC + 2]);
      this.peerWorldTriangleA.a.copy(this.peerLocalTriangle.a).applyMatrix4(root.matrixWorld);
      this.peerWorldTriangleA.b.copy(this.peerLocalTriangle.b).applyMatrix4(root.matrixWorld);
      this.peerWorldTriangleA.c.copy(this.peerLocalTriangle.c).applyMatrix4(root.matrixWorld);
      this.peerWorldBounds.makeEmpty()
        .expandByPoint(this.peerWorldTriangleA.a)
        .expandByPoint(this.peerWorldTriangleA.b)
        .expandByPoint(this.peerWorldTriangleA.c)
        .expandByScalar(this.radius);

      const candidates = colliders instanceof TriangleColliderBroadPhase
        ? colliders.query(this.peerWorldBounds, this.peerCandidates)
        : meshes;
      for (const mesh of candidates) {
        let ancestor: THREE.Object3D | null = mesh;
        let belongsToSelf = false;
        while (ancestor) {
          if (ancestor === root) { belongsToSelf = true; break; }
          ancestor = ancestor.parent;
        }
        if (!mesh.visible || belongsToSelf || mesh.userData.kinetixStudioHelper) continue;
        mesh.updateWorldMatrix(true, false);
        const geometry = mesh.geometry;
        if (!geometry?.getAttribute('position')) continue;
        const bvh = getTriangleSurfaceBvh(geometry);
        this.peerInverseWorld.copy(mesh.matrixWorld).invert();
        this.peerMeshLinear.setFromMatrix4(mesh.matrixWorld);
        this.peerMeshLinearInverse.copy(this.peerMeshLinear).invert();
        mesh.getWorldScale(this.normal);
        const minScale = Math.max(1e-5, Math.min(
          Math.abs(this.normal.x), Math.abs(this.normal.y), Math.abs(this.normal.z),
        ));
        const localRadius = this.radius / minScale;
        this.peerLocalBounds.copy(this.peerWorldBounds)
          .applyMatrix4(this.peerInverseWorld)
          .expandByScalar(localRadius);
        const targetState = mesh.userData.kinetixDeformableSurface as DeformableSurfaceState | undefined;
        if (targetState?.root === root) continue;
        let meshChanged = false;

        bvh.query(this.peerLocalBounds, (targetTriangleId) => {
          bvh.readTriangle(targetTriangleId, this.peerLocalTriangle);
          this.peerWorldTriangleB.a.copy(this.peerLocalTriangle.a).applyMatrix4(mesh.matrixWorld);
          this.peerWorldTriangleB.b.copy(this.peerLocalTriangle.b).applyMatrix4(mesh.matrixWorld);
          this.peerWorldTriangleB.c.copy(this.peerLocalTriangle.c).applyMatrix4(mesh.matrixWorld);
          const scratch = this.trianglePairScratch;
          const distanceSq = closestTrianglePair(this.peerWorldTriangleA, this.peerWorldTriangleB, scratch);
          if (distanceSq >= this.radius * this.radius) return;
          const distance = Math.sqrt(Math.max(0, distanceSq));
          if (distance > 1e-8) {
            scratch.normal.subVectors(scratch.bestA, scratch.bestB).multiplyScalar(1 / distance);
          } else {
            const peerRoot = targetState?.root;
            if (peerRoot && root.id > peerRoot.id) {
              // Use the lower-id object's face normal as the shared canonical
              // contact direction. Reversing which rig is solving therefore
              // reverses the correction instead of undoing its peer's impulse.
              this.peerWorldTriangleB.getNormal(scratch.normal).negate();
            } else {
              this.peerWorldTriangleA.getNormal(scratch.normal);
              if (!peerRoot) {
                scratch.centroidA.copy(this.peerWorldTriangleA.a)
                  .add(this.peerWorldTriangleA.b).add(this.peerWorldTriangleA.c).multiplyScalar(1 / 3);
                scratch.centroidB.copy(this.peerWorldTriangleB.a)
                  .add(this.peerWorldTriangleB.b).add(this.peerWorldTriangleB.c).multiplyScalar(1 / 3);
                const side = scratch.centroidA.sub(scratch.centroidB).dot(scratch.normal);
                if (side < 0 || (Math.abs(side) < 1e-8 && root.id > mesh.id)) scratch.normal.negate();
              }
            }
          }

          const targetIndex = geometry.index;
          const targetFirst = targetTriangleId * 3;
          const targetVertices = [
            targetIndex ? targetIndex.getX(targetFirst) : targetFirst,
            targetIndex ? targetIndex.getX(targetFirst + 1) : targetFirst + 1,
            targetIndex ? targetIndex.getX(targetFirst + 2) : targetFirst + 2,
          ];
          const targetMass = targetState?.inverseMass;
          const targetPositions = targetState?.positions;
          const targetPrevious = targetState?.previous;
          const targetVelocities = targetState?.velocities;
          let denominator = 0;
          const sourceVertices = [source.a, source.b, source.c];
          for (let corner = 0; corner < 3; corner++) {
            denominator += inverseMass[sourceVertices[corner]] * scratch.bestBaryA[corner] ** 2;
            denominator += (targetMass?.[targetVertices[corner]] ?? 0) * scratch.bestBaryB[corner] ** 2;
          }
          if (denominator < 1e-12) return;
          const correction = Math.min(this.radius - distance, this.radius * 0.5);

          for (let corner = 0; corner < 3; corner++) {
            const sourceVertex = sourceVertices[corner];
            const sourceIndex = sourceOffset(sourceVertex);
            const sourceScale = correction * inverseMass[sourceVertex] *
              scratch.bestBaryA[corner] / denominator;
            this.peerDelta.copy(scratch.normal).multiplyScalar(sourceScale)
              .applyMatrix3(this.peerRootLinearInverse);
            positions[sourceIndex] += this.peerDelta.x;
            positions[sourceIndex + 1] += this.peerDelta.y;
            positions[sourceIndex + 2] += this.peerDelta.z;
            if (previous) {
              previous[sourceIndex] += this.peerDelta.x;
              previous[sourceIndex + 1] += this.peerDelta.y;
              previous[sourceIndex + 2] += this.peerDelta.z;
            }
            if (velocities) {
              this.peerVelocity.set(velocities[sourceIndex], velocities[sourceIndex + 1], velocities[sourceIndex + 2])
                .applyMatrix3(this.peerRootLinear);
              const normalSpeed = this.peerVelocity.dot(scratch.normal);
              if (normalSpeed < 0) {
                this.peerVelocity.addScaledVector(scratch.normal, -normalSpeed)
                  .applyMatrix3(this.peerRootLinearInverse);
                velocities[sourceIndex] = this.peerVelocity.x;
                velocities[sourceIndex + 1] = this.peerVelocity.y;
                velocities[sourceIndex + 2] = this.peerVelocity.z;
              }
            }

            const targetVertex = targetVertices[corner];
            const targetInverseMass = targetMass?.[targetVertex] ?? 0;
            if (!targetPositions || targetInverseMass <= 0) continue;
            const targetIndexOffset = targetVertex * 3;
            const targetScale = correction * targetInverseMass *
              scratch.bestBaryB[corner] / denominator;
            this.peerTargetDelta.copy(scratch.normal).multiplyScalar(-targetScale)
              .applyMatrix3(this.peerMeshLinearInverse);
            targetPositions[targetIndexOffset] += this.peerTargetDelta.x;
            targetPositions[targetIndexOffset + 1] += this.peerTargetDelta.y;
            targetPositions[targetIndexOffset + 2] += this.peerTargetDelta.z;
            if (targetPrevious) {
              targetPrevious[targetIndexOffset] += this.peerTargetDelta.x;
              targetPrevious[targetIndexOffset + 1] += this.peerTargetDelta.y;
              targetPrevious[targetIndexOffset + 2] += this.peerTargetDelta.z;
            }
            if (targetVelocities) {
              this.peerVelocity.set(
                targetVelocities[targetIndexOffset],
                targetVelocities[targetIndexOffset + 1],
                targetVelocities[targetIndexOffset + 2],
              ).applyMatrix3(this.peerMeshLinear);
              const normalSpeed = this.peerVelocity.dot(scratch.normal);
              if (normalSpeed > 0) {
                this.peerVelocity.addScaledVector(scratch.normal, -normalSpeed)
                  .applyMatrix3(this.peerMeshLinearInverse);
                targetVelocities[targetIndexOffset] = this.peerVelocity.x;
                targetVelocities[targetIndexOffset + 1] = this.peerVelocity.y;
                targetVelocities[targetIndexOffset + 2] = this.peerVelocity.z;
              }
            }
            const targetAttribute = geometry.getAttribute('position') as THREE.BufferAttribute;
            if (targetAttribute.array !== targetPositions) {
              targetAttribute.setXYZ(
                targetVertex,
                targetPositions[targetIndexOffset],
                targetPositions[targetIndexOffset + 1],
                targetPositions[targetIndexOffset + 2],
              );
            }
            meshChanged = true;
          }
          contacts += 1;
        });
        if (meshChanged) {
          const targetAttribute = geometry.getAttribute('position') as THREE.BufferAttribute;
          targetAttribute.needsUpdate = true;
          // Corrections can move a peer triangle into the next source
          // triangle's query region. Keep the local BVH bounds coherent
          // within this contact pass, not only on the next render frame.
          bvh.refit();
        }
      }
    }
    return contacts;
  }

  private solveTrianglePair(
    first: SelfTriangle,
    second: SelfTriangle,
    positions: Float32Array,
    inverseMass: ArrayLike<number>,
    previous?: Float32Array,
    velocities?: Float32Array | Float64Array,
  ): number {
    const firstVertices = [first.a, first.b, first.c];
    const secondVertices = [second.a, second.b, second.c];
    for (const a of firstVertices) for (const b of secondVertices) {
      if (a === b || this.adjacency[a].has(b)) return 0;
    }
    const offset = (vertex: number) => vertex * 3;
    this.triangle.a.set(positions[offset(first.a)], positions[offset(first.a) + 1], positions[offset(first.a) + 2]);
    this.triangle.b.set(positions[offset(first.b)], positions[offset(first.b) + 1], positions[offset(first.b) + 2]);
    this.triangle.c.set(positions[offset(first.c)], positions[offset(first.c) + 1], positions[offset(first.c) + 2]);
    this.triangleB.a.set(positions[offset(second.a)], positions[offset(second.a) + 1], positions[offset(second.a) + 2]);
    this.triangleB.b.set(positions[offset(second.b)], positions[offset(second.b) + 1], positions[offset(second.b) + 2]);
    this.triangleB.c.set(positions[offset(second.c)], positions[offset(second.c) + 1], positions[offset(second.c) + 2]);
    const scratch = this.trianglePairScratch;
    const distanceSq = closestTrianglePair(this.triangle, this.triangleB, scratch);
    const radiusSq = this.radius * this.radius;
    if (distanceSq >= radiusSq) return 0;
    const distance = Math.sqrt(Math.max(0, distanceSq));
    if (distance > 1e-8) {
      scratch.normal.subVectors(scratch.bestA, scratch.bestB).multiplyScalar(1 / distance);
    } else {
      this.triangle.getNormal(scratch.normal);
      scratch.centroidA.copy(this.triangle.a).add(this.triangle.b).add(this.triangle.c).multiplyScalar(1 / 3);
      scratch.centroidB.copy(this.triangleB.a).add(this.triangleB.b).add(this.triangleB.c).multiplyScalar(1 / 3);
      const side = scratch.centroidA.sub(scratch.centroidB).dot(scratch.normal);
      if (side < 0 || (Math.abs(side) < 1e-8 && first.id > second.id)) scratch.normal.negate();
    }

    const firstIndices = firstVertices;
    const secondIndices = secondVertices;
    let denominator = 0;
    for (let corner = 0; corner < 3; corner++) {
      denominator += inverseMass[firstIndices[corner]] * scratch.bestBaryA[corner] ** 2;
      denominator += inverseMass[secondIndices[corner]] * scratch.bestBaryB[corner] ** 2;
    }
    if (denominator < 1e-12) return 0;
    const correction = Math.min(this.radius - distance, this.radius * 0.5);
    for (let corner = 0; corner < 3; corner++) {
      const firstVertex = firstIndices[corner];
      const firstOffset = offset(firstVertex);
      const firstScale = correction * inverseMass[firstVertex] * scratch.bestBaryA[corner] / denominator;
      const firstX = scratch.normal.x * firstScale;
      const firstY = scratch.normal.y * firstScale;
      const firstZ = scratch.normal.z * firstScale;
      positions[firstOffset] += firstX;
      positions[firstOffset + 1] += firstY;
      positions[firstOffset + 2] += firstZ;
      if (previous) {
        previous[firstOffset] += firstX;
        previous[firstOffset + 1] += firstY;
        previous[firstOffset + 2] += firstZ;
      }
      if (velocities) {
        const inward = velocities[firstOffset] * scratch.normal.x +
          velocities[firstOffset + 1] * scratch.normal.y + velocities[firstOffset + 2] * scratch.normal.z;
        if (inward < 0) {
          velocities[firstOffset] -= scratch.normal.x * inward * scratch.bestBaryA[corner];
          velocities[firstOffset + 1] -= scratch.normal.y * inward * scratch.bestBaryA[corner];
          velocities[firstOffset + 2] -= scratch.normal.z * inward * scratch.bestBaryA[corner];
        }
      }

      const secondVertex = secondIndices[corner];
      const secondOffset = offset(secondVertex);
      const secondScale = correction * inverseMass[secondVertex] * scratch.bestBaryB[corner] / denominator;
      const secondX = -scratch.normal.x * secondScale;
      const secondY = -scratch.normal.y * secondScale;
      const secondZ = -scratch.normal.z * secondScale;
      positions[secondOffset] += secondX;
      positions[secondOffset + 1] += secondY;
      positions[secondOffset + 2] += secondZ;
      if (previous) {
        previous[secondOffset] += secondX;
        previous[secondOffset + 1] += secondY;
        previous[secondOffset + 2] += secondZ;
      }
      if (velocities) {
        const inward = -(velocities[secondOffset] * scratch.normal.x +
          velocities[secondOffset + 1] * scratch.normal.y + velocities[secondOffset + 2] * scratch.normal.z);
        if (inward < 0) {
          velocities[secondOffset] += scratch.normal.x * inward * scratch.bestBaryB[corner];
          velocities[secondOffset + 1] += scratch.normal.y * inward * scratch.bestBaryB[corner];
          velocities[secondOffset + 2] += scratch.normal.z * inward * scratch.bestBaryB[corner];
        }
      }
    }
    return 1;
  }
}
