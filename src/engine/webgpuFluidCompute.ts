import type { StableFluidVolumeSimulation, VolumeEmitterSettings } from './volumetricFluid3d';

interface GPUBufferRuntime {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}
interface GPUComputePassRuntime {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, group: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}
interface GPUCommandEncoderRuntime {
  beginComputePass(): GPUComputePassRuntime;
  copyBufferToBuffer(source: GPUBufferRuntime, sourceOffset: number, destination: GPUBufferRuntime, destinationOffset: number, size: number): void;
  finish(): unknown;
}
interface GPUComputePipelineRuntime { getBindGroupLayout(index: number): unknown; }
interface GPUQueueRuntime {
  writeBuffer(buffer: GPUBufferRuntime, offset: number, data: ArrayBuffer | ArrayBufferView, dataOffset?: number, size?: number): void;
  submit(commands: unknown[]): void;
}
interface GPUDeviceRuntime {
  queue: GPUQueueRuntime;
  lost: Promise<unknown>;
  createBuffer(descriptor: { size: number; usage: number; label?: string }): GPUBufferRuntime;
  createShaderModule(descriptor: { code: string; label?: string }): { getCompilationInfo?: () => Promise<{ messages: Array<{ type: string; message: string }> }> };
  createComputePipeline(descriptor: { layout: string; compute: { module: unknown; entryPoint: string }; label?: string }): GPUComputePipelineRuntime;
  createBindGroup(descriptor: { layout: unknown; entries: Array<{ binding: number; resource: { buffer: GPUBufferRuntime } }>; label?: string }): unknown;
  createCommandEncoder(): GPUCommandEncoderRuntime;
  destroy(): void;
}
interface GPUAdapterRuntime { requestDevice(): Promise<GPUDeviceRuntime>; }
interface GPUApiRuntime { requestAdapter(): Promise<GPUAdapterRuntime | null>; }

const GPU_BUFFER_USAGE = { MAP_READ: 0x0001, COPY_SRC: 0x0004, COPY_DST: 0x0008, UNIFORM: 0x0040, STORAGE: 0x0080 };
const GPU_MAP_READ = 0x0001;

