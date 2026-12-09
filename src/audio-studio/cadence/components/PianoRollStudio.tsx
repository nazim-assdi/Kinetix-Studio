import {useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {AudioLines,Copy,Plus,Trash2,Volume2,Download,Upload,Keyboard,Radio} from 'lucide-react';
import type {MidiClip,MidiInstrumentState,MidiNote,Track} from '../types/daw';
import {createStarterMidiClip,DEFAULT_MIDI_INSTRUMENT,quantizeMidiBeat,inferMidiRootNoteFromFilename} from '../dsp/midiEngine';
import {createStandardMidiFile,parseStandardMidiFile} from '../dsp/midiFile';

interface MidiMessageLike {data:ArrayLike<number>;timeStamp:number;}
interface MidiInputLike {id:string;name?:string;onmidimessage:((event:MidiMessageLike)=>void)|null;}
interface MidiAccessLike {inputs:{values():IterableIterator<MidiInputLike>};onstatechange:(()=>void)|null;}
interface MidiCaptureState {trackId:string;clipId:string;startedAtMs:number;startPlayheadSec:number;held:Map<string,Array<{pitch:number;startBeat:number;velocity:number}>>;}
interface Props {
 bpm:number;
 tracks:Track[];
 selectedTrackId:string;
 playheadSec:number;
 onSelectTrack:(id:string)=>void;
 onAddMidiTrack:()=>void;
 onUpdateMidiClips:(id:string,clips:MidiClip[])=>void;
 onUpdateInstrument:(id:string,instrument:MidiInstrumentState)=>void;
 onPreviewNote:(id:string,pitch:number)=>void;
 onImportSample:(id:string,file:File,rootNote:number,lowVelocity:number,highVelocity:number,roundRobinGroup?:string,roundRobinOrder?:number)=>Promise<void>;
}
const LOW=36,HIGH=83,ROW=18,KEYS=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const WAVES:MidiInstrumentState['waveform'][]=['sine','triangle','sawtooth','square'];
const noteName=(pitch:number)=>KEYS[pitch%12]+(Math.floor(pitch/12)-1);
const clampPitch=(n:number)=>Math.max(LOW,Math.min(HIGH,n));
export function PianoRollStudio({bpm,tracks,selectedTrackId,playheadSec,onSelectTrack,onAddMidiTrack,onUpdateMidiClips,onUpdateInstrument,onPreviewNote,onImportSample}:Props){
 const midiTracks=useMemo(()=>tracks.filter(t=>Boolean(t.instrument||t.midiClips?.length)),[tracks]);
 const track=midiTracks.find(t=>t.id===selectedTrackId)||midiTracks[0]||null;
 const clips=track?.midiClips||[];
 const [clipId,setClipId]=useState(''),[noteId,setNoteId]=useState<string|null>(null),[draft,setDraft]=useState<MidiNote[]>([]);
 const [midiAccess,setMidiAccess]=useState<MidiAccessLike|null>(null);
 const [sampleRootNote,setSampleRootNote]=useState(60),[sampleVelocityLow,setSampleVelocityLow]=useState(1),[sampleVelocityHigh,setSampleVelocityHigh]=useState(127),[roundRobinGroup,setRoundRobinGroup]=useState(''),[roundRobinOrder,setRoundRobinOrder]=useState(1);
 const [midiStatus,setMidiStatus]=useState('MIDI input not connected');
 const [midiRecording,setMidiRecording]=useState(false);
 const [midiNotice,setMidiNotice]=useState<string|null>(null);
 const midiCapture=useRef<MidiCaptureState|null>(null);
 const clipsRef=useRef(clips);
 const updateClipsRef=useRef(onUpdateMidiClips);
 clipsRef.current=clips;updateClipsRef.current=onUpdateMidiClips;
 const midiFileInput=useRef<HTMLInputElement|null>(null);
 const sampleFileInput=useRef<HTMLInputElement|null>(null);
 const grid=useRef<HTMLDivElement|null>(null);
 const drag=useRef<{pointerId:number;id:string;mode:'move'|'resize';x:number;y:number;start:number;duration:number;pitch:number;notes:MidiNote[]}|null>(null);
 const draftRef=useRef<MidiNote[]>([]);
 const clip=clips.find(c=>c.id===clipId)||clips[0]||null;
 const instrument=track?.instrument||DEFAULT_MIDI_INSTRUMENT;
 useEffect(()=>{if(!clips.some(c=>c.id===clipId)){setClipId(clips[0]?.id||'');setNoteId(null);}},[track?.id,clips,clipId]);
 useEffect(()=>{const next=clip?.notes||[];setDraft(next);draftRef.current=next;setNoteId(old=>next.some(n=>n.id===old)?old:null);},[clip?.id,clip?.notes]);
 const updateNotes=(next:MidiNote[])=>{if(!track||!clip)return;draftRef.current=next;setDraft(next);onUpdateMidiClips(track.id,clips.map(c=>c.id===clip.id?{...c,notes:next}:c));};
 const addClip=()=>{if(!track)return;const start=clips.reduce((m,c)=>Math.max(m,c.startBeat+c.lengthBeats),0);const next=createStarterMidiClip('midi-'+Date.now(),start);onUpdateMidiClips(track.id,[...clips,next]);setClipId(next.id);};
 const addNote=(e:ReactPointerEvent<HTMLDivElement>)=>{
  if(!track||!clip||!grid.current)return;const r=grid.current.getBoundingClientRect();
  const beat=quantizeMidiBeat((e.clientX-r.left)/r.width*clip.lengthBeats,.25);
  const pitch=clampPitch(HIGH-Math.floor((e.clientY-r.top)/ROW));
  const item:MidiNote={id:'note-'+Date.now()+'-'+draft.length,pitch,startBeat:Math.min(clip.lengthBeats-.25,beat),durationBeats:1,velocity:.76};
  updateNotes([...draft,item]);setNoteId(item.id);
 };
 const pointerDown=(e:ReactPointerEvent<HTMLDivElement>)=>{
  if(!clip)return;const target=e.target as HTMLElement;const el=target.closest<HTMLElement>('[data-midi-note]');
  if(!el){addNote(e);return;}const id=el.dataset.noteId,item=draft.find(n=>n.id===id);if(!item||!grid.current)return;
  e.preventDefault();e.stopPropagation();grid.current.setPointerCapture(e.pointerId);
  drag.current={pointerId:e.pointerId,id:item.id,mode:target.closest('[data-resize]')?'resize':'move',x:e.clientX,y:e.clientY,start:item.startBeat,duration:item.durationBeats,pitch:item.pitch,notes:[...draft]};
  setNoteId(item.id);
 };
 const pointerMove=(e:ReactPointerEvent<HTMLDivElement>)=>{
  const d=drag.current;if(!d||d.pointerId!==e.pointerId||!clip||!grid.current)return;
  const r=grid.current.getBoundingClientRect(),delta=Math.round(((e.clientX-d.x)/r.width*clip.lengthBeats)/.25)*.25,pitchDelta=-Math.round((e.clientY-d.y)/ROW);
  const next=d.notes.map(n=>n.id!==d.id?n:d.mode==='resize'
   ?{...n,durationBeats:Math.max(.25,Math.min(clip.lengthBeats-d.start,quantizeMidiBeat(d.duration+delta,.25)))}
   :{...n,startBeat:Math.max(0,Math.min(clip.lengthBeats-n.durationBeats,quantizeMidiBeat(d.start+delta,.25))),pitch:clampPitch(d.pitch+pitchDelta)});
  draftRef.current=next;setDraft(next);
 };
 const pointerUp=(e:ReactPointerEvent<HTMLDivElement>)=>{const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;drag.current=null;updateNotes(draftRef.current);};
 const selected=draft.find(n=>n.id===noteId)||null;
 const instrumentPatch=(patch:Partial<MidiInstrumentState>)=>{if(track)onUpdateInstrument(track.id,{...instrument,...patch});};
 const patchSampleZone=(zoneId:string,patch:Partial<NonNullable<MidiInstrumentState['sampleZones']>[number]>)=>{
  if(!instrument.sampleZones)return;
  instrumentPatch({sampleZones:instrument.sampleZones.map(zone=>zone.id===zoneId?{...zone,...patch}:zone)});
 };

 const connectMidi=async()=>{
  const api=(navigator as Navigator&{requestMIDIAccess?:()=>Promise<MidiAccessLike>}).requestMIDIAccess;
  if(!api){setMidiStatus('Web MIDI is not available in this Electron runtime.');return;}
  try{const access=await api.call(navigator);setMidiAccess(access);setMidiStatus('MIDI device access granted');}
  catch(error){setMidiStatus(error instanceof Error?error.message:'MIDI permission was denied.');}
 };
 const toggleMidiRecording=()=>{
  if(!track||!clip){setMidiNotice('Select a MIDI track and clip before recording.');return;}
  if(midiRecording){
   const capture=midiCapture.current;
   if(capture){
    const current=clipsRef.current.find(c=>c.id===capture.clipId);
    if(current){
     const nowBeat=(capture.startPlayheadSec+Math.max(0,performance.now()-capture.startedAtMs)/1000)*bpm/60-current.startBeat;
     const pending:MidiNote[]=[];
     for(const queue of capture.held.values())for(const held of queue)pending.push({
      id:'midi-live-'+Date.now()+'-'+held.pitch,pitch:held.pitch,startBeat:held.startBeat,
      durationBeats:Math.max(.0625,quantizeMidiBeat(nowBeat,.0625)-held.startBeat),velocity:held.velocity
     });
     if(pending.length)updateClipsRef.current(capture.trackId,clipsRef.current.map(c=>c.id===capture.clipId?{...c,notes:[...c.notes,...pending]}:c));
    }
   }
   midiCapture.current=null;setMidiRecording(false);setMidiNotice('MIDI recording stopped.');return;
  }
  midiCapture.current={trackId:track.id,clipId:clip.id,startedAtMs:performance.now(),startPlayheadSec:playheadSec,held:new Map()};
  setMidiRecording(true);setMidiNotice('Recording MIDI input. Play notes on your connected keyboard.');
 };
 useEffect(()=>{
  if(!midiAccess)return;
  const attach=()=>{
   const available=Array.from(midiAccess.inputs.values());
   setMidiStatus(available.length?available.map(p=>p.name||p.id).join(', '):'No MIDI input device detected');
   for(const input of available)input.onmidimessage=(event)=>{
    const capture=midiCapture.current;if(!capture)return;
    const data=event.data;if(data.length<2)return;
    const status=Number(data[0]),command=status&0xf0,channel=status&0x0f;
    const pitch=Math.max(0,Math.min(127,Number(data[1])));
    const velocity=data.length>2?Math.max(0,Math.min(127,Number(data[2]))):0;
    const timestamp=Number.isFinite(event.timeStamp)?event.timeStamp:performance.now();
    const relativeBeat=Math.max(0,(capture.startPlayheadSec+Math.max(0,timestamp-capture.startedAtMs)/1000)*bpm/60-
      (clipsRef.current.find(c=>c.id===capture.clipId)?.startBeat??0));
    const key=input.id+':'+channel+':'+pitch;
    if(command===0x90&&velocity>0){
     const queue=capture.held.get(key)||[];
     queue.push({pitch,startBeat:quantizeMidiBeat(relativeBeat,.0625),velocity:velocity/127});
     capture.held.set(key,queue);
    }else if(command===0x80||(command===0x90&&velocity===0)){
     const queue=capture.held.get(key);if(!queue?.length)return;
     const held=queue.pop()!;
     const note:MidiNote={id:'midi-live-'+Date.now()+'-'+pitch,pitch,startBeat:held.startBeat,
      durationBeats:Math.max(.0625,quantizeMidiBeat(relativeBeat,.0625)-held.startBeat),velocity:held.velocity};
     updateClipsRef.current(capture.trackId,clipsRef.current.map(c=>c.id===capture.clipId?{...c,notes:[...c.notes,note]}:c));
     if(queue.length===0)capture.held.delete(key);
    }
   };
  };
  attach();midiAccess.onstatechange=attach;
  return()=>{for(const input of Array.from(midiAccess.inputs.values()))input.onmidimessage=null;midiAccess.onstatechange=null;};
 },[midiAccess,bpm]);
 const importMidiFile=async(file:File)=>{
  if(!track){setMidiNotice('Create or select a MIDI instrument track first.');return;}
  try{
   const parsed=parseStandardMidiFile(await file.arrayBuffer());
   const start=clipsRef.current.reduce((max,c)=>Math.max(max,c.startBeat+c.lengthBeats),0);
   const stamp=Date.now();
   const added=parsed.clips.map((incoming,index)=>({...incoming,id:'midi-imported-'+stamp+'-'+index,startBeat:start,
    notes:incoming.notes.map((note,n)=>({...note,id:'midi-imported-'+stamp+'-'+index+'-'+n}))}));
   onUpdateMidiClips(track.id,[...clipsRef.current,...added]);setClipId(added[0]?.id??'');
   setMidiNotice('Imported '+added.length+' MIDI clip(s)'+(parsed.tempoBpm?' · file tempo '+parsed.tempoBpm.toFixed(1)+' BPM':'')+'.');
  }catch(error){setMidiNotice(error instanceof Error?error.message:'Could not import this MIDI file.');}
 };
 const exportMidiFile=()=>{
  if(!clip)return;
  const data=createStandardMidiFile(clip,bpm,track?.name||clip.name);
  const midiBuffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) as ArrayBuffer;
  const blob=new Blob([midiBuffer],{type:'audio/midi'});
  const url=URL.createObjectURL(blob),anchor=document.createElement('a');
  anchor.href=url;anchor.download=(clip.name||'Cadence-MIDI').replace(/[^a-z0-9-_]+/gi,'_')+'.mid';
  document.body.appendChild(anchor);anchor.click();anchor.remove();window.setTimeout(()=>URL.revokeObjectURL(url),15000);
  setMidiNotice('Exported '+clip.name+' as a Standard MIDI File.');
 };
 const loadSamples=async(files:File[])=>{
  if(!track||!files.length)return;
  try{
   for(let index=0;index<files.length;index++){
    const file=files[index],root=inferMidiRootNoteFromFilename(file.name,sampleRootNote);
    await onImportSample(track.id,file,root,sampleVelocityLow/127,sampleVelocityHigh/127,
      roundRobinGroup.trim()||undefined,roundRobinOrder+index);
   }
   setMidiNotice('Imported '+files.length+' sample(s) into the multisample bank. Filename note labels set key roots; unmatched names used root '+sampleRootNote+'.');
  }catch(error){setMidiNotice(error instanceof Error?error.message:'Could not load the selected sample bank.');}
 };

 const playhead=((playheadSec*bpm/60-(clip?.startBeat||0))/(clip?.lengthBeats||16))*100;
 return <section className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#282C25]">
  <div className="studio-modulebar shrink-0"><div className="min-w-0"><span className="studio-eyebrow">COMPOSITION · MIDI</span><h1 className="mt-1 font-display text-sm font-semibold text-[#E8E5D9]">Piano Roll & Instrument</h1><p className="mt-1 text-[11px] text-[#B8B7AA]">Native MIDI note events are saved with the project and played through the track FX chain</p></div>
   <div className="flex flex-wrap items-center gap-2"><select aria-label="MIDI track" value={track?.id||''} onChange={e=>onSelectTrack(e.target.value)} className="max-w-52 rounded-lg border border-white/10 bg-[#2D312A] px-3 py-2 text-xs text-[#E8E5D9]">{midiTracks.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select>
    <button type="button" onClick={onAddMidiTrack} className="rounded-lg border border-[#D09A64]/35 bg-[#D09A64]/10 px-3 py-2 text-xs font-semibold text-[#E7BD91]"><Plus className="mr-1 inline h-3.5 w-3.5"/>Add MIDI Track</button>
    <button type="button" disabled={!track} onClick={addClip} className="rounded-lg bg-[#B8794B] px-3 py-2 text-xs font-semibold text-[#201A14] disabled:opacity-40"><Plus className="mr-1 inline h-3.5 w-3.5"/>New 4-Bar Clip</button>
    <button type="button" onClick={connectMidi} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs text-[#E8E5D9]"><Keyboard className="mr-1 inline h-3.5 w-3.5"/>Connect MIDI</button>
    <button type="button" disabled={!midiAccess||!track||!clip} onClick={toggleMidiRecording} className={'rounded-lg border px-3 py-2 text-xs font-semibold '+(midiRecording?'border-rose-400/40 bg-rose-400/15 text-rose-200':'border-[#D09A64]/30 bg-[#D09A64]/10 text-[#E7BD91]')}><Radio className="mr-1 inline h-3.5 w-3.5"/>{midiRecording?'Stop MIDI REC':'Record MIDI'}</button>
    <button type="button" disabled={!track} onClick={()=>midiFileInput.current?.click()} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs text-[#E8E5D9]"><Upload className="mr-1 inline h-3.5 w-3.5"/>Import .mid</button>
    <button type="button" disabled={!clip} onClick={exportMidiFile} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs text-[#E8E5D9]"><Download className="mr-1 inline h-3.5 w-3.5"/>Export .mid</button>
    <button type="button" disabled={!track} onClick={()=>sampleFileInput.current?.click()} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs text-[#E8E5D9]"><Upload className="mr-1 inline h-3.5 w-3.5"/>Load Sample Bank</button>
    <input ref={midiFileInput} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" className="hidden" onChange={event=>{const file=event.target.files?.[0];if(file)void importMidiFile(file);event.target.value='';}}/>
    <input ref={sampleFileInput} type="file" accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.ogg" multiple className="hidden" onChange={event=>{const selected=Array.from(event.target.files??[]);if(selected.length)void loadSamples(selected);event.target.value='';}}/>
   </div>
   <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] px-4 py-2 text-[10px] text-[#96988C]"><span>{midiStatus}</span>{midiNotice&&<span className="text-[#D7B18D]">· {midiNotice}</span>}</div>
  </div>
  {!track?<div className="flex flex-1 items-center justify-center p-8"><div className="studio-panel max-w-md p-8 text-center"><AudioLines className="mx-auto h-8 w-8 text-[#D09A64]"/><h2 className="mt-3 text-sm font-semibold">Start a MIDI instrument track</h2><p className="mt-2 text-xs text-[#B8B7AA]">Create a native MIDI track with editable note events and an instrument voice.</p><button type="button" onClick={onAddMidiTrack} className="mt-5 rounded-lg bg-[#B8794B] px-4 py-2.5 text-xs font-semibold text-[#201A14]">Create MIDI Track</button></div></div>
  :!clip?<div className="flex flex-1 items-center justify-center"><div className="studio-panel p-8 text-center"><h2 className="text-sm font-semibold">No MIDI clips on this track</h2><button type="button" onClick={addClip} className="mt-4 rounded-lg bg-[#B8794B] px-4 py-2 text-xs font-semibold text-[#201A14]">Create four-bar clip</button></div></div>
  :<div className="flex-1 min-h-0 overflow-auto p-4">
   <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap items-center gap-2"><span className="studio-state-chip is-live"><AudioLines className="h-3 w-3"/>MIDI TRACK</span><select value={clip.id} onChange={e=>{setClipId(e.target.value);setNoteId(null);}} className="rounded-lg border border-white/10 bg-[#30342D] px-3 py-2 text-xs">{clips.map(c=><option key={c.id} value={c.id}>{c.name} · Bar {Math.floor(c.startBeat/4)+1}</option>)}</select><span className="text-[10px] text-[#96988C]">{clip.lengthBeats/4} bars · {bpm} BPM · 1/16 grid</span></div><span className="text-[10px] text-[#B8B7AA]">Click grid: add · drag: move · right edge: resize · right-click: delete</span></div>
   <div className="flex min-w-[980px] rounded-xl border border-white/10 bg-[#30342D] p-2"><div className="w-12 shrink-0 pt-6">{Array.from({length:HIGH-LOW+1},(_,row)=>{const p=HIGH-row,black=[1,3,6,8,10].includes(p%12);return <button key={p} type="button" onClick={()=>onPreviewNote(track.id,p)} title={'Preview '+noteName(p)} className={'flex w-full items-center justify-center border-b border-white/[0.05] text-[8px] font-mono '+(black?'bg-[#252922] text-[#B8B7AA]':'bg-[#444A40] text-[#E8E5D9]')} style={{height:ROW}}>{p%12===0?noteName(p):''}</button>;})}</div>
    <div className="min-w-0 flex-1"><div className="grid h-6" style={{gridTemplateColumns:'repeat('+(clip.lengthBeats/4)+',minmax(0,1fr))'}}>{Array.from({length:clip.lengthBeats/4},(_,i)=><div key={i} className="border-l border-white/15 pl-2 text-[9px] font-mono text-[#B8B7AA]">BAR {i+1}</div>)}</div>
     <div ref={grid} className="relative touch-none select-none overflow-hidden rounded-r-md border-l border-white/10" style={{height:ROW*(HIGH-LOW+1),backgroundColor:'#292E27',backgroundImage:'repeating-linear-gradient(to right,rgba(232,228,215,.06) 0,rgba(232,228,215,.06) 1px,transparent 1px,transparent calc(100% / 64)),repeating-linear-gradient(to right,rgba(208,154,100,.24) 0,rgba(208,154,100,.24) 1px,transparent 1px,transparent 25%)'}} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
      {Array.from({length:HIGH-LOW+1},(_,row)=>{const p=HIGH-row,black=[1,3,6,8,10].includes(p%12);return <div key={p} className={'absolute inset-x-0 border-b border-white/[0.035] '+(black?'bg-black/[0.08]':'')} style={{top:row*ROW,height:ROW,pointerEvents:'none'}}/>;})}
      {draft.map(n=><button key={n.id} type="button" data-midi-note data-note-id={n.id} onContextMenu={e=>{e.preventDefault();updateNotes(draft.filter(v=>v.id!==n.id));setNoteId(null);}} title={noteName(n.pitch)+' · '+n.durationBeats+' beats · velocity '+Math.round(n.velocity*127)} className={'absolute z-10 flex items-center justify-between overflow-hidden rounded border px-1 text-[8px] font-semibold '+(selected?.id===n.id?'border-[#F4C89E] bg-[#C58C5A] text-[#241B13]':'border-[#7EBD9E] bg-[#5A9A78] text-[#102319]')} style={{left:(n.startBeat/clip.lengthBeats*100)+'%',top:(HIGH-n.pitch)*ROW+1,width:Math.max(1.6,n.durationBeats/clip.lengthBeats*100)+'%',height:ROW-2}}><span>{noteName(n.pitch)}</span><span data-resize className="absolute right-0 top-0 h-full w-2 cursor-ew-resize bg-black/15"/></button>)}
      {playhead>0&&playhead<100&&<div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-[#F6E7D3]" style={{left:playhead+'%'}}/>}
     </div></div>
   </div>
   <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-[1.1fr_1fr]">
    <section className="studio-panel p-4"><div className="mb-3 flex items-center justify-between"><div><p className="studio-eyebrow">NOTE INSPECTOR</p><h2 className="mt-1 text-xs font-semibold text-[#E8E5D9]">Selected MIDI Event</h2></div><div className="flex gap-1"><button type="button" disabled={!selected} onClick={()=>selected&&updateNotes([...draft,{...selected,id:'note-'+Date.now(),startBeat:Math.min(clip.lengthBeats-selected.durationBeats,selected.startBeat+selected.durationBeats)}])} className="rounded-md border border-white/10 p-2 text-[#B8B7AA] disabled:opacity-30" title="Duplicate"><Copy className="h-3.5 w-3.5"/></button><button type="button" disabled={!selected} onClick={()=>{if(selected){updateNotes(draft.filter(n=>n.id!==selected.id));setNoteId(null);}}} className="rounded-md border border-white/10 p-2 text-rose-300 disabled:opacity-30" title="Delete"><Trash2 className="h-3.5 w-3.5"/></button></div></div>
     {selected?<div className="grid grid-cols-2 gap-3 text-[10px]"><div><label className="mb-1 block text-[#96988C]">Pitch</label><div className="rounded-md bg-[#2D312A] px-3 py-2 text-xs font-mono">{noteName(selected.pitch)} · MIDI {selected.pitch}</div></div><div><label className="mb-1 block text-[#96988C]">Start beat</label><div className="rounded-md bg-[#2D312A] px-3 py-2 text-xs font-mono">{selected.startBeat.toFixed(2)}</div></div><label className="space-y-1"><span className="block text-[#96988C]">Duration</span><input type="number" min=".25" max={clip.lengthBeats} step=".25" value={selected.durationBeats} onChange={e=>updateNotes(draft.map(n=>n.id===selected.id?{...n,durationBeats:Math.max(.25,Math.min(clip.lengthBeats-n.startBeat,Number(e.target.value)||.25))}:n))} className="w-full rounded-md px-2 py-2 text-xs"/></label><label className="space-y-1"><span className="block text-[#96988C]">Velocity · {Math.round(selected.velocity*127)}</span><input type="range" min="1" max="127" value={Math.round(selected.velocity*127)} onChange={e=>updateNotes(draft.map(n=>n.id===selected.id?{...n,velocity:Number(e.target.value)/127}:n))} className="studio-slider w-full"/></label></div>:<p className="text-[10px] text-[#96988C]">Select a note to edit its duration and velocity.</p>}
    </section>
    <section className="studio-panel p-4"><div className="mb-3 flex items-center gap-2"><Volume2 className="h-4 w-4 text-[#D09A64]"/><div><p className="studio-eyebrow">REAL-TIME INSTRUMENT</p><h2 className="mt-1 text-xs font-semibold text-[#E8E5D9]">Poly Synth Voice</h2></div></div>
     <div className="mb-2 rounded-lg border border-white/10 bg-[#2B3028] p-2 text-[10px] text-[#B8B7AA]">
      <span className="font-semibold text-[#E7BD91]">{instrument.sampleZones?.length?'MULTI-ZONE SAMPLER':instrument.sampleSourceId?'SAMPLE INSTRUMENT LOADED':'BUILT-IN SYNTH MODE'}</span>
      <span className="ml-2">{instrument.sampleZones?.length??(instrument.sampleSourceId?1:0)} sample zone(s)</span>
      {instrument.sampleZones?.map(zone=><div key={zone.id} className="mt-2 rounded-lg border border-white/[0.07] bg-black/15 p-2">
       <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="max-w-56 truncate text-[10px] font-semibold text-[#E7BD91]">{zone.name}</span>
        <span className="text-[9px] text-[#A5A89B]">Root {noteName(zone.rootNote)} · key range {zone.lowNote}–{zone.highNote}</span>
        <label className="inline-flex items-center gap-1 text-[9px]"><input type="checkbox" checked={zone.loop} onChange={event=>patchSampleZone(zone.id,{loop:event.target.checked})}/>Loop</label>
        <button type="button" title="Remove sample zone" onClick={()=>instrumentPatch({sampleZones:instrument.sampleZones?.filter(item=>item.id!==zone.id)})} className="rounded p-1 text-rose-300 hover:bg-rose-400/10"><Trash2 className="h-3 w-3"/></button>
       </div>
       <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="text-[9px] text-[#96988C]">Velocity min<input type="number" min="1" max={Math.round((zone.highVelocity??1)*127)} value={Math.round((zone.lowVelocity??0)*127)} onChange={event=>patchSampleZone(zone.id,{lowVelocity:Math.max(0,Math.min(zone.highVelocity??1,Number(event.target.value)/127))})} className="mt-1 w-full rounded bg-[#252922] px-2 py-1 text-[10px] text-[#E8E5D9]"/></label>
        <label className="text-[9px] text-[#96988C]">Velocity max<input type="number" min={Math.round((zone.lowVelocity??0)*127)} max="127" value={Math.round((zone.highVelocity??1)*127)} onChange={event=>patchSampleZone(zone.id,{highVelocity:Math.max(zone.lowVelocity??0,Math.min(1,Number(event.target.value)/127))})} className="mt-1 w-full rounded bg-[#252922] px-2 py-1 text-[10px] text-[#E8E5D9]"/></label>
        <label className="text-[9px] text-[#96988C]">Round-robin group<input type="text" maxLength={32} value={zone.roundRobinGroup??''} placeholder="none" onChange={event=>patchSampleZone(zone.id,{roundRobinGroup:event.target.value.trim()||undefined})} className="mt-1 w-full rounded bg-[#252922] px-2 py-1 text-[10px] text-[#E8E5D9]"/></label>
        <label className="text-[9px] text-[#96988C]">RR order<input type="number" min="1" max="128" value={zone.roundRobinOrder??1} onChange={event=>patchSampleZone(zone.id,{roundRobinOrder:Math.max(1,Math.min(128,Number(event.target.value)||1))})} className="mt-1 w-full rounded bg-[#252922] px-2 py-1 text-[10px] text-[#E8E5D9]"/></label>
       </div>
      </div>)}
      {instrument.sampleSourceId&&!instrument.sampleZones?.length&&<span className="ml-2">Root note {instrument.sampleRootNote??60}</span>}
      <label className="ml-3 inline-flex items-center gap-1">New zone root <input type="number" min="0" max="127" value={sampleRootNote} onChange={event=>setSampleRootNote(Math.max(0,Math.min(127,Number(event.target.value)||60)))} className="w-14 rounded px-1 py-1"/></label>
      <label className="ml-3 inline-flex items-center gap-1">Velocity min <input type="number" min="1" max="127" value={sampleVelocityLow} onChange={event=>setSampleVelocityLow(Math.max(1,Math.min(sampleVelocityHigh,Number(event.target.value)||1)))} className="w-12 rounded px-1 py-1"/></label>
      <label className="ml-2 inline-flex items-center gap-1">max <input type="number" min={sampleVelocityLow} max="127" value={sampleVelocityHigh} onChange={event=>setSampleVelocityHigh(Math.max(sampleVelocityLow,Math.min(127,Number(event.target.value)||127)))} className="w-12 rounded px-1 py-1"/></label>
      <label className="ml-3 inline-flex items-center gap-1">Round-robin group <input type="text" maxLength={32} placeholder="e.g. Violin Sustain" value={roundRobinGroup} onChange={event=>setRoundRobinGroup(event.target.value)} className="w-32 rounded px-2 py-1"/></label>
      <label className="ml-2 inline-flex items-center gap-1">order <input type="number" min="1" max="128" value={roundRobinOrder} onChange={event=>setRoundRobinOrder(Math.max(1,Math.min(128,Number(event.target.value)||1)))} className="w-12 rounded px-1 py-1"/></label>
      <span className="ml-3 text-[9px] text-[#96988C]">Select multiple samples at once. Files named with notes (C3, F#4, Bb2) map to those keys; identical group + key/velocity zones cycle round-robin.</span>
     </div>
     <div className="grid grid-cols-2 gap-3 text-[10px]">
      <label className="space-y-1"><span className="block text-[#96988C]">Oscillator</span><select value={instrument.waveform} onChange={e=>instrumentPatch({waveform:e.target.value as MidiInstrumentState['waveform']})} className="w-full rounded-md px-2 py-2 text-xs">{WAVES.map(w=><option key={w} value={w}>{w}</option>)}</select></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Filter · {Math.round(instrument.cutoffHz)} Hz</span><input type="range" min="120" max="19000" step="10" value={instrument.cutoffHz} onChange={e=>instrumentPatch({cutoffHz:Number(e.target.value)})} className="studio-slider w-full"/></label>
      {(['attackMs','decayMs','releaseMs'] as const).map(key=><label key={key} className="space-y-1"><span className="block text-[#96988C]">{key.replace('Ms','')} · {instrument[key]} ms</span><input type="range" min="1" max={key==='attackMs'?1200:2400} value={instrument[key]} onChange={e=>instrumentPatch({[key]:Number(e.target.value)})} className="studio-slider w-full"/></label>)}
      <label className="space-y-1"><span className="block text-[#96988C]">Sustain · {Math.round(instrument.sustain*100)}%</span><input type="range" min="0" max="100" value={instrument.sustain*100} onChange={e=>instrumentPatch({sustain:Number(e.target.value)/100})} className="studio-slider w-full"/></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Resonance · {instrument.resonance.toFixed(1)}</span><input type="range" min=".1" max="14" step=".1" value={instrument.resonance} onChange={e=>instrumentPatch({resonance:Number(e.target.value)})} className="studio-slider w-full"/></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Detune · {instrument.detuneCents} cents</span><input type="range" min="0" max="30" value={instrument.detuneCents} onChange={e=>instrumentPatch({detuneCents:Number(e.target.value)})} className="studio-slider w-full"/></label>
      <label className="space-y-1"><span className="block text-[#96988C]">Second oscillator · {Math.round(instrument.secondOscillatorMix*100)}%</span><input type="range" min="0" max="100" value={instrument.secondOscillatorMix*100} onChange={e=>instrumentPatch({secondOscillatorMix:Number(e.target.value)/100})} className="studio-slider w-full"/></label>
     </div><p className="mt-3 text-[9px] text-[#96988C]">Built-in dual-oscillator synth or imported WAV/AIFF/FLAC/MP3 sample instrument with root-note pitch tracking. Native VST3/AU hosting is not available in this renderer.</p>
    </section>
   </div>
  </div>}
 </section>;
}
