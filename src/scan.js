import {grayscale,homography,project,sample} from './vision.js';
import {decodeImage as readEarlier,readRegistered as registeredV5,recover} from './v5-scan.js';
import {nativePattern, marksDependOnSize} from './native/index.js';
import {models,regions,pagePoses,refinePage,refineContours,refineFeatures,testPose,featurePoses} from './native/localize.js';
import {whiten} from './format.js';
import {ANCHORS as previousCenters,bitSink} from './patterns/common.js';
import {codeRegions,cropImage} from './roi.js';

const outline=[[0,0],[1000,0],[1000,1000],[0,1000]];
const median=a=>a.sort((a,b)=>a-b)[Math.floor(a.length/2)];
function pixelReader(image,g,invert){
  return (x,y)=>{
    if(x<.5||y<.5||x>=image.width-.5||y>=image.height-.5)return NaN;
    const v=sample(g,image.width,image.height,x,y)/255;
    return invert?v:1-v;
  };
}
function opticalSampler(at,H,marks) {
  const samples=[];
  for(const m of marks){
    const dark=median(m.dark.map(p=>at(...project(H,...p))).filter(Number.isFinite));
    const light=median(m.bright.map(p=>at(...project(H,...p))).filter(Number.isFinite));
    if(dark-light>.13)samples.push({p:m.center,dark,light});
  }
  // Weight nearby reference features more heavily when the page is shadowed.
  return (x,y)=>{
    const value=at(...project(H,x,y));
    let dark=0,light=0,sum=0;
    for(const s of samples){
      const weight=1/((x-s.p[0])**2+(y-s.p[1])**2+18000);
      dark+=s.dark*weight;light+=s.light*weight;sum+=weight;
    }
    return sum?Math.max(0,Math.min(1,(value*sum-light)/(dark-light))):value;
  };
}
// Fine registration. The guide features place a code to within a few
// pixels, but at a few hundred pixels across reading needs about one. Nudge
// the corners while the data reads more decisively: the mean separation of
// the bit states peaks where the layout lies on the image.
export function alignPose(H,layout,at,{rounds=4}={}){
  let corners=outline.map(p=>project(H,...p));
  const score=cs=>{
    const out=bitSink();
    layout.read(opticalSampler(at,homography(outline.map((p,i)=>[p,cs[i]])),layout.marks),out);
    let sum=0;for(const c of out.confidence)sum+=c;
    return sum/out.confidence.length;
  };
  const side=Math.sqrt(Math.abs((corners[2][0]-corners[0][0])*(corners[3][1]-corners[1][1])-(corners[3][0]-corners[1][0])*(corners[2][1]-corners[0][1]))/2);
  const initial=score(corners);
  let best=initial,step=side*.008,evaluations=1;
  const directions=[[1,0],[-1,0],[0,1],[0,-1]];
  for(let level=0;level<rounds;level++){
    // A wrong hypothesis does not sharpen. Stop before spending the rest.
    if(level===1&&best<initial*1.12+.004)return {H,confidence:initial,evaluations,aborted:true};
    for(let pass=0;pass<3;pass++){
      let improved=false;
      for(const who of [-1,0,1,2,3])for(const [dx,dy] of directions){
        const next=corners.map((c,k)=>who<0||k===who?[c[0]+dx*step,c[1]+dy*step]:c),s=score(next);evaluations++;
        if(s>best+1e-4){best=s;corners=next;improved=true;}
      }
      if(!improved)break;
    }
    step/=2;
  }
  return {H:homography(outline.map((p,i)=>[p,corners[i]])),confidence:best,evaluations};
}
export function readRegistered(image,g,H,meta){
  if(meta.version===5)return registeredV5(image,g,H,meta);
  const at=pixelReader(image,g,false);
  function readLayout(classic) {
    const out=bitSink(),layout=nativePattern(meta.type,meta.size,meta.variant??0,classic);
    layout.read(opticalSampler(at,H,layout.marks),out);
    return {...recover(out,{...meta,version:6}),H};
  }
  try {
    return readLayout(false);
  } catch (error) {
    if (meta.type!==4) {
      throw error;
    }
    return readLayout(true);
  }
}

