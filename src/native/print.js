import {TAU, path, stroke, strongest, symbolValue, takeEvenly} from '../patterns/common.js';
import {feature, filled} from './shapes.js';

const sample = (fn, from, to, steps) => Array.from({length:steps+1}, (_,i) => fn(from+(to-from)*i/steps));
function ridgeSpacing(n) {
  const count = Math.round(n*.85);
  return {count, pitch:420/(count-1)};
}

// The narrow recurve bends back towards the heel. The surrounding ridges
// gradually open out into a broad, tilted fingertip.
function point(radius, angle) {
  const f=radius/450, s=Math.sin(angle), c=Math.cos(angle);
  const baseY=490+(radius*.99+80*(1-f))*s+78*(1-f)+7*f*Math.cos(2*angle);
  const y=baseY+145*Math.max(0,(baseY-500)/425)**1.6;
  const bend=.17*(y-490)+34*Math.tanh((y-525)/105);
  return [478+radius*(.80+.055*s)*c+bend-24*f,y];
}
function frame(radius, angle) {
  const p=point(radius,angle), a=point(radius,angle-.001), b=point(radius,angle+.001);
  const dx=b[0]-a[0], dy=b[1]-a[1], length=Math.hypot(dx,dy);
  return {p, nx:dy/length, ny:-dx/length};
}
function offset({p,nx,ny}, d) {
  return [p[0]+nx*d,p[1]+ny*d];
}
function angleDifference(a,b) {
  return Math.atan2(Math.sin(a-b),Math.cos(a-b));
}

function landmarks(n) {
  const {count,pitch}=ridgeSpacing(n);
  return [[.68,-2.31,.20,12],[.81,-.84,.15,11],[.72,.55,.17,12],[.58,2.32,.19,11]].map(([fraction,angle,span,height])=>{
    const lane=Math.round(fraction*(count-1)), radius=14+lane*pitch;
    const track=t=>frame(radius,angle+span*t);
    const lens=(width,halfSpan)=> {
      const side=(t,sign)=>offset(track(t*halfSpan),sign*width*(1-t*t)**1.6);
      return sample(t=>side(t,1),-1,1,24).concat(sample(t=>side(t,-1),1,-1,24));
    };
    const aperture=lens(height*.69,.74);
    const rim=lens(height+pitch*.20,1);
    const mark=feature(aperture,false,{band:5,draw:(ink,paper)=>filled(rim,ink)+filled(aperture,paper)});
    return {lane,angle,span,height,mark};
  });
}
function mortonOrder(point) {
  const [x,y]=point.map(value=>Math.max(0,Math.min(127,Math.floor(value/8))));
  let order=0;
  for (let bit=0; bit<7; bit++) {
    order|=((x>>bit)&1)<<(bit*2);
    order|=((y>>bit)&1)<<(bit*2+1);
  }
  return order;
}

export const fingerprintMarks=n=>landmarks(n).map(site=>site.mark);

export function fingerprint(n,variant) {
  const {count,pitch}=ridgeSpacing(n), weight=pitch*.33, eyes=landmarks(n);
  const lanes=[], sites=[];
  for(let i=0;i<count;i++){
    const radius=14+i*pitch;
    // Keep the tightly curved core sparse and use the longer outer ridges for data.
    const sectionLength=75*24/n;
    const coverage=n===24?radius+30:(radius+10)*(.36+1.35*(radius/434)**1.7);
    const sections=i<2?0:Math.ceil(TAU*coverage/sectionLength);
    const phase=(i*.381966+variant*.061)%1;
    const nearby=eyes.filter(e=>Math.abs(i-e.lane)<=2);
    function ridge(t) {
      const angle=TAU*(t+phase);
      for(const eye of nearby){
        const d=i-eye.lane;
        if (!d) continue;
        const a=angleDifference(angle,eye.angle)/eye.span;
        if(Math.abs(a)<1.5){
          const lift=Math.sign(d)*eye.height*(Math.abs(d)===1?.85:.34)*(1-(a/1.5)**2)**2;
          return offset(frame(radius,angle),lift);
        }
      }
      return point(radius,angle);
    }
    const heel=922+6*Math.sin(i*2.4);
    const inside=([x,y])=>y<heel-.00125*(x-490)**2+.14*(x-490);
    const lane={ridge,inside,sections,slots:[]};
    lanes.push(lane);
    for(let j=0;j<sections;j++){
      const angle=TAU*((j+.5)/sections+phase);
      const overlapsLandmark=nearby.some(eye=>Math.abs(angleDifference(angle,eye.angle))<1.55*eye.span+Math.PI/sections);
      if (overlapsLandmark) continue;
      const at=t=>ridge((j+t)/sections);
      if (![0,.25,.5,.75,1].every(t=>inside(at(t)))) continue;
      const normal=(t,fraction)=>{
        const p=at(t), a=at(t-.002), b=at(t+.002);
        const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
        const next=point(radius+pitch,TAU*((j+t)/sections+phase));
        const spacing=((next[0]-p[0])*dy-(next[1]-p[1])*dx)/length;
        return [p[0]+fraction*spacing*dy/length,p[1]-fraction*spacing*dx/length];
      };
      const motif=(j+3*i)%9;
      let kind='island';
      if (i===count-1 || (motif>0 && motif<4)) {
        kind='ending';
      } else if (motif===0) {
        kind='bridge';
      }
      const slot={j,at,normal,kind};
      lane.slots.push(slot);
      sites.push(slot);
    }
  }
  const symbols=takeEvenly(sites,n*n/2);
  if (n>24) {
    // Nearby symbols share a codeword so a blot erases fewer Reed–Solomon bytes.
    for (const slot of symbols) {
      slot.order=mortonOrder(slot.at(.5));
    }
    symbols.sort((a,b)=>a.order-b.order);
  }
  symbols.forEach((slot,index)=>{slot.index=index;});
  const positions=[.125,.375,.625,.875];
  return {marks:eyes.map(e=>e.mark),render(code,ink,paper){
    const lines=[],details=[];
    for(const {ridge,inside,sections,slots} of lanes){
      let start=0;
      const sweep=(from,to)=>{
        let segments='',run=[];
        for(const p of sample(ridge,from,to,Math.max(2,Math.ceil((to-from)*320)))){
          if(inside(p)) {
            run.push(p);
          } else if(run.length) {
            segments+=path(run);
            run=[];
          }
        }
        return segments+(run.length?path(run):'');
      };
      for(const s of slots){
        if (s.index===undefined) continue;
        const t=positions[symbolValue(code,s.index*2,2)];
        if(s.kind==='bridge'){
          details.push(path([s.at(t),s.normal(t,1)]));
        }else if(s.kind==='ending'){
          lines.push(sweep(start,(s.j+t-.115)/sections));
          start=(s.j+t+.115)/sections;
        }else{
          // A small island follows the tangent of the adjacent ridge.
          details.push(path(sample(u=>s.normal(u,.50),t-.088,t+.088,4)));
        }
      }
      lines.push(sweep(start,1));
    }
    return stroke(lines.join(''),weight,ink)+stroke(details.join(''),weight*.92,ink)+eyes.map(e=>e.mark.draw(ink,paper)).join('');
  },read(at,out){
    for(const s of symbols){
      const scores=positions.map(t=>s.kind==='ending'?
        -(at(...s.at(t-.026))+2*at(...s.at(t))+at(...s.at(t+.026)))/4:
        at(...s.normal(t,.50)));
      strongest(scores,out);
    }
  }};
}
