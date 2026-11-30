import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export type SculptBrushMode = 'inflate' | 'deflate' | 'smooth' | 'flatten' | 'grab';

type GeometryWithBVH = THREE.BufferGeometry & { boundsTree?: MeshBVH };

export type SculptBrushOptions = {
  center: THREE.Vector3;
  radius: number;
  strength: number;
  mode: SculptBrushMode;
  direction?: THREE.Vector3;
  flattenNormal?: THREE.Vector3;
};

export type SculptBrushResult = {
  touchedVertices: number;
  refitNodes: number;
};

export function applySculptBrush(
  geometry: THREE.BufferGeometry,
  options: SculptBrushOptions
): SculptBrushResult {
  const position = geometry.getAttribute('position');
  if (!position || position.count < 3) return { touchedVertices: 0, refitNodes: 0 };
  const radius = Math.max(0.0001, options.radius);
  const strength = THREE.MathUtils.clamp(options.strength, 0, 1);
  const geometryWithBvh = geometry as GeometryWithBVH;
  const tree = geometryWithBvh.boundsTree ?? new MeshBVH(geometry);
  geometryWithBvh.boundsTree = tree;

  const brushSphere = new THREE.Sphere(options.center, radius);
  const affectedNodes = new Set<number>();
  const changedVertices = new Set<number>();
  const index = geometry.index;
  const direction = options.direction?.clone() ?? new THREE.Vector3();
  const planeNormal = options.flattenNormal?.clone().normalize() ?? new THREE.Vector3(0, 1, 0);
  const pointA = new THREE.Vector3();
  const pointB = new THREE.Vector3();
  const pointC = new THREE.Vector3();
  const average = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  const normalAttribute = geometry.getAttribute('normal');

  tree.shapecast({
    intersectsBounds: (box, _isLeaf, _score, _depth, nodeIndex) => {
      if (!box.intersectsSphere(brushSphere)) return 0;
      affectedNodes.add(nodeIndex);
      return 1;
    },
    intersectsTriangle: (_triangle, triangleIndex) => {
      const resolvedTriangle = tree.resolveTriangleIndex(triangleIndex);
      const offset = resolvedTriangle * 3;
      const ia = index ? index.getX(offset) : offset;
      const ib = index ? index.getX(offset + 1) : offset + 1;
      const ic = index ? index.getX(offset + 2) : offset + 2;
      pointA.fromBufferAttribute(position, ia);
      pointB.fromBufferAttribute(position, ib);
      pointC.fromBufferAttribute(position, ic);
      const trianglePoints = [ia, ib, ic];
      const originalPoints = [pointA.clone(), pointB.clone(), pointC.clone()];

      for (let corner = 0; corner < 3; corner++) {
        const vertexIndex = trianglePoints[corner];
        if (changedVertices.has(vertexIndex)) continue;
        const original = originalPoints[corner];
        const distance = original.distanceTo(options.center);
        if (distance >= radius) continue;
        const falloff = Math.pow(1 - distance / radius, 2);
        const maskAttribute = geometry.getAttribute('kinetixMask');
        const unmaskedWeight = maskAttribute ? 1 - THREE.MathUtils.clamp(maskAttribute.getX(vertexIndex), 0, 1) : 1;
        const amount = strength * falloff * unmaskedWeight;
        if (amount <= 1e-5) continue;
        vertex.copy(original);

        if (options.mode === 'inflate' || options.mode === 'deflate') {
          if (normalAttribute) normal.fromBufferAttribute(normalAttribute, vertexIndex).normalize();
          else normal.copy(original).normalize();
          vertex.addScaledVector(normal, amount * (options.mode === 'inflate' ? 1 : -1));
        } else if (options.mode === 'grab') {
          vertex.addScaledVector(direction, amount);
        } else if (options.mode === 'flatten') {
          const planeDistance = original.clone().sub(options.center).dot(planeNormal);
          vertex.addScaledVector(planeNormal, -planeDistance * amount);
        } else if (options.mode === 'smooth') {
          average.copy(pointA).add(pointB).add(pointC).sub(original).multiplyScalar(0.5);
          vertex.lerp(average, amount * 0.65);
        }

        position.setXYZ(vertexIndex, vertex.x, vertex.y, vertex.z);
        changedVertices.add(vertexIndex);
      }
      return false;
    },
  });

  if (changedVertices.size) {
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    tree.refit(affectedNodes);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }

  return { touchedVertices: changedVertices.size, refitNodes: affectedNodes.size };
}
