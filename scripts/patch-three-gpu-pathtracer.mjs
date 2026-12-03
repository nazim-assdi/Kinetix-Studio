import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const target = resolve(
  'node_modules/three-gpu-pathtracer/src/webgpu/nodes/debugBounds.wgsl.js'
);

let source;
try {
  source = await readFile(target, 'utf8');
} catch {
  // Path tracing is an optional dynamic import. If the package is not installed,
  // do not block the rest of the editor's dependency installation.
  console.log('[Kinetix] Optional WebGPU path tracer not installed; patch skipped.');
  process.exit(0);
}

if (!source.includes('intersectsTriangle')) {
  console.log('[Kinetix] WebGPU BVH compatibility patch already applied.');
  process.exit(0);
}

const previousImport = 'bvhNodeStruct, intersectsTriangle }';
const nextImport = 'bvhNodeStruct, intersectRayTriangle }';
const previousCall = '${ intersectsTriangle }( ray, a, b, c )';
const nextCall = '${ intersectRayTriangle }( ray, a, b, c, 0.0 )';

if (!source.includes(previousImport) || !source.includes(previousCall)) {
  throw new Error(
    '[Kinetix] Unrecognized three-gpu-pathtracer WebGPU BVH helper. ' +
    'The pinned compatibility patch must be reviewed before upgrading that dependency.'
  );
}

source = source.replace(previousImport, nextImport).replace(previousCall, nextCall);
await writeFile(target, source, 'utf8');
console.log('[Kinetix] Patched three-gpu-pathtracer to use three-mesh-bvh 0.10 intersectRayTriangle.');
