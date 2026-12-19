import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import jpeg from 'jpeg-js';

const encode = image=>'data:image/jpeg;base64,'+jpeg.encode(image,85).data.toString('base64');
function transform({image,masks=[],check=false,crop,size}) {
  const original=jpeg.decode(Buffer.from(image.split(',')[1],'base64'), {
    useTArray:true, maxResolutionInMP:3, maxMemoryUsageInMB:48, tolerantDecoding:false
  });
  const {data,width,height}=original;
  if (check) {
    if (width<320 || height<180) return null;
    let min=255,max=0;
    for (let y=4;y<height;y+=13) for (let x=4;x<width;x+=13) {
      const i=(y*width+x)*4;
      const light=(data[i]*3+data[i+1]*6+data[i+2])/10;
      min=Math.min(min,light); max=Math.max(max,light);
    }
    if (max-min<16) return null;
    for (const r of masks) {
      const left=Math.floor(width*r.x/100), right=Math.ceil(width*(r.x+r.w)/100);
      for (let y=Math.floor(height*r.y/100); y<Math.ceil(height*(r.y+r.h)/100); y++)
        data.fill(0,4*(y*width+left),4*(y*width+right));
    }
    return {image:masks.length?encode(original):image,width,height};
  }
  const rect=crop ?? {x:0,y:0,width,height};
  const w=size?.width ?? rect.width, h=size?.height ?? rect.height;
  if (![rect.x,rect.y,rect.width,rect.height,w,h].every(Number.isSafeInteger) ||
      rect.x<0 || rect.y<0 || rect.width<1 || rect.height<1 || rect.x+rect.width>width ||
      rect.y+rect.height>height || w<1 || h<1 || w>1280 || h>720) return null;
  if (!crop && w===width && h===height) return image;
  const out=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y++) {
    const row=width*(rect.y+Math.floor(y*rect.height/h));
    for(let x=0;x<w;x++) {
      const p=4*(row+rect.x+Math.floor(x*rect.width/w));
      const i=4*(y*w+x);
      out[i]=data[p]; out[i+1]=data[p+1]; out[i+2]=data[p+2]; out[i+3]=255;
    }
  }
  return encode({data:out,width:w,height:h});
}

// JPEG decoding and resampling must not stall Discord's 20 ms audio pump.
if (!isMainThread && workerData==='pixels') {
  parentPort.on('message', ({id,job})=>{
    let value=null;
    try { value=transform(job); } catch {}
    parentPort.postMessage({id,value});
  });
}

let worker,serial=0;
const pending=new Map();
export function pixels(job) {
  if (pending.size>=8) return Promise.resolve(null);
  if (!worker) {
    const current=worker=new Worker(new URL(import.meta.url),{workerData:'pixels'});
    current.on('message',({id,value})=>{
      pending.get(id)?.(value); pending.delete(id);
      if (!pending.size) current.unref();
    });
    current.on('error',()=>{});
    current.on('exit',()=>{
      if (worker!==current) return;
      worker=null;
      for (const resolve of pending.values()) resolve(null);
      pending.clear();
    });
  }
  return new Promise(resolve=>{
    const id=++serial;
    pending.set(id,resolve);
    worker.ref();
    worker.postMessage({id,job});
  });
}
