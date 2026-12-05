import type { TextAnimatorPreset, TextLayerProps } from '../types/editor';
export interface TextDesignPreset { id:string; name:string; category:string; description:string; sample:string; enable3D?:boolean; props:Partial<TextLayerProps>; }
type Recipe={name:string;category:string;description:string;sample:string;size:number;weight:number;tracking:number;align:'left'|'center'|'right';surface:'none'|'card'|'pill'|'banner';padding:number;radius:number;shadow:boolean;italic?:boolean;outline?:number;gradient?:boolean;animator?:TextAnimatorPreset;enable3D?:boolean;depth?:number};
type Theme={name:string;text:string;accent:string;panel:string;shadow:string;muted:string;font:string};
const themes:Theme[]=[
{name:'Midnight Ocean',text:'#F1F7FF',accent:'#38BDF8',panel:'#102B43',shadow:'#020817',muted:'#A5C8DE',font:'Plus Jakarta Sans'},
{name:'Sunset Coral',text:'#FFF7F3',accent:'#FB7185',panel:'#421F31',shadow:'#240D1B',muted:'#F6B3A8',font:'Montserrat'},
{name:'Electric Violet',text:'#F8F5FF',accent:'#C084FC',panel:'#2B1D49',shadow:'#160B2B',muted:'#D1B8F5',font:'Inter'},
{name:'Mint Studio',text:'#F1FFF9',accent:'#34D399',panel:'#12392F',shadow:'#06231D',muted:'#A9E9D0',font:'Aptos'},
{name:'Golden Hour',text:'#FFF8E7',accent:'#FBBF24',panel:'#443117',shadow:'#241606',muted:'#E8D09A',font:'Georgia'},
{name:'Rose Quartz',text:'#FFF5FA',accent:'#F472B6',panel:'#48253C',shadow:'#260F21',muted:'#F3B5D5',font:'Roboto'},
{name:'Arctic Silver',text:'#F8FAFC',accent:'#CBD5E1',panel:'#273445',shadow:'#101923',muted:'#B7C5D4',font:'Segoe UI'},
{name:'Neon Lime',text:'#F7FFE9',accent:'#A3E635',panel:'#273516',shadow:'#101806',muted:'#D0E99C',font:'Arial Black'}
];
const recipes:Recipe[]=[
{name:'Carousel Cover Hero',category:'Carousel & Slides',description:'Oversized first-slide carousel headline.',sample:'THE BIG IDEA',size:76,weight:900,tracking:-1.8,align:'center',surface:'card',padding:26,radius:22,shadow:true,gradient:true,animator:'textfx-176'},
{name:'Carousel Chapter Header',category:'Carousel & Slides',description:'Editorial section heading for slide chapters.',sample:'01 / INTRO',size:48,weight:850,tracking:-.8,align:'left',surface:'banner',padding:18,radius:12,shadow:false,animator:'textfx-6'},
{name:'Carousel Numbered Step',category:'Carousel & Slides',description:'Large numbered instruction title.',sample:'STEP 01',size:64,weight:900,tracking:1.2,align:'left',surface:'pill',padding:18,radius:18,shadow:true},
{name:'Carousel Quote Slide',category:'Carousel & Slides',description:'Elegant quote for editorial slides.',sample:'“Think bigger.”',size:52,weight:700,tracking:-1,align:'center',surface:'card',padding:30,radius:8,shadow:true,italic:true},
{name:'Carousel Swipe CTA',category:'Carousel & Slides',description:'Swipe prompt for the final slide.',sample:'SWIPE TO CONTINUE →',size:28,weight:900,tracking:2,align:'center',surface:'pill',padding:18,radius:30,shadow:true,animator:'textfx-176'},
{name:'Chat Incoming Bubble',category:'Chat & Messages',description:'Soft incoming messenger bubble.',sample:'Hey! Are you free today?',size:30,weight:600,tracking:0,align:'left',surface:'card',padding:22,radius:28,shadow:true,animator:'textfx-184'},
{name:'Chat Outgoing Bubble',category:'Chat & Messages',description:'Bright outgoing message bubble.',sample:'Yes, see you soon!',size:30,weight:700,tracking:0,align:'right',surface:'card',padding:22,radius:28,shadow:true,animator:'textfx-185'},
{name:'WhatsApp Message Card',category:'Chat & Messages',description:'Rounded instant-message text card.',sample:'Message delivered ✓✓',size:28,weight:650,tracking:0,align:'left',surface:'card',padding:20,radius:20,shadow:false,animator:'textfx-186'},
{name:'Messenger DM Highlight',category:'Chat & Messages',description:'High-contrast direct-message callout.',sample:'New message received',size:32,weight:800,tracking:-.3,align:'left',surface:'banner',padding:18,radius:18,shadow:true},
{name:'iMessage Reply Bubble',category:'Chat & Messages',description:'Minimal rounded chat reply treatment.',sample:'That sounds perfect!',size:30,weight:600,tracking:0,align:'left',surface:'pill',padding:20,radius:32,shadow:true},
{name:'Notification Toast',category:'Notifications & UI',description:'Compact app notification message.',sample:'You have a new update',size:27,weight:750,tracking:0,align:'left',surface:'card',padding:18,radius:16,shadow:true,animator:'textfx-1'},
{name:'Push Alert Banner',category:'Notifications & UI',description:'Wide announcement and alert banner.',sample:'IMPORTANT ANNOUNCEMENT',size:33,weight:900,tracking:1.2,align:'center',surface:'banner',padding:20,radius:10,shadow:true},
{name:'System Status Chip',category:'Notifications & UI',description:'Compact dashboard status label.',sample:'● ALL SYSTEMS NORMAL',size:21,weight:850,tracking:1,align:'center',surface:'pill',padding:12,radius:30,shadow:false},
{name:'Warning Message Strip',category:'Notifications & UI',description:'Urgent warning with a visible outline.',sample:'PLEASE READ BEFORE CONTINUING',size:26,weight:900,tracking:.8,align:'center',surface:'banner',padding:16,radius:8,shadow:true,outline:1.4},
{name:'Reels Caption Block',category:'Social & Captions',description:'Large readable short-video caption.',sample:'THIS CHANGES EVERYTHING',size:46,weight:900,tracking:-.5,align:'center',surface:'card',padding:16,radius:12,shadow:true,outline:1.5,animator:'textfx-177'},
{name:'TikTok Karaoke Highlight',category:'Social & Captions',description:'Karaoke caption with vivid highlight.',sample:'SING EVERY WORD',size:42,weight:900,tracking:.3,align:'center',surface:'pill',padding:14,radius:12,shadow:true,gradient:true,animator:'textfx-177'},
{name:'Creator Handle Badge',category:'Social & Captions',description:'Creator name and social handle badge.',sample:'@YOURCHANNEL',size:25,weight:850,tracking:1.2,align:'center',surface:'pill',padding:13,radius:24,shadow:true},
{name:'Follow Button CTA',category:'Social & Captions',description:'Follow and subscribe call-to-action.',sample:'FOLLOW FOR MORE +',size:28,weight:900,tracking:1.4,align:'center',surface:'pill',padding:18,radius:28,shadow:true,animator:'textfx-176'},
{name:'Poll Question Card',category:'Social & Captions',description:'Question prompt for stories and community posts.',sample:'WHICH ONE IS YOUR FAVOURITE?',size:35,weight:850,tracking:-.4,align:'center',surface:'card',padding:24,radius:20,shadow:true},
{name:'Breaking News Strap',category:'Broadcast & Lower Thirds',description:'High-impact broadcast headline strap.',sample:'BREAKING NEWS',size:40,weight:950,tracking:1.8,align:'left',surface:'banner',padding:16,radius:4,shadow:true,animator:'textfx-1'},
{name:'News Ticker Headline',category:'Broadcast & Lower Thirds',description:'Long horizontal ticker headline.',sample:'LATEST UPDATE • READ MORE',size:25,weight:800,tracking:1,align:'left',surface:'banner',padding:12,radius:2,shadow:false},
{name:'Podcast Lower Third',category:'Broadcast & Lower Thirds',description:'Host or guest title plate.',sample:'NAZIM / HOST',size:32,weight:850,tracking:1.5,align:'left',surface:'card',padding:18,radius:10,shadow:true},
{name:'Sports Score Card',category:'Broadcast & Lower Thirds',description:'Bold score and stat overlay.',sample:'TEAM A  02 — 01  TEAM B',size:34,weight:950,tracking:1.2,align:'center',surface:'card',padding:20,radius:12,shadow:true,outline:1},
{name:'Cinematic Main Title',category:'Cinematic & 3D Titles',description:'Large cinematic headline with a soft dimensional finish.',sample:'THE LAST JOURNEY',size:74,weight:900,tracking:4,align:'center',surface:'none',padding:0,radius:0,shadow:true,gradient:true},
{name:'3D Extruded Block Title',category:'Cinematic & 3D Titles',description:'Extruded title with editable depth and side material.',sample:'KINETIX 3D',size:68,weight:950,tracking:-1.2,align:'center',surface:'none',padding:0,radius:0,shadow:true,gradient:true,enable3D:true,depth:36}
];
export const TEXT_DESIGN_CATEGORIES=[...new Set(recipes.map((r)=>r.category))];
export const TEXT_DESIGNS:TextDesignPreset[]=recipes.flatMap((r,ri)=>themes.map((t,ti)=>{
 const hasSurface=r.surface!=='none';
 const fillGradient=r.gradient?{type:'linear' as const,angle:18+ti*7,stops:[{offset:0,color:t.accent},{offset:.52,color:t.text},{offset:1,color:t.muted}]}:undefined;
 const n=ri*themes.length+ti+1;
 return {
  id:'text-design-'+String(n).padStart(3,'0'),name:r.name+' · '+t.name,category:r.category,description:r.description,sample:r.sample,enable3D:r.enable3D,
  props:{
   color:r.gradient?t.text:t.accent,fillGradient,fontSize:r.size,fontFamily:t.font,fontStyle:r.italic?'italic':'normal',
   fontWeight:r.weight,letterSpacing:r.tracking,lineHeight:Math.round(r.size*1.14),align:r.align,
   backgroundEnabled:hasSurface,backgroundColor:hasSurface?t.panel:undefined,backgroundPadding:r.padding,backgroundRadius:r.radius,
   shadowEnabled:r.shadow,shadowColor:t.shadow,shadowDistance:r.shadow?5+ti%4:0,shadowBlur:r.shadow?12+ti*1.5:0,
   shadowOpacity:r.shadow?55+ti%4*8:0,shadowAngle:45,strokeEnabled:Boolean(r.outline),
   strokeWidth:r.outline?r.outline+ti%2*.4:0,strokeColor:t.shadow,strokeGradient:undefined,
   animator:r.animator??'none',animatorIntensity:100,animatorDuration:.65+ti%3*.08,
   extrusionDepth:r.depth??0,extrusionAngle:60,extrusionColor:t.shadow,bevelSize:r.enable3D?1.4+ti%3*.4:0,
   bevelSegments:3,bevelColor:t.text
  }
 };
}));
export function getTextDesignById(id:string):TextDesignPreset|undefined{return TEXT_DESIGNS.find((item)=>item.id===id);}
