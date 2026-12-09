import type { MidiClip, MidiNote } from '../types/daw';

export interface MidiFileImportResult { clips: MidiClip[]; tempoBpm: number | null; }

function readVlq(bytes: Uint8Array, state: { offset: number }, end: number): number {
  let value = 0;
  for (let count = 0; count < 4; count++) {
    if (state.offset >= end) throw new Error('Unexpected end of MIDI variable-length value.');
    const byte = bytes[state.offset++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return value;
  }
  throw new Error('Invalid MIDI variable-length value.');
}
function writeVlq(value: number): number[] {
  let rest = Math.max(0, Math.floor(value));
  const bytes = [rest & 0x7f];
  while ((rest >>= 7) > 0) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}
function readText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes).replace(/\0/g, '').trim();
}
function chunkBytes(id: string, payload: number[]): number[] {
  const n = payload.length;
  return [id.charCodeAt(0),id.charCodeAt(1),id.charCodeAt(2),id.charCodeAt(3),
    (n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255,...payload];
}

/** Reads SMF format 0/1, PPQN timing, channel note events and tempo meta events. */
export function parseStandardMidiFile(data: ArrayBuffer): MidiFileImportResult {
  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  if (bytes.length < 14 || readText(bytes.subarray(0,4)) !== 'MThd') throw new Error('This file is not a valid Standard MIDI File.');
  const headerLength = view.getUint32(4,false);
  if (headerLength < 6 || 8 + headerLength > bytes.length) throw new Error('MIDI header is incomplete.');
  const format = view.getUint16(8,false);
  const trackCount = view.getUint16(10,false);
  const division = view.getUint16(12,false);
  if (format > 1 || (division & 0x8000) !== 0 || division === 0) throw new Error('Only Standard MIDI format 0/1 with PPQN timing is supported.');
  const ppqn = division & 0x7fff;
  if (ppqn < 24) throw new Error('Unsupported MIDI tick resolution.');

  let offset = 8 + headerLength;
  let tempoBpm: number | null = null;
  const clips: MidiClip[] = [];
  for (let trackIndex=0; trackIndex<trackCount; trackIndex++) {
    if (offset+8 > bytes.length || readText(bytes.subarray(offset,offset+4)) !== 'MTrk') throw new Error('MIDI track chunk is missing or damaged.');
    const length=view.getUint32(offset+4,false), start=offset+8, end=start+length;
    if (end>bytes.length) throw new Error('MIDI track data is truncated.');
    offset=end;
    const state={offset:start};
    const pending=new Map<string,Array<{tick:number;velocity:number}>>();
    const notes:MidiNote[]=[];
    let tick=0,statusRunning=0,trackName='MIDI Track '+(trackIndex+1);
    while(state.offset<end) {
      tick+=readVlq(bytes,state,end);
      if(state.offset>=end) break;
      let status=bytes[state.offset];
      if(status&0x80){state.offset++;if(status<0xf0)statusRunning=status;}
      else {if(statusRunning<0x80||statusRunning>=0xf0)throw new Error('Invalid MIDI running status.');status=statusRunning;}
      if(status===0xff){
        if(state.offset>=end)throw new Error('Invalid MIDI meta event.');
        const type=bytes[state.offset++],n=readVlq(bytes,state,end);
        if(state.offset+n>end)throw new Error('Truncated MIDI meta event.');
        if(type===0x51&&n===3){const micros=(bytes[state.offset]<<16)|(bytes[state.offset+1]<<8)|bytes[state.offset+2];if(micros>0)tempoBpm=60000000/micros;}
        if(type===0x03&&n>0)trackName=readText(bytes.subarray(state.offset,state.offset+n))||trackName;
        state.offset+=n;if(type===0x2f)break;continue;
      }
      if(status===0xf0||status===0xf7){const n=readVlq(bytes,state,end);state.offset=Math.min(end,state.offset+n);statusRunning=0;continue;}
      const command=status&0xf0,channel=status&0x0f;
      if(command<0x80||command>0xe0)throw new Error('Unsupported MIDI event status byte.');
      const n=command===0xc0||command===0xd0?1:2;
      if(state.offset+n>end)throw new Error('Truncated MIDI channel event.');
      const pitch=bytes[state.offset++],velocity=n===2?bytes[state.offset++]:0;
      const on=command===0x90&&velocity>0,off=command===0x80||(command===0x90&&velocity===0);
      if(!on&&!off)continue;
      const key=channel+':'+pitch,queue=pending.get(key)||[];
      if(on){queue.push({tick,velocity:velocity/127});pending.set(key,queue);}
      else if(queue.length){
        const started=queue.pop()!;
        notes.push({id:'import-'+trackIndex+'-'+(notes.length+1),pitch,startBeat:started.tick/ppqn,
          durationBeats:Math.max(.0625,(tick-started.tick)/ppqn),velocity:started.velocity});
        if(queue.length===0)pending.delete(key);
      }
    }
    for(const [key,queue] of pending)for(const started of queue){
      const pitch=Number(key.split(':')[1]);
      notes.push({id:'import-'+trackIndex+'-'+(notes.length+1),pitch,startBeat:started.tick/ppqn,durationBeats:1,velocity:started.velocity});
    }
    if(notes.length){
      const maxEnd=Math.max(...notes.map(n=>n.startBeat+n.durationBeats));
      clips.push({id:'midi-import-'+trackIndex+'-'+Date.now(),name:trackName,startBeat:0,lengthBeats:Math.max(4,Math.ceil(maxEnd/4)*4),
        notes:notes.sort((a,b)=>a.startBeat-b.startBeat||a.pitch-b.pitch)});
    }
  }
  if(!clips.length)throw new Error('No playable note events were found in this MIDI file.');
  return {clips,tempoBpm};
}

/** Writes a Standard MIDI format-0 file with tempo, name, and paired note events. */
export function createStandardMidiFile(clip:MidiClip,bpm:number,trackName='Cadence MIDI'):Uint8Array {
  const ppqn=480,safeBpm=Math.max(20,Math.min(300,Number.isFinite(bpm)?bpm:120));
  const micros=Math.round(60000000/safeBpm);
  const name=new TextEncoder().encode(trackName.slice(0,80));
  const events:Array<{tick:number;priority:number;bytes:number[]}>=[
    {tick:0,priority:-2,bytes:[0xff,0x03,...writeVlq(name.length),...Array.from(name)]},
    {tick:0,priority:-1,bytes:[0xff,0x51,0x03,(micros>>>16)&255,(micros>>>8)&255,micros&255]},
  ];
  for(const note of clip.notes){
    const pitch=Math.max(0,Math.min(127,Math.round(note.pitch)));
    const velocity=Math.max(1,Math.min(127,Math.round(note.velocity*127)));
    const start=Math.max(0,Math.round(note.startBeat*ppqn));
    const end=Math.max(start+1,Math.round((note.startBeat+note.durationBeats)*ppqn));
    events.push({tick:start,priority:1,bytes:[0x90,pitch,velocity]});
    events.push({tick:end,priority:0,bytes:[0x80,pitch,0]});
  }
  events.sort((a,b)=>a.tick-b.tick||a.priority-b.priority);
  const trackData:number[]=[];let previous=0;
  for(const event of events){trackData.push(...writeVlq(event.tick-previous),...event.bytes);previous=event.tick;}
  trackData.push(0,0xff,0x2f,0);
  const header=[0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,(ppqn>>>8)&255,ppqn&255];
  return new Uint8Array([...header,...chunkBytes('MTrk',trackData)]);
}
