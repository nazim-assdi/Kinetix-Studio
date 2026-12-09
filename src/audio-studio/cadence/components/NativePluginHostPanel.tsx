import {useMemo,useRef,useState} from 'react';
import {AudioWaveform,CheckCircle2,Cpu,RefreshCw,SlidersHorizontal,Upload,PlugZap,Unplug} from 'lucide-react';

type PluginFormat='VST3'|'AU';
type NativePlugin = {
 format:PluginFormat;name:string;vendor?:string;version?:string;path?:string;classId?:string;
 type?:number;subtype?:number;manufacturer?:number;
};
interface Props {onProcessAudioFile:(file:File,format:PluginFormat)=>Promise<void>;}
type Parameter = {id:number;title:string;unit?:string;value:number;minimum?:number;maximum?:number;stepCount?:number;automatable?:boolean;flags?:number;};

export function NativePluginHostPanel({onProcessAudioFile}:Props){
 const bridge=window.cadenceDesktop;
 const [format,setFormat]=useState<PluginFormat>('VST3');
 const [plugins,setPlugins]=useState<NativePlugin[]>([]);
 const [active,setActive]=useState<NativePlugin|null>(null);
 const [parameters,setParameters]=useState<Parameter[]>([]);
 const [status,setStatus]=useState('Scan installed native plug-ins to begin.');
 const [busy,setBusy]=useState(false);
 const [renderBusy,setRenderBusy]=useState(false);
 const fileInput=useRef<HTMLInputElement|null>(null);
 const supported=Boolean(bridge?.nativePluginRequest);
 const isMac=bridge?.platform==='darwin';

 const scan=async()=>{
  if(!bridge?.nativePluginRequest){setStatus('Native hosting is available only in a desktop build with the native helper installed.');return;}
  setBusy(true);setStatus('Scanning installed '+format+' plug-ins…');
  try{
   const result=await bridge.nativePluginRequest({command:format==='VST3'?'scan-vst3':'scan-au'});
   const found=(result?.plugins||[]).map((item:any)=>({...item,format}));
   setPlugins(found);setActive(null);setParameters([]);
   setStatus('Found '+found.length+' '+format+' plug-in(s).');
  }catch(error){setStatus(error instanceof Error?error.message:'Could not scan native plug-ins.');}
  finally{setBusy(false);}
 };
 const open=async(plugin:NativePlugin)=>{
  if(!bridge?.nativePluginRequest)return;
  setBusy(true);setStatus('Loading '+plugin.name+' in the isolated native helper…');
  try{
   const command=plugin.format==='VST3'?'open-vst3':'open-au';
   const args=plugin.format==='VST3'
    ?{path:plugin.path,classId:plugin.classId}
    :{type:plugin.type,subtype:plugin.subtype,manufacturer:plugin.manufacturer};
   const result=await bridge.nativePluginRequest({command,...args});
   setActive(plugin);setParameters(result?.parameters||[]);
   setStatus(plugin.name+' loaded. Offline block processing is available.');
  }catch(error){setStatus(error instanceof Error?error.message:'Could not load this plug-in.');}
  finally{setBusy(false);}
 };
 const close=async()=>{
  if(!bridge?.nativePluginRequest)return;
  try{await bridge.nativePluginRequest({command:active?.format==='AU'?'close-au':'close-vst3'});}
  catch(error){setStatus(error instanceof Error?error.message:'Could not close plug-in.');}
  setActive(null);setParameters([]);setStatus('Plug-in unloaded.');
 };
 const setParameter=async(parameter:Parameter,next:number)=>{
  if(!active||!bridge?.nativePluginRequest)return;
  const command=active.format==='AU'?'set-au-parameter':'set-vst3-parameter';
  try{
   const result=await bridge.nativePluginRequest({command,id:parameter.id,value:next});
   setParameters(current=>current.map(item=>item.id===parameter.id?{...item,value:result.value}:item));
  }catch(error){setStatus(error instanceof Error?error.message:'Plug-in parameter update failed.');}
 };
 const processFile=async(file:File)=>{
  if(!active)return;
  setRenderBusy(true);setStatus('Rendering '+file.name+' through '+active.name+'…');
  try{await onProcessAudioFile(file,active.format);setStatus('Offline render completed and added to the timeline.');}
  catch(error){setStatus(error instanceof Error?error.message:'Native plug-in render failed.');}
  finally{setRenderBusy(false);}
 };
 const subtitle=useMemo(()=>active
  ?active.format==='VST3'?'Steinberg VST 3 · native process':'Apple Audio Unit · native process'
  :'Plug-in instances run in a separate native helper process.',[active]);

 return <section className="flex-1 min-h-0 overflow-auto bg-[#282C25] p-5 text-[#E8E5D9]">
  <div className="mx-auto max-w-6xl space-y-4">
   <header className="flex flex-wrap items-start justify-between gap-3">
    <div><span className="studio-eyebrow">NATIVE EXTENSIONS</span><h1 className="mt-1 text-lg font-semibold">Native Plugin Host</h1>
     <p className="mt-1 text-xs text-[#A9AA9D]">Discover, load and render audio through native effect plug-ins</p></div>
    <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#30342D] p-1">
     <button type="button" onClick={()=>{setFormat('VST3');setPlugins([]);setActive(null);setParameters([]);}} className={'rounded-md px-3 py-2 text-xs '+(format==='VST3'?'bg-[#B8794B] text-[#201A14]':'text-[#C8C8BC]')}>VST3</button>
     <button type="button" disabled={!isMac} onClick={()=>{setFormat('AU');setPlugins([]);setActive(null);setParameters([]);}} className={'rounded-md px-3 py-2 text-xs '+(format==='AU'?'bg-[#B8794B] text-[#201A14]':'text-[#C8C8BC] disabled:opacity-30')}>Audio Unit</button>
    </div>
   </header>
   {!supported&&<div className="rounded-xl border border-amber-400/25 bg-amber-400/[0.06] p-3 text-xs text-amber-100">Native helper executable not detected. Build the desktop app with the native/plugin-host CMake target. Web preview cannot load native plug-in binaries.</div>}
   {format==='AU'&&!isMac&&<div className="rounded-xl border border-white/10 bg-[#30342D] p-3 text-xs text-[#B8B7AA]">Audio Units are available on macOS only.</div>}
   <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.05fr_1fr]">
    <section className="studio-panel min-h-72 p-4">
     <div className="mb-3 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2"><PlugZap className="h-4 w-4 text-[#D09A64]"/><div><p className="studio-eyebrow">PLUGIN BROWSER</p><h2 className="mt-1 text-sm font-semibold">Installed {format} effects</h2></div></div>
      <button type="button" onClick={()=>void scan()} disabled={!supported||busy||(format==='AU'&&!isMac)} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs text-[#E8E5D9] disabled:opacity-40"><RefreshCw className={'mr-1 inline h-3.5 w-3.5 '+(busy?'animate-spin':'')}/>Scan</button>
     </div>
     {plugins.length===0?<div className="flex min-h-48 flex-col items-center justify-center text-center text-[#93978A]"><Cpu className="h-7 w-7 opacity-60"/><p className="mt-2 text-xs">No scan results yet</p><p className="mt-1 max-w-xs text-[10px]">Scan the platform's standard plug-in locations. Plug-ins installed in custom folders may need a manual scan path later.</p></div>
      :<div className="max-h-[420px] space-y-1 overflow-auto">{plugins.map((plugin,index)=><div key={plugin.format==='VST3'?plugin.path+'-'+plugin.classId:index} className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#2B3028] p-2.5">
        <div className="min-w-0"><p className="truncate text-xs font-semibold">{plugin.name}</p><p className="truncate text-[10px] text-[#92968A]">{plugin.vendor||plugin.path||'Native plug-in'} {plugin.version?'· '+plugin.version:''}</p></div>
        <button type="button" disabled={busy} onClick={()=>void open(plugin)} className="shrink-0 rounded-md bg-[#B8794B] px-3 py-1.5 text-[10px] font-semibold text-[#201A14] disabled:opacity-40">Load</button>
       </div>)}</div>}
    </section>
    <section className="studio-panel min-h-72 p-4">
     <div className="mb-3 flex items-center justify-between gap-2"><div className="flex items-center gap-2"><SlidersHorizontal className="h-4 w-4 text-[#D09A64]"/><div><p className="studio-eyebrow">PLUGIN INSTANCE</p><h2 className="mt-1 text-sm font-semibold">{active?.name||'No plug-in loaded'}</h2></div></div>
      {active&&<button type="button" onClick={()=>void close()} className="rounded-lg border border-white/10 p-2 text-[#B8B7AA]" title="Unload plug-in"><Unplug className="h-4 w-4"/></button>}
     </div>
     <p className="mb-3 text-[10px] text-[#96988C]">{subtitle}</p>
     {!active?<div className="flex min-h-36 items-center justify-center text-center text-[11px] text-[#858A7D]">Choose a plug-in from the browser to inspect its parameters</div>
      :parameters.length===0?<p className="text-xs text-[#A5A79B]">This plug-in did not expose host parameters.</p>
      :<div className="max-h-[340px] space-y-3 overflow-auto pr-1">{parameters.map(param=>{
       const min=active.format==='AU'?(param.minimum??0):0;
       const max=active.format==='AU'?(param.maximum??1):1;
       return <label key={param.id} className="block"><span className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[#C9C9BE]"><span className="truncate">{param.title||'Parameter '+param.id}</span><span className="shrink-0 font-mono text-[#D9B28E]">{Number(param.value).toFixed(3)} {param.unit||''}</span></span><input type="range" min={min} max={max} step={active.format==='VST3'?1/1000:Math.max((max-min)/1000,.000001)} value={Math.min(max,Math.max(min,param.value))} onChange={event=>void setParameter(param,Number(event.target.value))} className="studio-slider w-full"/></label>;
      })}</div>}
     {active&&<div className="mt-4 border-t border-white/[0.08] pt-3">
      <input ref={fileInput} type="file" accept="audio/*,.wav,.mp3,.flac,.ogg,.aif,.aiff" className="hidden" onChange={event=>{const file=event.target.files?.[0];if(file)void processFile(file);event.target.value='';}}/>
      <button type="button" onClick={()=>fileInput.current?.click()} disabled={renderBusy} className="rounded-lg bg-[#B8794B] px-3 py-2 text-xs font-semibold text-[#201A14] disabled:opacity-40"><AudioWaveform className="mr-1 inline h-3.5 w-3.5"/>Render audio through plug-in</button>
      <p className="mt-2 text-[10px] leading-relaxed text-[#94988B]">Processes 512-frame blocks in the native helper and returns a new rendered timeline clip. This is offline insert processing, not yet a live low-latency track insert. MIDI input and native editor windows are not included in this first host bridge.</p>
     </div>}
    </section>
   </div>
   <div className="flex items-start gap-2 rounded-lg border border-white/[0.07] bg-[#30342D]/70 p-3 text-[10px] text-[#A6A89D]"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#87B79A]"/><span>{status}</span></div>
  </div>
 </section>;
}