function layoutsFor(model){
  const sizeKnown=marksDependOnSize(model.type) && !model.classic;
  const layouts=[];
  for(const size of sizeKnown?[model.size]:[0,1,2,3])for(let variant=0;variant<(model.type<2?1:4);variant++){
    const layout=nativePattern(model.type,size,variant,model.classic);
    // A layout that is the same for every variant is read once.
    if(layout.variantFree&&variant)break;
    layouts.push({layout,size,variant});
  }
  return layouts;
}
function readLayout(at,H,{layout}){
  const out=bitSink();
  layout.read(opticalSampler(at,H,layout.marks),out);
  let sum=0;for(const c of out.confidence)sum+=c;
  return {out,confidence:sum/out.bits.length};
}
function decodeLayout(trial,H,{layout,size,variant},out,start){
  const {model}=trial;
  for(const level of [2,1,3,0])try{
    const result=recover(out,{type:model.type,size,variant,level,version:6});
    if(model.type>=2&&!layout.variantFree&&(((result.group>>>24)^whiten(8*result.blocks.length))>>>6)!==variant)continue;
    return {...result,H,markers:trial.good,registration:'pattern features',
      outline:outline.map(p=>project(H,...p)),elapsedMs:performance.now()-start};
  }catch{}
  return null;
}
// Read a pose as found. Poses that read with some conviction but do not
// decode are kept for fine alignment once every pose has had its turn.
function attempt(trial,at,start,budget){
  const layouts=layoutsFor(trial.model);
  let best=null;
  for(const entry of layouts){
    const {out,confidence}=readLayout(at,trial.H,entry);
    if(!best||confidence>best.confidence)best={entry,confidence};
    if(confidence<.12)continue;
    const result=decodeLayout(trial,trial.H,entry,out,start);
    if(result)return result;
  }
  if(best&&best.confidence>=.04&&trial.good>=3)budget.deferred.push({trial,at,layouts,...best});
  return null;
}
// Blurred or distant codes need finer registration than guide features give.
function alignDeferred(budget,start,count){
  const queue=budget.deferred.sort((a,b)=>b.confidence-a.confidence).slice(0,count);
  budget.deferred=[];
  for(const {trial,at,layouts,entry} of queue){
    const {H,aborted}=alignPose(trial.H,entry.layout,at);
    if(aborted)continue;
    for(const other of [entry,...layouts.filter(e=>e!==entry)]){
      const {out,confidence}=readLayout(at,H,other);
      if(confidence<.08)continue;
      const result=decodeLayout(trial,H,other,out,start);
      if(result)return {...result,registration:'pattern features, aligned'};
    }
  }
  return null;
}

function previousExport(at,width){
  const frames=[[previousCenters,31],[[[75,75],[925,75],[925,925],[75,925]],38]];
  return frames.some(([centers,r])=>centers.every(([x,y])=>{
    let contrast=0;
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6,dx=r*Math.cos(a),dy=r*Math.sin(a),scale=width/1000;
      contrast+=at(scale*(x+.87*dx),scale*(y+.87*dy))-at(scale*(x+.68*dx),scale*(y+.68*dy));
    }
    return contrast/12>.30;
  }));
}

function croppedExports(size,at){
  const edge=(x,y,dx,dy)=>Array.from({length:64},(_,i)=>at(x+dx*i,y+dy*i)).some(v=>v>.50);
  const left=edge(1,1,0,(size-3)/64),right=edge(size-2,1,0,(size-3)/64);
  const top=edge(1,1,(size-3)/64,0),bottom=edge(1,size-2,(size-3)/64,0);
  if(left===right||top===bottom)return [];
  return [968,1400,1976,2696].filter(w=>w>size&&w<size*1.45).flatMap(w=>{
    const x=left?size-w:0,y=top?size-w:0;
    return pagePoses([[x,y],[x+w,y],[x+w,y+w],[x,y+w]]);
  });
}

