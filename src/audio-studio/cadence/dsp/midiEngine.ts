import type {MidiClip,MidiNote,MidiInstrumentState,MidiSampleZone} from '../types/daw';
export const DEFAULT_MIDI_INSTRUMENT:MidiInstrumentState={waveform:'triangle',attackMs:12,decayMs:180,sustain:.62,releaseMs:260,cutoffHz:12500,resonance:.8,detuneCents:4,secondOscillatorMix:.24,outputLevel:.7};
export function midiNoteToFrequency(note:number):number{const n=Math.max(0,Math.min(127,Math.round(note)));return 440*Math.pow(2,(n-69)/12);}
export function quantizeMidiBeat(beat:number,division=.25):number{const d=Math.max(1/64,Math.min(4,division));return Math.round(Math.max(0,Number.isFinite(beat)?beat:0)/d)*d;}
export function createStarterMidiClip(id:string,startBeat=0):MidiClip{
 const pitches=[60,64,67,72,69,67,64,62,57,60,64,69,55,59,62,67];
 const notes:MidiNote[]=pitches.map((pitch,index)=>({id:`${id}-note-${index+1}`,pitch,startBeat:index,durationBeats:.82,velocity:index%4===0?.82:.68}));
 return {id,name:'MIDI Pattern 01',startBeat:Math.max(0,startBeat),lengthBeats:16,notes};
}

/** Resolve a key/velocity split. Legacy zones without velocity bounds cover the full 1..127 range. */
export function selectMidiSampleZone(zones:MidiSampleZone[],pitch:number,velocity=1):MidiSampleZone|undefined {
 if(!zones.length)return undefined;
 const safePitch=Math.max(0,Math.min(127,Math.round(pitch)));
 const safeVelocity=Math.max(0,Math.min(1,Number.isFinite(velocity)?velocity:1));
 const keyMatches=zones.filter(zone=>safePitch>=zone.lowNote&&safePitch<=zone.highNote);
 const velocityMatches=keyMatches.filter(zone=>safeVelocity>=(zone.lowVelocity??0)&&safeVelocity<=(zone.highVelocity??1));
 if(velocityMatches.length){
  return velocityMatches.reduce((best,zone)=>{
   const width=(zone.highVelocity??1)-(zone.lowVelocity??0);
   const bestWidth=(best.highVelocity??1)-(best.lowVelocity??0);
   return width<bestWidth?zone:best;
  });
 }
 const candidates=keyMatches.length?keyMatches:zones;
 return candidates.reduce((best,zone)=>{
  const score=Math.abs(zone.rootNote-safePitch)+Math.abs(((zone.lowVelocity??0)+(zone.highVelocity??1))/2-safeVelocity)*24;
  const bestScore=Math.abs(best.rootNote-safePitch)+Math.abs(((best.lowVelocity??0)+(best.highVelocity??1))/2-safeVelocity)*24;
  return score<bestScore?zone:best;
 });
}
/** Stateful round-robin selector. Each key/velocity split advances independently. */
export class MidiSampleRoundRobin {
 private cursors=new Map<string,number>();
 select(zones:MidiSampleZone[],pitch:number,velocity=1,scope=''):MidiSampleZone|undefined {
  const selected=selectMidiSampleZone(zones,pitch,velocity);
  if(!selected?.roundRobinGroup)return selected;
  const group=selected.roundRobinGroup;
  const matching=zones.filter(zone=>zone.roundRobinGroup===group&&pitch>=zone.lowNote&&pitch<=zone.highNote&&
   velocity>=(zone.lowVelocity??0)&&velocity<=(zone.highVelocity??1))
   .sort((a,b)=>(a.roundRobinOrder??0)-(b.roundRobinOrder??0)||a.id.localeCompare(b.id));
  if(matching.length<2)return selected;
  const key=scope+'|'+group+'|'+selected.lowNote+'-'+selected.highNote+'|'+(selected.lowVelocity??0)+'-'+(selected.highVelocity??1);
  const cursor=this.cursors.get(key)??0;this.cursors.set(key,cursor+1);
  return matching[cursor%matching.length];
 }
 reset(group?:string){
  if(!group)this.cursors.clear();
  else for(const key of this.cursors.keys())if(key.startsWith(group+'|')||key.includes('|'+group+'|'))this.cursors.delete(key);
 }
}

/** Parse sample-bank filename note labels such as Piano_C3_soft.wav or Violin_F#4_RR2.wav. */
export function inferMidiRootNoteFromFilename(filename:string,fallback=60):number {
 const match=filename.match(/(?:^|[_\s.-])([A-Ga-g])([#b]?)(-?\d{1,2})(?=[_\s.-]|$)/);
 if(!match)return Math.max(0,Math.min(127,Math.round(fallback)));
 const notes:Record<string,number>={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
 const pitch=notes[match[1].toUpperCase()]+(match[2]==='#'?1:match[2]==='b'?-1:0)+12*(Number(match[3])+1);
 return Math.max(0,Math.min(127,pitch));
}
