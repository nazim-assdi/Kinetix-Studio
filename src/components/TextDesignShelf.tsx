import React,{useMemo,useState} from 'react';
import {Search,Sparkles} from 'lucide-react';
import {TEXT_DESIGNS,TEXT_DESIGN_CATEGORIES,type TextDesignPreset} from '../data/textDesigns';
interface TextDesignShelfProps{onApply:(preset:TextDesignPreset)=>void;}
export const TextDesignShelf:React.FC<TextDesignShelfProps>=({onApply})=>{
 const [search,setSearch]=useState('');
 const [category,setCategory]=useState('All');
 const filtered=useMemo(()=>{
  const q=search.trim().toLowerCase();
  return TEXT_DESIGNS.filter((p)=>(category==='All'||p.category===category)&&(!q||[p.name,p.category,p.description,p.sample].join(' ').toLowerCase().includes(q)));
 },[search,category]);
 return <section className="overflow-hidden rounded-lg border border-[#35445B] bg-[#111923]">
  <div className="flex items-center justify-between gap-2 border-b border-[#29384B] bg-[#172334] px-2.5 py-2">
   <div className="flex min-w-0 items-center gap-1.5"><Sparkles className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]"/><span className="truncate text-[11px] font-bold text-[#E9F0FA]">Ready Text & Message Designs</span></div>
   <span className="shrink-0 rounded bg-[#293B53] px-1.5 py-0.5 text-[9px] font-bold text-[#C9D9EE]">{TEXT_DESIGNS.length} designs</span>
  </div>
  <div className="space-y-2 p-2.5">
   <div className="relative"><Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#72849B]"/><input type="search" aria-label="Search ready text designs" placeholder="Search carousel, message, caption, 3D title…" value={search} onChange={(e)=>setSearch(e.target.value)} className="w-full rounded border border-[#35445B] bg-[#0C121B] py-1.5 pl-7 pr-2 text-[10px] text-[#E6EDF7] placeholder:text-[#68788D] focus:border-[#7C6BC1] focus:outline-none"/></div>
   <select aria-label="Filter text design category" value={category} onChange={(e)=>setCategory(e.target.value)} className="w-full rounded border border-[#35445B] bg-[#0C121B] px-2 py-1.5 text-[10px] text-[#D7E1EE] focus:border-[#7C6BC1] focus:outline-none">
    <option value="All">All categories · 200 designs</option>{TEXT_DESIGN_CATEGORIES.map((item)=><option key={item} value={item}>{item}</option>)}
   </select>
   <div className="flex items-center justify-between text-[9px] text-[#8291A5]"><span>{filtered.length} matching designs</span><span>Choose a card to apply</span></div>
   <div className="grid max-h-[330px] grid-cols-2 gap-2 overflow-y-auto pr-1">
    {filtered.map((preset)=>{
     const p=preset.props;
     const style:React.CSSProperties={color:p.color??'#fff',background:p.backgroundEnabled===false?'transparent':p.backgroundColor??'transparent',borderRadius:p.backgroundRadius??0,padding:Math.min(15,Math.max(4,(p.backgroundPadding??0)*.35)),fontFamily:p.fontFamily??'Arial,sans-serif',fontSize:Math.max(9,Math.min(15,(p.fontSize??32)*.2)),fontWeight:p.fontWeight??700,letterSpacing:Math.max(-.4,Math.min(1.4,(p.letterSpacing??0)*.16)),textAlign:p.align??'center',textShadow:p.shadowEnabled?'0 2px 8px rgba(0,0,0,.55)':'none',border:p.strokeEnabled&&(p.strokeWidth??0)>0?'1px solid '+p.strokeColor:'1px solid transparent',minHeight:54,display:'flex',alignItems:'center',justifyContent:'center',overflow:'hidden',wordBreak:'break-word',lineHeight:1.15};
     return <button key={preset.id} type="button" onClick={()=>onApply(preset)} title={preset.description} className="group min-w-0 rounded-md border border-[#303C4D] bg-[#18212D] p-1.5 text-left transition-colors hover:border-[#8B7AD2] hover:bg-[#202B3A] focus:outline-none focus:ring-1 focus:ring-[#8B7AD2]">
      <div className="flex min-h-[62px] items-center justify-center rounded bg-[radial-gradient(circle_at_50%_0%,rgba(148,163,184,.11),transparent_75%)] px-1.5 py-2"><div style={style} className="w-full">{preset.sample}</div></div>
      <div className="mt-1.5 flex items-start justify-between gap-1"><span className="line-clamp-2 text-[9px] font-semibold leading-3 text-[#D7E1EE]">{preset.name}</span>{preset.enable3D&&<span className="shrink-0 rounded bg-[#47366B] px-1 py-0.5 text-[7px] font-bold text-[#E3D7FF]">3D</span>}</div>
      <span className="mt-0.5 block truncate text-[8px] text-[#74869D]">{preset.category}</span>
     </button>;
    })}
    {filtered.length===0&&<div className="col-span-2 rounded border border-dashed border-[#344257] p-4 text-center text-[10px] text-[#8A9AB0]">No matching designs. Try another search.</div>}
   </div>
   <p className="text-[9px] leading-4 text-[#7F8EA2]">Designs update the selected text layer's editable properties. Your text stays intact; adjust font, size, colour, background and animation in Text & Typography above.</p>
  </div>
 </section>;
};