export function decodeImage(image,{camera=false,quick=false,nested=false,loose=false}={}){
  const start=performance.now(),g=grayscale(image);
  let lo=255,hi=0;
  for(let i=0;i<g.length;i+=4){lo=Math.min(lo,g[i]);hi=Math.max(hi,g[i]);}
  if(hi-lo<18)throw Error('No readable pattern found.');
  // A code that fills only part of a large frame is read from an enlarged
  // crop. Try small regions first: the whole-frame search cannot see them.
  const crops=nested?[]:codeRegions(g,image.width,image.height).filter(r=>r.share<.55);
  let cropError=null;
  const viaCrops=(list,loose=false)=>{
    for(const region of list){
      const crop=cropImage(image,region);
      try{
        const result=decodeImage(crop.image,{camera,quick:true,nested:true,loose});
        return {...result,H:crop.frameH(result.H),outline:result.outline.map(crop.toFrame),region,elapsedMs:performance.now()-start};
      }catch(error){
        if(error.outline&&(!cropError||(error.found??0)>(cropError.found??0))){error.outline=error.outline.map(crop.toFrame);cropError=error;}
      }
    }
    return null;
  };
  if(nested&&loose){
    // The last-resort search, inside a crop already tried the ordinary way.
    const {result,located}=readNative(image,g,{camera,start,loose:true});
    if(result)return result;
    const e=Error('Pattern located. Move closer or bring the print into focus.');
    e.found=located?.good??0;if(located)e.outline=outline.map(p=>project(located.H,...p));throw e;
  }
  const small=crops.filter(r=>r.share<.3);
  if(small.length){const result=viaCrops(small.slice(0,2));if(result)return result;}
  const native=readNative(image,g,{camera,start});
  let {located}=native;
  if(native.result)return native.result;
  const rest=viaCrops(crops.filter(r=>!small.slice(0,2).includes(r)));
  if(rest)return rest;
  // Only when the ordinary search has failed everywhere: faint, washed-out
  // or partly hidden codes get a slower, more permissive one.
  if(camera&&!nested){
    const crop=viaCrops(crops,true);
    if(crop)return crop;
    const last=readNative(image,g,{camera,start,loose:true});
    if(last.result)return last.result;
    if(last.located&&(!located||last.located.score>located.score))located=last.located;
  }
  if(nested){
    const e=Error('Pattern located. Move closer or bring the print into focus.');
    e.found=located?.good??0;if(located)e.outline=outline.map(p=>project(located.H,...p));throw e;
  }
  // Earlier images have different optical alphabets and their own reader.
  try{return readEarlier(image,{camera,quick:quick||Boolean(located&&located.score>.65)});}catch(error){
    if(located&&located.score>.35){
      const e=Error('Pattern located. Move closer or bring the print into focus.');
      e.found=located.good;e.outline=outline.map(p=>project(located.H,...p));throw e;
    }
    if(cropError)throw cropError;
    error.message='Show the full pattern and bring it into focus.';throw error;
  }
}

