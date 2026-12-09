export interface LoudnessReadout { momentary:number; shortTerm:number; integrated:number; }
interface Coeff { b0:number;b1:number;b2:number;a1:number;a2:number; }
interface State { z1:number;z2:number; }
function shelf(sr:number):Coeff {
 const f=1681.974450955533,g=3.999843853973347,S=1,A=Math.pow(10,g/40),w=2*Math.PI*f/sr,c=Math.cos(w),s=Math.sin(w);
 const alpha=s/2*Math.sqrt((A+1/A)*(1/S-1)+2),beta=2*Math.sqrt(A)*alpha,a0=A+1-(A-1)*c+beta;
 return {b0:A*(A+1+(A-1)*c+beta)/a0,b1:-2*A*((A-1)+(A+1)*c)/a0,b2:A*(A+1+(A-1)*c-beta)/a0,a1:2*((A-1)-(A+1)*c)/a0,a2:(A+1-(A-1)*c-beta)/a0};
}
function highpass(sr:number):Coeff {
 const w=2*Math.PI*38.13547087602444/sr,c=Math.cos(w),a=Math.sin(w)/(2*0.5003270373238773),a0=1+a;
 return {b0:(1+c)/2/a0,b1:-(1+c)/a0,b2:(1+c)/2/a0,a1:-2*c/a0,a2:(1-a)/a0};
}
function biquad(x:number,c:Coeff,s:State):number {
 const y=c.b0*x+s.z1;s.z1=c.b1*x-c.a1*y+s.z2;s.z2=c.b2*x-c.a2*y;return Number.isFinite(y)?y:0;
}
function toLufs(e:number):number{return !Number.isFinite(e)||e<=1e-12?-70:Math.max(-70,Math.min(6,-0.691+10*Math.log10(e)));}

/** K-weighted BS.1770-style stereo meter. Uses 400 ms windows, 100 ms integrated overlap and absolute/relative gating. Not independently certified. */
export class BS1770LoudnessMeter {
 private readonly sc:Coeff;private readonly hc:Coeff;
 private readonly ls:State={z1:0,z2:0};private readonly lh:State={z1:0,z2:0};private readonly rs:State={z1:0,z2:0};private readonly rh:State={z1:0,z2:0};
 private readonly mFrames:number;private readonly sFrames:number;private readonly step:number;
 private readonly mRing:Float64Array;private readonly sRing:Float64Array;
 private mi=0;
 private mc=0;
 private si=0;
 private scount=0;
 private total=0;
 private me=0;
 private se=0;
 private readonly blocks:number[]=[];
 constructor(private readonly sampleRate:number){
  if(!Number.isFinite(sampleRate)||sampleRate<8000)throw new RangeError("Meter sample rate must be at least 8 kHz.");
  this.sc=shelf(sampleRate);this.hc=highpass(sampleRate);this.mFrames=Math.round(sampleRate*.4);this.sFrames=Math.round(sampleRate*3);this.step=Math.round(sampleRate*.1);
  this.mRing=new Float64Array(this.mFrames);this.sRing=new Float64Array(this.sFrames);
 }
 push(left:Float32Array,right?:Float32Array):void{
  const n=right?Math.min(left.length,right.length):left.length;
  for(let i=0;i<n;i++){
   const l=biquad(biquad(left[i],this.sc,this.ls),this.hc,this.lh);
   const r=right?biquad(biquad(right[i],this.sc,this.rs),this.hc,this.rh):0,e=l*l+r*r;
   if(this.mc===this.mFrames)this.me-=this.mRing[this.mi];else this.mc++;
   this.mRing[this.mi]=e;this.me+=e;this.mi=(this.mi+1)%this.mFrames;
   if(this.scount===this.sFrames)this.se-=this.sRing[this.si];else this.scount++;
   this.sRing[this.si]=e;this.se+=e;this.si=(this.si+1)%this.sFrames;
   this.total++;if(this.mc===this.mFrames&&this.total%this.step===0)this.blocks.push(this.me/this.mFrames);
  }
 }
 getMetrics():LoudnessReadout{
  const momentary=this.mc===this.mFrames?toLufs(this.me/this.mFrames):-70;
  const shortTerm=this.scount===this.sFrames?toLufs(this.se/this.sFrames):-70;
  const absolute=this.blocks.filter(e=>e>=Math.pow(10,(-70+.691)/10));
  if(!absolute.length)return {momentary,shortTerm,integrated:-70};
  const mean=absolute.reduce((a,b)=>a+b,0)/absolute.length,gate=mean*.1,final=absolute.filter(e=>e>=gate);
  return {momentary,shortTerm,integrated:toLufs(final.length?final.reduce((a,b)=>a+b,0)/final.length:mean)};
 }
}
export function calculateIntegratedLufs(left:Float32Array,right:Float32Array,sampleRate=48000):number{
 const meter=new BS1770LoudnessMeter(sampleRate);meter.push(left,right);return meter.getMetrics().integrated;
}
const TAPS=12,FIRST=-5,PHASES=[.25,.5,.75] as const;
function sinc(v:number):number{if(Math.abs(v)<1e-9)return 1;const x=Math.PI*v;return Math.sin(x)/x;}
function kernel(phase:number):Float64Array{
 const out=new Float64Array(TAPS);let sum=0;
 for(let i=0;i<TAPS;i++){const d=phase-(FIRST+i),n=d/6,w=Math.abs(n)>=1?0:.42+.5*Math.cos(Math.PI*n)+.08*Math.cos(2*Math.PI*n);out[i]=sinc(d)*w;sum+=out[i];}
 if(Math.abs(sum)>1e-12)for(let i=0;i<TAPS;i++)out[i]/=sum;return out;
}
/** Four-times windowed-sinc inter-sample peak estimate. */
export function measureTruePeakDb(left:Float32Array,right?:Float32Array):number{
 let max=0;const kernels=PHASES.map(kernel);
 const inspect=(ch:Float32Array)=>{for(let i=0;i<ch.length;i++){max=Math.max(max,Math.abs(ch[i]));for(const k of kernels){let y=0;for(let j=0;j<TAPS;j++){const ix=i+FIRST+j;if(ix>=0&&ix<ch.length)y+=ch[ix]*k[j];}max=Math.max(max,Math.abs(y));}}};
 inspect(left);if(right)inspect(right);return max<=1e-7?-100:20*Math.log10(max);
}
