import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';

export interface TemporalRotoFramePayload { width:number; height:number; rgba:Uint8Array; alpha?:Uint8Array }
export interface TemporalRotoMatteResult { width:number; height:number; alpha:Uint8Array; device:'cpu'|'cuda'; frameIndex:number }
interface WorkerResponse { ok:boolean; error?:string; alpha?:string; width?:number; height?:number; device?:string; frameIndex?:number; closed?:boolean }

export class TemporalRotoWorker {
  private child:ChildProcessWithoutNullStreams|null=null;
  private stdoutBuffer='';
  private pending:Array<{resolve:(value:WorkerResponse)=>void;reject:(error:Error)=>void}>=[];
  private queue:Promise<unknown>=Promise.resolve();

  constructor(private readonly pythonPath:string,private readonly workerPath:string,private readonly cachePath:string){}

  private start():void {
    if(this.child&&!this.child.killed)return;
    const child=spawn(this.pythonPath,[this.workerPath],{
      windowsHide:true,stdio:['pipe','pipe','pipe'],
      env:{...process.env,HF_HOME:this.cachePath,HF_HUB_DISABLE_TELEMETRY:'1',TOKENIZERS_PARALLELISM:'false'},
    });
    this.child=child;this.stdoutBuffer='';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',(chunk:string)=>this.consume(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',(chunk:string)=>{const message=String(chunk).trim();if(message)console.warn('[Temporal Roto / SAM2]',message.slice(-2000));});
    child.on('error',(error)=>this.failAll(new Error('Could not start Temporal Roto Python worker: '+error.message)));
    child.on('exit',(code,signal)=>{
      if(this.child===child)this.child=null;
      if(this.pending.length)this.failAll(new Error('Temporal Roto worker exited (code '+String(code??'none')+', signal '+String(signal??'none')+').'));
    });
  }

  private consume(chunk:string):void {
    this.stdoutBuffer+=chunk;
    while(true){
      const newline=this.stdoutBuffer.indexOf('\n');if(newline<0)break;
      const line=this.stdoutBuffer.slice(0,newline).trim();this.stdoutBuffer=this.stdoutBuffer.slice(newline+1);
      const waiter=this.pending.shift();if(!waiter)continue;
      try{
        const response=JSON.parse(line) as WorkerResponse;
        if(response.ok!==true)waiter.reject(new Error(response.error||'Temporal Roto inference failed.'));
        else waiter.resolve(response);
      }catch(error){waiter.reject(error instanceof Error?error:new Error('Temporal Roto returned an invalid response.'));}
    }
  }

  private failAll(error:Error):void {for(const waiter of this.pending.splice(0))waiter.reject(error);}

  private dispatch(payload:Record<string,unknown>):Promise<WorkerResponse>{
    this.start();const child=this.child;
    if(!child||!child.stdin.writable)return Promise.reject(new Error('Temporal Roto worker input pipe is not available.'));
    return new Promise((resolve,reject)=>{
      this.pending.push({resolve,reject});
      child.stdin.write(JSON.stringify(payload)+'\n','utf8',(error)=>{
        if(!error)return;
        const index=this.pending.findIndex(item=>item.resolve===resolve);if(index>=0)this.pending.splice(index,1);
        reject(new Error('Could not send frame to Temporal Roto worker: '+error.message));
      });
    });
  }

  private request(payload:Record<string,unknown>):Promise<WorkerResponse>{
    const operation=this.queue.then(()=>this.dispatch(payload));
    this.queue=operation.then(()=>undefined,()=>undefined);
    return operation;
  }

  private validate(frame:TemporalRotoFramePayload):void {
    const {width,height}=frame;
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<8||height<8||width>640||height>640||width*height>409600)
      throw new Error('Temporal Roto accepts bounded frames up to 640×640 pixels.');
    if(!(frame.rgba instanceof Uint8Array)||frame.rgba.byteLength!==width*height*4)
      throw new Error('Temporal Roto received an incomplete RGBA frame.');
    if(frame.alpha&&(!(frame.alpha instanceof Uint8Array)||frame.alpha.byteLength!==width*height))
      throw new Error('Temporal Roto received an incomplete correction matte.');
  }

  private encode(bytes:Uint8Array):string{return Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength).toString('base64');}

  private decode(response:WorkerResponse):TemporalRotoMatteResult{
    if(!response.alpha||!response.width||!response.height||!response.device)throw new Error('Temporal Roto returned an incomplete alpha matte.');
    const bytes=Buffer.from(response.alpha,'base64');
    if(bytes.byteLength!==response.width*response.height)throw new Error('Temporal Roto returned an invalid matte size.');
    return {width:response.width,height:response.height,alpha:new Uint8Array(bytes),device:response.device==='cuda'?'cuda':'cpu',frameIndex:Number(response.frameIndex??0)};
  }

  async begin(frame:TemporalRotoFramePayload):Promise<TemporalRotoMatteResult>{
    this.validate(frame);if(!frame.alpha)throw new Error('Temporal Roto needs a seed matte to initialize video memory.');
    return this.decode(await this.request({cmd:'begin',width:frame.width,height:frame.height,rgba:this.encode(frame.rgba),alpha:this.encode(frame.alpha)}));
  }

  async step(frame:TemporalRotoFramePayload):Promise<TemporalRotoMatteResult>{
    this.validate(frame);
    return this.decode(await this.request({cmd:'step',width:frame.width,height:frame.height,rgba:this.encode(frame.rgba),alpha:frame.alpha?this.encode(frame.alpha):undefined}));
  }

  async close():Promise<boolean>{return (await this.request({cmd:'close'})).closed===true;}

  stop():void{
    this.failAll(new Error('Temporal Roto worker stopped.'));
    const child=this.child;this.child=null;if(child&&!child.killed)child.kill();
  }
}

export function resolveTemporalRotoPaths(packaged:boolean,resourcesPath:string,appPath:string,userDataPath:string){
  return {
    pythonPath:path.join(userDataPath,'AI Runtime','SAM2 Tiny','venv','Scripts','python.exe'),
    workerPath:packaged?path.join(resourcesPath,'temporal-roto','worker.py'):path.join(appPath,'ai','temporal_roto_worker.py'),
    cachePath:path.join(userDataPath,'AI Runtime','SAM2 Tiny','huggingface-cache'),
    setupPath:packaged?path.join(resourcesPath,'temporal-roto','setup.ps1'):path.join(appPath,'scripts','setup-sam2-temporal.ps1'),
    runtimeRoot:path.join(userDataPath,'AI Runtime','SAM2 Tiny'),
  };
}