function readNative(image,g,{camera,start,loose=false}){
  const square=image.width===image.height;
  const canvas=[[0,0],[image.width,0],[image.width,image.height],[0,image.height]];
  let located=null,discovery=null;
  const budget={deferred:[]};
  if(loose)return looseSearch(image,g,{start,budget});
  for(const invert of [false,true]){
    const at=pixelReader(image,g,invert),tried=new Set();
    const run=trials=>{
      // One style's accidental matches must not crowd out another's real
      // one: take each style's best pose in turn, then each one's next best.
      const groups=new Map();
      for(const trial of trials.sort((a,b)=>b.score-a.score)){
        if(trial.good<2||trial.score<.075)continue;
        const model=Number(Boolean(trial.model.classic))+'/'+trial.model.type+'/'+trial.model.size;
        if(!groups.has(model))groups.set(model,[]);
        groups.get(model).push(trial);
      }
      const order=[];
      for(let rank=0;order.length<36;rank++){
        const next=[...groups.values()].filter(g=>g.length>rank).map(g=>g[rank]).sort((a,b)=>b.score-a.score);
        if(!next.length)break;
        order.push(...next);
      }
      for(const trial of order.slice(0,36)){
        const key=Number(Boolean(trial.model.classic))+'/'+trial.model.type+'/'+trial.model.size+'/'+outline.flatMap(p=>project(trial.H,...p).map(v=>Math.round(v*2))).join(',');
        if(tried.has(key))continue;tried.add(key);
        if(!located||trial.score>located.score)located=trial;
        const result=attempt(trial,at,start,budget);if(result)return result;
      }
    };
    const rank=poses=>poses.flatMap(H=>models.map(m=>testPose(H,m,at))).filter(t=>t.good>=2&&t.score>.075);
    if(square){
      const result=run(rank(pagePoses(canvas)));if(result)return {result,located};
      if(previousExport(at,image.width)){
        try{return {result:readEarlier(image,{camera,quick:true}),located};}catch{}
      }
      if(!camera){const cropped=run(rank(croppedExports(image.width,at)));if(cropped)return {result:cropped,located};}
    }
    if(!discovery)discovery=regions(g,image.width,image.height);
    const features=invert?discovery.features.map(f=>({...f,positive:!f.positive})):discovery.features;
    const rough=rank(discovery.pages.flatMap(page=>pagePoses(refinePage(page,at,image.width,image.height)).concat(pagePoses(page)))).sort((a,b)=>b.score-a.score).slice(0,12);
    const refined=rough.map(t=>testPose(refineFeatures(t.H,t.model,features),t.model,at));
    const result=run(refined.concat(rough));if(result)return {result,located};
    if(discovery.inkQuad&&!invert){
      const squareField=[[40,40],[960,40],[960,960],[40,960]];
      const guesses=pagePoses(discovery.inkQuad,squareField).flatMap(H=>models.filter(m=>m.type<2).map(m=>testPose(refineFeatures(H,m,features),m,at)));
      const result=run(guesses);if(result)return {result,located};
    }
    // A small rotated sky can score below accidental loops in another
    // language. Give its own matched guide stars a decode attempt before
    // pooling hypotheses from the other languages.
    const skyModel=models.find(m=>m.type===5&&!m.classic);
    const starPoses=featurePoses(skyModel,features,image.width,image.height,at);
    const starRead=run(starPoses.filter(t=>t.good>=3&&t.score>.35));
    if(starRead)return {result:starRead,located};
    const natural=starPoses.concat(models.filter(m=>m!==skyModel).flatMap(m=>featurePoses(m,features,image.width,image.height,at))).sort((a,b)=>b.score-a.score);
    const aligned=natural.map(t=>testPose(refineContours(t.H,t.model,at),t.model,at));
    const found=run(aligned.concat(natural));
    if(found)return {result:found,located};
  }
  const aligned=alignDeferred(budget,start,camera?6:4);
  return {result:aligned,located};
}

// Last resort for faint, washed-out or partly hidden codes: local-contrast
// features, three-mark poses and fine alignment.
function looseSearch(image,g,{start,budget}){
  const at=pixelReader(image,g,false),found=regions(g,image.width,image.height,{local:true});
  const tried=new Set(),poses=models.flatMap(m=>featurePoses(m,found.features,image.width,image.height,at,{loose:true}));
  let located=null;
  for(const trial of poses.sort((a,b)=>b.score-a.score).slice(0,16)){
    const key=trial.model.type+'/'+trial.model.size+'/'+outline.flatMap(p=>project(trial.H,...p).map(v=>Math.round(v))).join(',');
    if(tried.has(key))continue;tried.add(key);
    if(!located||trial.score>located.score)located=trial;
    const result=attempt(trial,at,start,budget);if(result)return {result,located};
  }
  return {result:alignDeferred(budget,start,6),located};
}