const FLUID_WGSL = [
'struct Params {',
'  dims: vec4<u32>,',
'  step: vec4<f32>,',
'  emitter: vec4<f32>,',
'  physical: vec4<f32>,',
'};',
'@group(0) @binding(0) var<uniform> params: Params;',
'@group(0) @binding(1) var<storage, read> velocityIn: array<vec4<f32>>;',
'@group(0) @binding(2) var<storage, read> scalarIn: array<vec4<f32>>;',
'@group(0) @binding(3) var<storage, read_write> velocityOut: array<vec4<f32>>;',
'@group(0) @binding(4) var<storage, read_write> scalarOut: array<vec4<f32>>;',
'@group(0) @binding(5) var<storage, read> chemistryIn: array<vec4<f32>>;',
'@group(0) @binding(6) var<storage, read_write> chemistryOut: array<vec4<f32>>;',
'fn cellIndex(x: i32, y: i32, z: i32) -> u32 {',
'  let nx = i32(params.dims.x); let ny = i32(params.dims.y); let nz = i32(params.dims.z);',
'  let cx = clamp(x, 0, nx - 1); let cy = clamp(y, 0, ny - 1); let cz = clamp(z, 0, nz - 1);',
'  return u32(cx + nx * (cy + ny * cz));',
'}',
'fn sampleScalar(p: vec3<f32>) -> vec4<f32> {',
'  let hi = vec3<f32>(f32(params.dims.x-2u), f32(params.dims.y-2u), f32(params.dims.z-2u));',
'  let q = clamp(p, vec3<f32>(1.0), hi);',
'  let a = vec3<i32>(floor(q));',
'  let b = min(a+vec3<i32>(1), vec3<i32>(i32(params.dims.x-2u),i32(params.dims.y-2u),i32(params.dims.z-2u)));',
'  let f = fract(q);',
'  let c000=scalarIn[cellIndex(a.x,a.y,a.z)]; let c100=scalarIn[cellIndex(b.x,a.y,a.z)];',
'  let c010=scalarIn[cellIndex(a.x,b.y,a.z)]; let c110=scalarIn[cellIndex(b.x,b.y,a.z)];',
'  let c001=scalarIn[cellIndex(a.x,a.y,b.z)]; let c101=scalarIn[cellIndex(b.x,a.y,b.z)];',
'  let c011=scalarIn[cellIndex(a.x,b.y,b.z)]; let c111=scalarIn[cellIndex(b.x,b.y,b.z)];',
'  return mix(mix(mix(c000,c100,f.x),mix(c010,c110,f.x),f.y),mix(mix(c001,c101,f.x),mix(c011,c111,f.x),f.y),f.z);',
'}',
'fn sampleChemistry(p: vec3<f32>) -> vec4<f32> {',
'  let hi = vec3<f32>(f32(params.dims.x-2u), f32(params.dims.y-2u), f32(params.dims.z-2u));',
'  let q = clamp(p, vec3<f32>(1.0), hi);',
'  let a = vec3<i32>(floor(q));',
'  let b = min(a+vec3<i32>(1), vec3<i32>(i32(params.dims.x-2u),i32(params.dims.y-2u),i32(params.dims.z-2u)));',
'  let f = fract(q);',
'  let c000=chemistryIn[cellIndex(a.x,a.y,a.z)]; let c100=chemistryIn[cellIndex(b.x,a.y,a.z)];',
'  let c010=chemistryIn[cellIndex(a.x,b.y,a.z)]; let c110=chemistryIn[cellIndex(b.x,b.y,a.z)];',
'  let c001=chemistryIn[cellIndex(a.x,a.y,b.z)]; let c101=chemistryIn[cellIndex(b.x,a.y,b.z)];',
'  let c011=chemistryIn[cellIndex(a.x,b.y,b.z)]; let c111=chemistryIn[cellIndex(b.x,b.y,b.z)];',
'  return mix(mix(mix(c000,c100,f.x),mix(c010,c110,f.x),f.y),mix(mix(c001,c101,f.x),mix(c011,c111,f.x),f.y),f.z);',
'}',
'fn sampleVelocity(p: vec3<f32>) -> vec4<f32> {',
'  let hi = vec3<f32>(f32(params.dims.x-2u), f32(params.dims.y-2u), f32(params.dims.z-2u));',
'  let q = clamp(p, vec3<f32>(1.0), hi);',
'  let a = vec3<i32>(floor(q));',
'  let b = min(a+vec3<i32>(1), vec3<i32>(i32(params.dims.x-2u),i32(params.dims.y-2u),i32(params.dims.z-2u)));',
'  let f = fract(q);',
'  let c000=velocityIn[cellIndex(a.x,a.y,a.z)]; let c100=velocityIn[cellIndex(b.x,a.y,a.z)];',
'  let c010=velocityIn[cellIndex(a.x,b.y,a.z)]; let c110=velocityIn[cellIndex(b.x,b.y,a.z)];',
'  let c001=velocityIn[cellIndex(a.x,a.y,b.z)]; let c101=velocityIn[cellIndex(b.x,a.y,b.z)];',
'  let c011=velocityIn[cellIndex(a.x,b.y,b.z)]; let c111=velocityIn[cellIndex(b.x,b.y,b.z)];',
'  return mix(mix(mix(c000,c100,f.x),mix(c010,c110,f.x),f.y),mix(mix(c001,c101,f.x),mix(c011,c111,f.x),f.y),f.z);',
'}',
'fn curlAt(x: i32, y: i32, z: i32) -> vec3<f32> {',
'  let xp=velocityIn[cellIndex(x+1,y,z)].xyz; let xm=velocityIn[cellIndex(x-1,y,z)].xyz;',
'  let yp=velocityIn[cellIndex(x,y+1,z)].xyz; let ym=velocityIn[cellIndex(x,y-1,z)].xyz;',
'  let zp=velocityIn[cellIndex(x,y,z+1)].xyz; let zm=velocityIn[cellIndex(x,y,z-1)].xyz;',
'  return 0.5*vec3<f32>((yp.z-ym.z)-(zp.y-zm.y),(zp.x-zm.x)-(xp.z-xm.z),(xp.y-xm.y)-(yp.x-ym.x));',
'}',
'fn curlMagnitude(x: i32, y: i32, z: i32) -> f32 { return length(curlAt(x,y,z)); }',
'@compute @workgroup_size(64)',
'fn main(@builtin(global_invocation_id) globalId: vec3<u32>) {',
'  let i=globalId.x; let nx=params.dims.x; let ny=params.dims.y; let nz=params.dims.z;',
'  let total=nx*ny*nz; if(i>=total){return;}',
'  let op=params.dims.w; let x=i%nx; let y=(i/nx)%ny; let z=i/(nx*ny);',
'  let boundary=x==0u||y==0u||z==0u||x>=nx-1u||y>=ny-1u||z>=nz-1u;',
'  let ix=i32(x); let iy=i32(y); let iz=i32(z);',
'  if(boundary){velocityOut[i]=vec4<f32>(0.0);scalarOut[i]=vec4<f32>(0.0);chemistryOut[i]=vec4<f32>(1.0,0.0,0.0,0.0);return;}',
'  let left=cellIndex(ix-1,iy,iz); let right=cellIndex(ix+1,iy,iz);',
'  let down=cellIndex(ix,iy-1,iz); let up=cellIndex(ix,iy+1,iz);',
'  let back=cellIndex(ix,iy,iz-1); let front=cellIndex(ix,iy,iz+1);',
'  if(op==0u){',
'    let dt=params.step.x; let mode=params.step.y; let oldVelocity=velocityIn[i];',
'    let traced=vec3<f32>(f32(x),f32(y),f32(z))-oldVelocity.xyz*dt;',
'    var velocity=sampleVelocity(traced).xyz; let old=sampleScalar(traced);',
'    var density=old.x; var temperature=old.y; var fuel=old.z;',
'    let oldChemistry=sampleChemistry(traced);',
'    var oxygen=clamp(oldChemistry.x+(1.0-oldChemistry.x)*clamp((0.08+params.emitter.y*0.08)*dt,0.0,0.025),0.0,1.0);',
'    var soot=max(0.0,oldChemistry.y);',
'    let spread=max(0.1,params.emitter.x); let cx=(f32(nx)-1.0)*0.5; let cz=(f32(nz)-1.0)*0.5;',
'    let cy=select(1.7,f32(ny)*0.36,mode>1.5);',
'    let rx=max(1.35,spread*f32(nx)*0.12); let rz=max(1.35,spread*f32(nz)*0.12);',
'    let ry=select(max(1.5,spread*1.25),rx,mode>1.5);',
'    let d=vec3<f32>((f32(x)-cx)/rx,(f32(y)-cy)/ry,(f32(z)-cz)/rz);',
'    let r2=dot(d,d); let pulse=select(1.0,max(0.0,1.0-params.emitter.w/0.28),mode>1.5);',
'    let source=exp(-r2*select(1.7,1.2,mode>1.5))*pulse;',
'    if(mode<0.5){fuel=min(1.6,fuel+source*dt*4.8);temperature=min(4.5,temperature+source*dt*5.2);density=min(1.5,density+source*dt*0.8);}',
'    else if(mode<1.5){density=min(1.6,density+source*dt*3.4);soot=min(1.8,soot+source*dt*1.4);temperature=min(1.2,temperature+source*dt*0.95);}',
'    else{fuel=min(1.8,fuel+source*dt*3.8);temperature=min(5.0,temperature+source*dt*9.0);density=min(1.8,density+source*dt*4.2);soot=min(1.8,soot+source*dt*0.85);velocity+=normalize(d+vec3<f32>(0.0001))*source*pulse*dt*12.0;}',
'    let reactionRate=0.28+temperature*0.32;',
'    let burn=min(min(fuel,oxygen*0.62),fuel*reactionRate*dt);',
'    fuel=max(0.0,fuel-burn); oxygen=max(0.0,oxygen-burn*0.82);',
'    temperature=min(5.0,temperature+burn*4.6);',
'    soot=min(1.8,soot+burn*(0.28+(1.0-oxygen)*0.2));',
'    let sootOxidation=max(0.0,oxygen-0.62)*dt*0.12;',
'    soot=max(0.0,soot-sootOxidation)*exp(-dt*0.12);',
'    density=min(1.8,density+burn*0.28+soot*dt*0.025);',
'    velocity.y+=(temperature*params.step.z-density*0.2)*2.1*dt;',
'    velocity.y+=params.emitter.z*source*dt*0.72;',
'    let phase=params.emitter.w*4.1+f32(x)*0.73+f32(y)*0.41+f32(z)*0.59;',
'    velocity.x+=sin(phase+f32(z)*0.13)*params.emitter.y*source*dt*1.7;',
'    velocity.z+=cos(phase*0.91+f32(x)*0.17)*params.emitter.y*source*dt*1.7;',
'    density=clamp(density*exp(-clamp(params.step.w,0.1,4.0)*dt*0.72),0.0,1.8);',
'    temperature=clamp(temperature*exp(-dt*1.55),0.0,5.0); fuel=clamp(fuel*exp(-dt*0.6),0.0,1.8);',
'    velocity=clamp(velocity,vec3<f32>(-26.0),vec3<f32>(26.0));',
'    velocityOut[i]=vec4<f32>(velocity,0.0); scalarOut[i]=vec4<f32>(density,temperature,fuel,0.0);',
'    chemistryOut[i]=vec4<f32>(oxygen,soot,0.0,0.0); return;',
'  }',
'  if(op==5u){',
'    let v=velocityIn[i].xyz; let avgV=(velocityIn[left].xyz+velocityIn[right].xyz+velocityIn[down].xyz+velocityIn[up].xyz+velocityIn[back].xyz+velocityIn[front].xyz)/6.0;',
'    let s=scalarIn[i]; let avgS=(scalarIn[left].xyz+scalarIn[right].xyz+scalarIn[down].xyz+scalarIn[up].xyz+scalarIn[back].xyz+scalarIn[front].xyz)/6.0;',
'    velocityOut[i]=vec4<f32>(mix(v,avgV,clamp(params.step.x*0.12,0.0,0.018)),velocityIn[i].w);',
'    scalarOut[i]=vec4<f32>(mix(s.xyz,avgS,clamp(params.step.x*0.2,0.0,0.024)),s.w);',
'    let chemistry=chemistryIn[i];',
'    let averageChemistry=(chemistryIn[left].xy+chemistryIn[right].xy+chemistryIn[down].xy+chemistryIn[up].xy+chemistryIn[back].xy+chemistryIn[front].xy)/6.0;',
'    chemistryOut[i]=vec4<f32>(mix(chemistry.xy,averageChemistry,clamp(params.step.x*0.16,0.0,0.02)),0.0,0.0); return;',
'  }',
'  if(op==1u){',
'    let v=velocityIn[i].xyz; let div=-0.5*((velocityIn[right].x-velocityIn[left].x)+(velocityIn[up].y-velocityIn[down].y)+(velocityIn[front].z-velocityIn[back].z));',
'    velocityOut[i]=vec4<f32>(v,div); scalarOut[i]=vec4<f32>(scalarIn[i].xyz,0.0);',
'    chemistryOut[i]=chemistryIn[i]; return;',
'  }',
'  if(op==2u){',
'    let p=(scalarIn[left].w+scalarIn[right].w+scalarIn[down].w+scalarIn[up].w+scalarIn[back].w+scalarIn[front].w+velocityIn[i].w)/6.0;',
'    velocityOut[i]=velocityIn[i]; scalarOut[i]=vec4<f32>(scalarIn[i].xyz,p);',
'    chemistryOut[i]=chemistryIn[i]; return;',
'  }',
'  if(op==3u){',
'    let grad=0.5*vec3<f32>(scalarIn[right].w-scalarIn[left].w,scalarIn[up].w-scalarIn[down].w,scalarIn[front].w-scalarIn[back].w);',
'    velocityOut[i]=vec4<f32>(clamp(velocityIn[i].xyz-grad,vec3<f32>(-26.0),vec3<f32>(26.0)),velocityIn[i].w);',
'    scalarOut[i]=scalarIn[i];',
'    chemistryOut[i]=chemistryIn[i]; return;',
'  }',
'  if(op==4u){',
'    let centre=curlAt(ix,iy,iz);',
'    let grad=vec3<f32>(curlMagnitude(ix+1,iy,iz)-curlMagnitude(ix-1,iy,iz),curlMagnitude(ix,iy+1,iz)-curlMagnitude(ix,iy-1,iz),curlMagnitude(ix,iy,iz+1)-curlMagnitude(ix,iy,iz-1));',
'    let normal=grad/max(0.00001,length(grad)); let force=cross(normal,centre)*clamp(params.physical.x,0.0,2.0)*0.65;',
'    velocityOut[i]=vec4<f32>(clamp(velocityIn[i].xyz+force*params.step.x,vec3<f32>(-26.0),vec3<f32>(26.0)),velocityIn[i].w);',
'    scalarOut[i]=scalarIn[i];',
'    chemistryOut[i]=chemistryIn[i]; return;',
'  }',
'  velocityOut[i]=velocityIn[i]; scalarOut[i]=scalarIn[i]; chemistryOut[i]=chemistryIn[i];',
'}',
].join('\n');

export class WebGpuFluidComputeBackend {
  private constructor(
    private readonly device: GPUDeviceRuntime,
    private readonly pipeline: GPUComputePipelineRuntime,
    private readonly parameterBuffers: GPUBufferRuntime[],
    private readonly bindGroups: unknown[][],
    private readonly velocityBuffers: GPUBufferRuntime[],
    private readonly scalarBuffers: GPUBufferRuntime[],
    private readonly chemistryBuffers: GPUBufferRuntime[],
    private readonly readbackBuffer: GPUBufferRuntime,
    private readonly nx: number,
    private readonly ny: number,
    private readonly nz: number,
    private readonly cellCount: number,
    private readonly byteLength: number,
  ) {}
  private ready = true;
  private busy = false;
  private pendingDelta = 0;
  private elapsed = 0;
  private latestSettings: VolumeEmitterSettings | null = null;

  static async create(solver: StableFluidVolumeSimulation): Promise<WebGpuFluidComputeBackend | null> {
    if (typeof navigator === 'undefined') return null;
    const gpu = (navigator as unknown as { gpu?: GPUApiRuntime }).gpu;
    if (!gpu?.requestAdapter) return null;
    let device: GPUDeviceRuntime | null = null;
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) return null;
      device = await adapter.requestDevice();
      const nx=solver.nx, ny=solver.ny, nz=solver.nz;
      const cellCount=nx*ny*nz, byteLength=cellCount*16;
      const storageUsage=GPU_BUFFER_USAGE.STORAGE|GPU_BUFFER_USAGE.COPY_SRC|GPU_BUFFER_USAGE.COPY_DST;
      const velocityBuffers=[0,1].map(index=>device!.createBuffer({size:byteLength,usage:storageUsage,label:'Kinetix fluid velocity '+index}));
      const scalarBuffers=[0,1].map(index=>device!.createBuffer({size:byteLength,usage:storageUsage,label:'Kinetix fluid fields '+index}));
      const chemistryBuffers=[0,1].map(index=>device!.createBuffer({size:byteLength,usage:storageUsage,label:'Kinetix oxygen and soot '+index}));
      const parameterBuffers=Array.from({length:6},(_,index)=>device!.createBuffer({size:64,usage:GPU_BUFFER_USAGE.UNIFORM|GPU_BUFFER_USAGE.COPY_DST,label:'Kinetix fluid params '+index}));
      const readbackBuffer=device.createBuffer({size:byteLength*3,usage:GPU_BUFFER_USAGE.MAP_READ|GPU_BUFFER_USAGE.COPY_DST,label:'Kinetix fluid readback'});
      const module=device.createShaderModule({code:FLUID_WGSL,label:'Kinetix stable-fluid WGSL'});
      if(module.getCompilationInfo){
        const info=await module.getCompilationInfo();
        const errors=info.messages.filter(message=>message.type==='error');
        if(errors.length)throw new Error(errors.map(error=>error.message).join('\n'));
      }
      const pipeline=device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'main'},label:'Kinetix 3D Stable Fluid'});
      const bindGroups:unknown[][]=[];
      for(let op=0;op<6;op++){
        const groups:unknown[]=[];
        for(let orientation=0;orientation<2;orientation++){
          const input=orientation, output=1-orientation;
          groups.push(device.createBindGroup({
            layout:pipeline.getBindGroupLayout(0),
            entries:[
              {binding:0,resource:{buffer:parameterBuffers[op]}},
              {binding:1,resource:{buffer:velocityBuffers[input]}},
              {binding:2,resource:{buffer:scalarBuffers[input]}},
              {binding:3,resource:{buffer:velocityBuffers[output]}},
              {binding:4,resource:{buffer:scalarBuffers[output]}},
              {binding:5,resource:{buffer:chemistryBuffers[input]}},
              {binding:6,resource:{buffer:chemistryBuffers[output]}},
            ],
            label:'Kinetix fluid pass '+op+' orientation '+orientation,
          }));
        }
        bindGroups.push(groups);
      }
      const velocity=new Float32Array(cellCount*4), scalars=new Float32Array(cellCount*4), chemistry=new Float32Array(cellCount*4);
      for(let i=0;i<cellCount;i++){
        velocity[i*4]=solver.u[i]; velocity[i*4+1]=solver.v[i]; velocity[i*4+2]=solver.w[i];
        scalars[i*4]=solver.density[i]; scalars[i*4+1]=solver.temperature[i]; scalars[i*4+2]=solver.fuel[i];
        chemistry[i*4]=solver.oxygen[i]; chemistry[i*4+1]=solver.soot[i];
      }
      device.queue.writeBuffer(velocityBuffers[0],0,velocity);
      device.queue.writeBuffer(velocityBuffers[1],0,velocity);
      device.queue.writeBuffer(scalarBuffers[0],0,scalars);
      device.queue.writeBuffer(scalarBuffers[1],0,scalars);
      device.queue.writeBuffer(chemistryBuffers[0],0,chemistry);
      device.queue.writeBuffer(chemistryBuffers[1],0,chemistry);
      const backend=new WebGpuFluidComputeBackend(device,pipeline,parameterBuffers,bindGroups,velocityBuffers,scalarBuffers,chemistryBuffers,readbackBuffer,nx,ny,nz,cellCount,byteLength);
      void device.lost.then(()=>{backend.ready=false;});
      return backend;
    }catch{
      device?.destroy();
      return null;
    }
  }

  get isReady():boolean{return this.ready;}

  enqueue(deltaSeconds:number,settings:VolumeEmitterSettings,solver:StableFluidVolumeSimulation):void{
    if(!this.ready)return;
    const dt=Math.max(0,Math.min(0.06,Number.isFinite(deltaSeconds)?deltaSeconds:0));
    this.pendingDelta=Math.min(0.12,this.pendingDelta+dt);
    this.latestSettings={...settings};
    if(!this.busy&&this.pendingDelta>0)void this.flush(solver);
  }

  private writeParameters(dt:number,settings:VolumeEmitterSettings):void{
    const mode=settings.mode==='fire'?0:settings.mode==='smoke'?1:2;
    for(let op=0;op<6;op++){
      const buffer=new ArrayBuffer(64);
      const integers=new Uint32Array(buffer,0,4);
      integers[0]=this.nx;integers[1]=this.ny;integers[2]=this.nz;integers[3]=op;
      const floats=new Float32Array(buffer,16,12);
      floats[0]=dt;floats[1]=mode;floats[2]=settings.buoyancy;floats[3]=settings.dissipation;
      floats[4]=settings.spread;floats[5]=settings.turbulence;floats[6]=settings.rise;floats[7]=this.elapsed;
      floats[8]=settings.vorticity;floats[9]=settings.gravity;
      this.device.queue.writeBuffer(this.parameterBuffers[op],0,buffer);
    }
  }

  private async flush(solver:StableFluidVolumeSimulation):Promise<void>{
    if(this.busy||!this.ready)return;
    this.busy=true;
    try{
      while(this.pendingDelta>0.00001&&this.ready){
        const settings=this.latestSettings;if(!settings)break;
        const dt=Math.min(0.025,this.pendingDelta);this.pendingDelta-=dt;
        await this.dispatch(dt,settings,solver);this.elapsed+=dt;
      }
    }catch{
      this.ready=false;
    }finally{
      this.busy=false;
    }
  }

  private async dispatch(dt:number,settings:VolumeEmitterSettings,solver:StableFluidVolumeSimulation):Promise<void>{
    this.writeParameters(dt,settings);
    const encoder=this.device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    let orientation=0;
    const run=(operation:number)=>{
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0,this.bindGroups[operation][orientation]);
      pass.dispatchWorkgroups(Math.ceil(this.cellCount/64));
      orientation=1-orientation;
    };
    run(0); // semi-Lagrangian transport, combustion and buoyancy
    run(5); // viscosity and thermal diffusion
    run(1); // divergence
    for(let iteration=0;iteration<20;iteration++)run(2); // pressure Jacobi iterations
    run(3); // pressure projection
    run(4); // vorticity confinement
    pass.end();
    encoder.copyBufferToBuffer(this.velocityBuffers[orientation],0,this.readbackBuffer,0,this.byteLength);
    encoder.copyBufferToBuffer(this.scalarBuffers[orientation],0,this.readbackBuffer,this.byteLength,this.byteLength);
    encoder.copyBufferToBuffer(this.chemistryBuffers[orientation],0,this.readbackBuffer,this.byteLength*2,this.byteLength);
    this.device.queue.submit([encoder.finish()]);
    await this.readbackBuffer.mapAsync(GPU_MAP_READ);
    try{
      const output=new Float32Array(this.readbackBuffer.getMappedRange().slice(0));
      for(let i=0;i<this.cellCount;i++){
        const offset=i*4, scalarOffset=this.cellCount*4+offset;
        solver.u[i]=output[offset];solver.v[i]=output[offset+1];solver.w[i]=output[offset+2];
        solver.density[i]=output[scalarOffset];solver.temperature[i]=output[scalarOffset+1];solver.fuel[i]=output[scalarOffset+2];
        const chemistryOffset=this.cellCount*8+offset;
        solver.oxygen[i]=output[chemistryOffset];solver.soot[i]=output[chemistryOffset+1];
      }
    }finally{
      this.readbackBuffer.unmap();
    }
  }

  dispose():void{
    this.ready=false;
    for(const buffer of [...this.velocityBuffers,...this.scalarBuffers,...this.chemistryBuffers,...this.parameterBuffers,this.readbackBuffer])buffer.destroy();
    this.device.destroy();
  }
}
