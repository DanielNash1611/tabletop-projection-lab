"use strict";
const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const palette = ['#ffbe08','#52edf3','#ff8e98','#3dfa63','#ffffff'];
const names = ['Amber','Cyan','Rose','Green','White'];
const sprite = new Image();
sprite.src = 'assets/train.png';
const initialCorners = [[320,90],[1600,90],[1600,990],[320,990]];
const demo = [[.03,.91],[.2,.81],[.34,.61],[.49,.51],[.65,.45],[.79,.36],[.9,.17],[.965,.12]];
const unit = [[0,0],[1,0],[1,1],[0,1]];
const frame = [[0,0],[W,0],[W,H],[0,H]];
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const clamp = (x,max=1) => Math.max(0,Math.min(max,x));
const copy = value => JSON.parse(JSON.stringify(value));
const storageKey = "railbeam.island.board.v1";
let board=copy({corners:initialCorners,routes:islandRoutes,speed:1,size:1,view:'steam'});

let showGuides=false;
let motionPaths=[];
const boardUnits=([u,v])=>[1000*u,660*v];
const toScreen=([x,y])=>mapping([x/1000,y/660]);
const cornerMode=()=>mode==='align'||mode==='review';
let mode = 'desk', selected = 0, color = 0, paused = false, time = 0;
let active = 0, drag = false, cursor = null, anchors = [], draft = [], editing = false;
let removed = null, movingHint = false;
let paths = [], draftPath = [], mapping, inverse;
const validPoint = (p,w=1,h=1) => Array.isArray(p) && p.length===2 &&
    p.every(Number.isFinite) && p[0]>=0 && p[0]<=w && p[1]>=0 && p[1]<=h;
function validCorners(corners) {
    return Array.isArray(corners) && corners.length===4 && corners.every(p=>validPoint(p,W,H)) &&
        corners.every(([x,y],i) => {
            const [u,v] = corners[(i+1)%4], [r,s] = corners[(i+2)%4];
            return (u-x)*(s-y)-(v-y)*(r-x)>400;
        });
}
// Solve the eight coefficients of a plane-to-plane perspective transform.
function transform(from,to) {
    const rows = [];
    from.forEach(([x,y],i) => {
        const [u,v] = to[i];
        rows.push([x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]);
    });
    for(let i=0;i<8;i++){
        let pivot = i;
        for(let j=i+1;j<8;j++) if(Math.abs(rows[j][i])>Math.abs(rows[pivot][i])) pivot=j;
        [rows[i],rows[pivot]]=[rows[pivot],rows[i]];
        const scale=rows[i][i];
        rows[i]=rows[i].map(n=>n/scale);
        for(let j=0;j<8;j++) if(i!==j){
            const factor=rows[j][i];
            rows[j]=rows[j].map((n,k)=>n-factor*rows[i][k]);
        }
    }
    const [a,b,c,d,e,f,g,h] = rows.map(r=>r[8]);
    return ([x,y]) => [(a*x+b*y+c)/(g*x+h*y+1),(d*x+e*y+f)/(g*x+h*y+1)];
}
// Interpolate in board space and measure the projected curve for each car.
function curve(points,project) {
    const samples=[];
    let len=0;
    function add(p){
        const [x,y]=project(p);
        const last=samples.at(-1);
        if(last) len+=Math.hypot(x-last.x,y-last.y);
        samples.push({x,y,len});
    }
    if(points.length) add(points[0]);
    for(let i=1;i<points.length;i++){
        const a=points[Math.max(0,i-2)], b=points[i-1], c=points[i], d=points[Math.min(points.length-1,i+1)];
        const span=distance(b,c);
        const tangent=(p,q,k)=>(q[k]-p[k])*span/(distance(p,b)+span+distance(c,q)||1);
        for(let step=1;step<=32;step++){
            const t=step/32, u=1-t;
            add([0,1].map(k=>clamp((1+2*t)*u*u*b[k]+(1+2*u)*t*t*c[k]+
                t*u*u*tangent(a,c,k)-t*t*u*tangent(b,d,k))));
        }
    }
    return {samples,len};
}
function position(path,len) {
    const {samples}=path;
    let lo=0, hi=samples.length-1;
    while(hi-lo>1){
        const mid=(lo+hi)>>1;
        if(samples[mid].len<len) lo=mid;
        else hi=mid;
    }
    const a=samples[lo], b=samples[hi], t=clamp((len-a.len)/(b.len-a.len||1));
    return [a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t];
}
function rebuild(){
    mapping=transform(unit,board.corners||frame);
    inverse=transform(board.corners||frame,unit);
    motionPaths=board.routes.map(r=>curve(r.points,boardUnits));
    paths=board.routes.map(r=>curve(r.points,mapping));
    if(!paths.length) paths=[curve(demo,mapping)];
}
function persist(){
    try{localStorage.setItem(storageKey,JSON.stringify({...board,version:2}))}
    catch{$('message').textContent='Use Save to keep this setup between sessions.'}
}
function readBoard(value){
    if(!value || (value.view!==undefined && !['steam','overhead'].includes(value.view)) || !(value.corners===null || validCorners(value.corners)) ||
       !Array.isArray(value.routes) || value.routes.length>250 ||
       !value.routes.every(r=>r && Number.isInteger(r.color) && palette[r.color] &&
           (r.name===undefined || typeof r.name==='string') && Array.isArray(r.points) && r.points.length>=2 && r.points.length<=1000 &&
           r.points.every(p=>validPoint(p)) && r.points.some(p=>distance(p,r.points[0])>.0001)) ||
       !Number.isFinite(value.speed) || value.speed<.1 || value.speed>1.9 ||
       !Number.isFinite(value.size) || value.size<.2 || value.size>1.8)
        throw Error('Invalid Railbeam setup');
    // Only keep supported fields when saving an imported board.
    board={corners:value.corners || copy(initialCorners),speed:value.speed,size:value.size,
        view:value.view || 'steam',routes:value.routes.map(({color,name,points})=>({color,name,points}))};
    selected=0;
    color=board.routes[0]?.color??0;
    removed=null;
    time=0;
    rebuild();
}

function stroke(points,ink,width,closed=false){
    if(!points.length) return;
    ctx.beginPath();
    points.forEach(([x,y])=>ctx.lineTo(x,y));
    if(closed) ctx.closePath();
    ctx.strokeStyle=ink;
    ctx.lineWidth=width;
    ctx.stroke();
}
function circle([x,y],r,ink,weight=0){
    ctx.beginPath();
    ctx.arc(x,y,r,0,2*Math.PI);
    if(weight){ctx.strokeStyle=ink;ctx.lineWidth=weight;ctx.stroke()}
    else{ctx.fillStyle=ink;ctx.fill()}
}
function cross([x,y],ink='#fff',r=20){
    ctx.fillStyle=ink;
    ctx.fillRect(x-r,y-1.5,r*2,3);
    ctx.fillRect(x-1.5,y-r,3,r*2);
}
function photoGrid(){
    ctx.fillStyle='#353535';
    ctx.fillRect(0,0,W,H);
    ctx.strokeStyle='#fff';
    ctx.lineWidth=5;
    ctx.strokeRect(4,4,W-8,H-8);
    ctx.font='bold 21px system-ui';
    for(let i=1;i<10;i++) for(let j=1;j<6;j++){
        const x=i*192,y=j*180;
        cross([x,y],i===5&&j===3?'#ffbf15':'white',22);
        ctx.fillText(String.fromCharCode(64+i)+j,x+10,y-10);
    }
}
function guides(){
    ctx.fillStyle='#292929';
    ctx.fillRect(0,0,W,H);
    const valid=validCorners(anchors);
    stroke(anchors,valid?'#fcfbeb':'#ff5353',3,true);
    if(valid){
        const project=transform(unit,anchors);
        for(const t of [.25,.5,.75]){
            stroke([project([t,0]),project([t,1])],'#ffffff66',1.5);
            stroke([project([0,t]),project([1,t])],'#ffffff66',1.5);
        }
        for(const route of board.routes)
            stroke(curve(route.points,project).samples.map(s=>[s.x,s.y]),palette[route.color],3);
    }
    anchors.forEach(([x,y],i)=>{
        const ink=i===active?palette[0]:palette[1];
        circle([x,y],20,ink,3);
        cross([x,y],ink,30);
        ctx.font='bold 32px system-ui';
        ctx.fillText(String(i+1),x>W-65?x-52:x+28,y<130?y+49:y-24);
    });
    if(cursor&&!drag)cross(cursor);
}
function rail(path,ink,detailed){
    const pts=path.samples.map(s=>[s.x,s.y]);
    if(!pts.length)return;
    if(detailed){
        ctx.save();
        ctx.shadowBlur=18;
        ctx.shadowColor=ink;
        stroke(pts,ink,16);
        ctx.shadowBlur=0;
        stroke(pts,'#171304',9);
        for(let l=5;l<path.len;l+=28){
            const [x,y]=position(path,l), [u,v]=position(path,l+1);
            const angle=Math.atan2(v-y,u-x);
            const dx=14*Math.sin(angle),dy=14*Math.cos(angle);
            stroke([[x+dx,y-dy],[x-dx,y+dy]],ink,4);
        }
        ctx.restore();
    }else stroke(pts,ink,3);
    for(const p of [pts[0],pts.at(-1)]){
        circle(p,detailed?18:9,ink);
        circle(p,detailed?13:6,'white');
        circle(p,detailed?10:4,'black');
    }
}
// The wheels sit on the traced line. Open areas of the silhouette leave the
// printed board visible and keep small details distinct in a bright room.
function panel(x,y,w,h,ink,radius=0){
    ctx.fillStyle=ink;
    if(!radius){ctx.fillRect(x,y,w,h);return}
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,radius);
    ctx.fill();
}
function shape(points,ink){
    ctx.beginPath();
    for(const [x,y] of points)ctx.lineTo(x,y);
    ctx.closePath();
    ctx.fillStyle=ink;
    ctx.fill();
}
function lamp(x,y,r){
    const glow=ctx.createRadialGradient(x,y,0,x,y,r);
    glow.addColorStop(0,'#fff');
    glow.addColorStop(.36,'#fff6a9bb');
    glow.addColorStop(1,'#ffe88a00');
    circle([x,y],r,glow);
}
function coach(ink,isLast){
    for(const x of [-14,14])circle([x,0],4.5,'#fff9cf',3);
    panel(-20,-9,40,6,ink,2);
    panel(-21,-25,42,6,ink,2);
    panel(-18,-29,36,4,'#fff4ce',2);
    for(const x of [-20,-11,-2,7,16])panel(x,-20,4,12,ink);
    panel(-19,-7,38,2,'#fff');
    if(isLast){
        lamp(-21,-12,7);
        circle([-21,-12],3.5,'#ff553d');
    }
}
function engine(ink,angle){
    const beam=ctx.createLinearGradient(26,0,68,0);
    beam.addColorStop(0,'#ffffdb');
    beam.addColorStop(.32,'#ffe99c9c');
    beam.addColorStop(1,'#fff0bc00');
    ctx.save();if(readingMap())ctx.globalAlpha*=.4;
    shape([[25,-21],[68,-32],[68,-4],[25,-15]],beam);ctx.restore();

    // Oversize roof and stack keep the front legible at low projector angles.
    panel(-29,-34,6,25,ink);
    panel(-12,-34,6,25,ink);
    panel(-29,-17,23,8,ink);
    panel(-32,-39,29,6,'#fff5c3',2);
    panel(-29,-41,23,3,ink,1);
    panel(-7,-22,30,13,ink,4);
    panel(-3,-27,9,7,ink,3);
    panel(11,-35,8,16,ink);
    shape([[11,-31],[5,-42],[25,-42],[19,-31]],ink);
    panel(4,-44,22,4,'#fff9d8',1.5);
    panel(-30,-11,58,4,'#fff9d8',1);
    shape([[23,-8],[27,-8],[34,4],[24,4]],ink);
    lamp(26,-18,12);
    circle([26,-18],4,'#fff');

    const crankX=3.2*Math.cos(angle),crankY=3.2*Math.sin(angle);
    for(const x of [-19,-2]){
        circle([x,0],7,ink,3.8);
        circle([x+crankX,crankY],2.5,'#fff');
    }
    circle([16,1],4.5,'#ffefae',3);
    stroke([[-19+crankX,crankY],[-2+crankX,crankY],[10,-3]],'#fff',2.7);
}
function steam(elapsed,speed,scale){
    // Let each puff lift farther from the stack as the train slows.
    for(let i=0;i<4;i++){
        const age=((elapsed*2.45+i)%4)/4;
        const x=15-age*(12+speed/scale*1.45);
        const y=-48-34*age+2*Math.sin(elapsed*4+age*8);
        const radius=(3+age*8)*(readingMap()?.75:1);
        ctx.save();
        ctx.globalAlpha*=(readingMap()?.39:.97)*(1-age*age);
        circle([x,y],radius,'#fff');
        circle([x-radius*.6,y-radius*.35],radius*.69,'#fff');
        ctx.restore();
    }
}
const timetable=new Map([['Summit',4],['Harbor',12],['Orchard',26]]);

function sideTrain(path,index,elapsed,isDemo,piece){
    const departure=piece?undefined:timetable.get(board.routes[index]?.name);
    const scheduled=departure!==undefined && path.len>500;
    const ink=piece?.ink??palette[board.routes[index]?.color??color];
    const run=piece?.run;
    const routeLength=piece?.length??path.len;
    const scale=Math.min((isDemo?2.15:1.08)*board.size,routeLength/110)*(run&&readingMap()?.82:1);
    const shortLine=scheduled && path.len<800;
    let coaches=0;
    if(routeLength>=162*scale)coaches=1;
    if(routeLength>=235*scale && !shortLine)coaches=2;
    const noseMargin=34*scale;
    const tailMargin=(coaches?60+50*(coaches-1)+22:32)*scale;
    const travel=routeLength-noseMargin-tailMargin;
    const cruise=scheduled?travel/16:(isDemo?120:56);
    const ramp=Math.min(.8,travel/cruise*.45);
    const duration=travel/cruise+ramp;
    const leg=duration+1.2;
    const startTime=piece?0:(scheduled?departure:duration*((.21+index*.173)%1));
    const phase=(elapsed+startTime)%(leg*2);
    const dir=run?1:(phase<leg?1:-1);
    const t=phase%leg;
    const remaining=Math.max(0,duration-t);
    // Integrate a trapezoidal velocity profile for a smooth station stop.
    let offset=cruise*(t-ramp/2);
    if(t<ramp)offset=cruise*t*t/(2*ramp);
    if(remaining<ramp)offset=travel-cruise*remaining*remaining/(2*ramp);
    const speed=run?.speed??cruise*Math.min(1,t/ramp,remaining/ramp);
    const head=run?run.head:(dir===1?tailMargin+offset:path.len-tailMargin-offset);
    const facing=path.samples.at(-1).x<path.samples[0].x?-1:1;
    const fade=run?1:Math.min(1,t/.25,(leg-t)/.35);
    if(!run&&!isDemo&&fade>.1)checkPassing(index,position(path,head+dir*noseMargin),ink);
    let rearCoupler;
    const screen=isDemo?point=>point:toScreen;
    ctx.save();
    ctx.globalAlpha=fade;
    for(let car=0;car<=coaches;car++){
        const spacing=car===0?0:60+50*(car-1);
        const at=head-spacing*scale*dir;
        if(run&&car){
            ctx.globalAlpha=clamp((at-path.samples[0].len)/(16*scale))*clamp((1.4-run.wait)/.55);
            if(!ctx.globalAlpha)break;
        }
        const radius=(car===0?20:14)*scale*dir;
        const rear=position(path,at-radius),front=position(path,at+radius);
        const angle=Math.atan2(front[1]-rear[1],front[0]-rear[0]);
        const [x,y]=position(path,at);
        const [px,py]=screen([x,y]);
        const [xx,xy]=screen([x+1,y]);
        const [yx,yy]=screen([x,y+1]);
        const coupler=length=>screen([x+Math.cos(angle)*length*scale,y+Math.sin(angle)*length*scale]);
        if(car&&!run?.wreck)stroke([rearCoupler,coupler(20)],'#ffe4a3',2.2*scale);
        rearCoupler=coupler(car?-20:-29);
        ctx.save();
        ctx.transform(xx-px,xy-py,yx-px,yy-py,px,py);
        ctx.rotate(angle);
        ctx.scale(scale,scale*(run?(Math.cos(angle)<0?-1:1):facing*dir));
        crumple(run,car);
        const coal=piece?.name==='Black';
        if(car){
            coach(ink,car===coaches);
            if(coal){
                panel(-19,-23,38,17,'#090d17',2);
                for(const x of [-16,-7,2,11])panel(x,-20,5,9,'#ffda91',1);
                panel(-19,-8,38,2,ink);
            }
        }
        else{
            engine(ink,(run?.miles??offset)/(7*scale));
            if(coal){
                panel(-28,-37,19,18,'#070911',2);
                panel(-24,-33,11,10,'#ffce75',1);
                panel(-5,-20,25,9,'#0a0e14',2);
                panel(10,-20,3,9,'#ffcc80');
            }
            steam(elapsed+index*.31,speed,scale);
        }
        ctx.restore();
    }
    ctx.restore();
}

function train(path,index,elapsed,isDemo,piece){
    if(!piece?.run&&path.len<4)return;
    if(board.view!=='overhead')return sideTrain(path,index,elapsed,isDemo,piece);
    if(!sprite.naturalWidth)return;
    const ink=piece?.palette??board.routes[index]?.color??color;
    const run=piece?.run;
    const routeLength=piece?.length??path.len;
    const scale=Math.min((isDemo?124:36)*board.size,routeLength*.45)*(run&&readingMap()?.82:1);
    const count=Math.min(3,Math.max(1,Math.floor(routeLength/scale*.75)));
    const span=(count-1)*scale;
    const start=scale*.46+span, end=path.len-scale*.46;
    const travel=Math.max(1,end-start);
    const duration=travel/(isDemo?115:76);
    const phase=(elapsed+duration*(isDemo?.44:(.2+index*.18)%1))%(2*(duration+.45));
    const forward=phase<=duration+.45;
    const local=phase%(duration+.45);
    const offset=clamp(local/duration)*travel;
    const dir=run?1:(forward?1:-1);
    const lead=run?run.head:(forward?start+offset:path.len-start-offset);
    const fade=run?1:Math.min(1,local/.2,(duration+.45-local)/.2);
    ctx.save();
    ctx.globalAlpha=fade;
    if(!run&&!isDemo&&fade>.1)checkPassing(index,position(path,lead+dir*scale*.46),palette[ink]);
    for(let i=count-1;i>=0;i--){
        const at=lead-i*scale*dir;
        if(run){
            ctx.globalAlpha=i?clamp((at-path.samples[0].len)/(.4*scale))*clamp((1.4-run.wait)/.55):1;
            if(i&&at<=path.samples[0].len)continue;
        }
        const [x,y]=position(path,at);
        const rear=position(path,at-dir*scale*.36);
        const nose=position(path,at+dir*scale*.36);
        ctx.save();
        if(isDemo){
            ctx.translate(x,y);
        }else{
            // At each axle, orient a small patch of the board in projector space.
            const [px,py]=toScreen([x,y]);
            const [xx,xy]=toScreen([x+1,y]);
            const [yx,yy]=toScreen([x,y+1]);
            ctx.transform(xx-px,xy-py,yx-px,yy-py,px,py);
        }
        ctx.rotate(Math.atan2(nose[1]-rear[1],nose[0]-rear[0]));
        ctx.scale(scale/100,scale/100);
        crumple(run,i);
        if(i===0){
            const beam=ctx.createLinearGradient(42,0,132,0);
            beam.addColorStop(0,'#fffde7');
            beam.addColorStop(.4,'#ffe49380');
            beam.addColorStop(1,'#fff2b100');
            ctx.beginPath();
            ctx.moveTo(43,-4);ctx.lineTo(132,-27);ctx.lineTo(132,27);ctx.lineTo(43,4);
            ctx.save();if(readingMap())ctx.globalAlpha*=.4;ctx.fillStyle=beam;ctx.fill();ctx.restore();
        }
        ctx.filter=['brightness(1.16)','hue-rotate(139deg) brightness(1.45)','hue-rotate(-56deg) brightness(1.5)','hue-rotate(84deg) brightness(1.35)','grayscale(1) brightness(1.65)'][ink];
        ctx.drawImage(sprite,80,i===0?53:565,1376,425,-50,-17,100,34);
        ctx.filter='none';
        if(piece?.name==='Black'){
            panel(-40,-10,77,20,'#080a11',5);
            for(const x of [-32,-9,14])panel(x,-7,6,14,'#ffdb93',1);
        }
        if(!i){
            circle([44,0],4,'#fff');
            for(let k=0;k<7;k++){
                const age=(elapsed*1.12+k/7)%1;
                const r=(4+age*19)*(readingMap()?.65:1);
                const x=31-155*age, y=-9-46*age+6*Math.sin(8*age+elapsed*3);
                const glow=ctx.createRadialGradient(x,y,0,x,y,r);
                glow.addColorStop(0,'rgba(255,255,255,'+((readingMap()?.4:.98)*(1-age))+')');
                glow.addColorStop(1,'#ffffff00');
                circle([x,y],r,glow);
            }
        }
        ctx.restore();
    }
    ctx.restore();
}
// Marks are anchored to camera measurements, not snapped route endpoints.
// Keep centers unlit. Thin, separated arcs avoid painting a false plastic token.
let pieceLights=true;
function drawPieceLights(state){
    if(!pieceLights||state.demo)return;
    const tau=2*Math.PI;
    function beacon(key,p,ink,r,age,duck=false,manual=false){
        ctx.save();boardFrame(ctx,...p);
        const spin=time*(duck?1.2:1.64)+key*.83;
        const pulse=.5+.5*Math.sin(3.3*time+key);
        const start=clamp(age/.95),radius=r+1.4*pulse+10*(1-start)**3;
        ctx.lineCap='round';
        function arc(size,a,b,color,width,alpha){
            ctx.beginPath();ctx.arc(0,0,size,a,b);
            ctx.strokeStyle=color;ctx.lineWidth=width;ctx.globalAlpha=alpha;ctx.stroke();
        }
        if(start<1&&!manual)arc(r+17*start,0,tau,'#fff5cb',3.2,.9*(1-start));
        if(duck){
            for(const u of [time*.53%1,(time*.53+.5)%1])
                arc(r+17*u,0,tau,'#ffcb43',2.5,.5*(1-u));
        }
        const count=manual?8:duck?3:2;
        for(let i=0;i<count;i++){
            const a=(manual?0:spin)+tau*i/count,span=tau*(manual?.42:.75)/count;
            arc(radius,a,a+span,'#100f19',6,manual?.45:.78);
            arc(radius,a,a+span,ink,manual?2.2:3.4,manual?.74:.92);
            if(!manual){
                arc(radius,a+span-.34,a+span,'#fffbdc',3.7,.84+.16*pulse);
                ctx.globalAlpha=1;
                circle([radius*Math.cos(a+span),radius*Math.sin(a+span)],duck?3.5:2.6,'#fff');
            }
        }
        ctx.restore();
    }
    for(const pair of state.pairs){
        const k=pair.colorIndex;
        for(const [i,m] of pair.markers.entries()){
            const ink=['#ffdc0a','#27baff','#37ff74','#ff4036','#dbeaff'][k];
            beacon(k*2+i,m.p,ink,24,time-(pair.started??time),false,!!m.manual);
        }
    }
    if(state.toy?.present)beacon(11,state.toy.present.point,'#ffae12',34,time-(state.toy.litAt??0),true);
}

// The opening uses its own clock. No travel, crashes, or camera scans take
// place while the projected artwork obscures the physical board.
const openingDuration=5.6;
let opening=null;
function startOpening(){
    if(!board.corners||live?.sample||live?.delay||live?.review)return;
    opening={age:0};
    if(live)updateTrackingLabel();
}
function finishOpening(){
    if(!opening)return;
    opening=null;paused=false;
    if(live){
        // Let auto-exposure settle after the steam clears.
        live.nextRead=performance.now()+750;
        updateTrackingLabel();
    }
}
function advanceOpening(dt){
    const old=opening.age,t=opening.age+=dt;
    if(old<1.28&&t>=1.28)impactSound(500);
    if(t>=openingDuration)finishOpening();
}
function easeRail(t){t=clamp(t);return t*t*(3-2*t)}
function ore(n){const k=Math.sin(n*17.719+61.09)*44353.781;return k-Math.floor(k)}
function metal(x1,y1,x2,y2,...colors){
    const g=ctx.createLinearGradient(x1,y1,x2,y2);
    colors.forEach((col,i)=>g.addColorStop(i/(colors.length-1),col));return g;
}
function bloom(x,y,r,color,alpha=1){
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00');
    ctx.save();ctx.globalAlpha*=alpha;circle([x,y],r,g);ctx.restore();
}
function steamCloud(x,y,r,a){
    if(a<=0||r<=0)return;
    const g=ctx.createRadialGradient(x-r*.22,y-r*.29,0,x,y,r);
    g.addColorStop(0,'#fffef5');g.addColorStop(.48,'#e4f3ffda');
    g.addColorStop(.77,'#a1c8ed90');g.addColorStop(1,'#8aadcf00');
    ctx.save();ctx.globalAlpha*=a;circle([x,y],r,g);ctx.restore();
}
// An original locomotive, seen down the barrel of the boiler. Each assembly
// approaches the eye on a separate plane. The wheels and side rods share
// the same crank angle. The pilot reaches the viewer before the cab does.
function railGiant(t,z){
    const gold=['#bb6020','#ffe174','#fff9c7','#ffc04a','#a64b13'];
    const steel=['#162438','#5a85a7','#c8edff','#406389','#101c32'];
    const dark='#070d19',brass='#ffc559',ivory='#fff4cc';
    const scale=d=>1/(z+d);
    function layer(d,paint){
        ctx.save();
        const s=scale(d);
        ctx.translate((s-1)*24,15+(s-1)*29);
        ctx.scale(s,s);
        paint();
        ctx.restore();
    }
    const crank=t*12+3*t*t;
    layer(.40,()=>{
        // Cab roof, arched glass windows and riveted firebox
        panel(-188,-168,376,290,'#0c182d',20);
        panel(-183,-161,366,252,'#a32920',15);
        for(const side of [-1,1]){
            ctx.save();ctx.scale(side,1);
            panel(94,-144,76,129,metal(101,-144,160,-16,...gold),22);
            panel(99,-139,66,119,dark,19);
            panel(105,-132,54,105,metal(105,-132,109,-27,'#c54816','#ff9b24','#ffef95'),16);
            panel(129,-136,7,112,dark);panel(102,-98,63,7,dark);
            for(let j=0;j<5;j++)circle([176,1+j*19],3,ivory);
            ctx.restore();
        }
        ctx.beginPath();ctx.moveTo(-208,-160);ctx.quadraticCurveTo(0,-254,208,-160);
        ctx.lineTo(199,-150);ctx.quadraticCurveTo(0,-209,-199,-150);ctx.closePath();
        ctx.fillStyle=metal(0,-213,0,-152,'#e8fbff','#5183a8','#102638','#090f1b');ctx.fill();
        ctx.strokeStyle=brass;ctx.lineWidth=5;ctx.stroke();
    });
    layer(.21,()=>{
        for(const s of [-1,1]){
            ctx.save();ctx.scale(s,1);
            panel(99,47,49,125,dark,14);
            panel(106,58,34,110,metal(106,70,140,70,...steel),9);
            for(let j=0;j<6;j++)panel(108,63+((j*17+crank*6)%96),30,3,'#18283b');
            panel(147,40,13,118,'#bc3320',4);
            const y=111+24*Math.sin(crank);
            stroke([[150,y],[179,68]],ivory,8);circle([150,y],9,brass);
            panel(120,-56,62,108,metal(120,0,182,0,...steel),14);
            for(const y of [-48,35])panel(117,y,68,9,brass,3);
            ctx.restore();
        }
        // Flared, brass-banded smokestack
        shape([[-29,-107],[-32,-145],[-56,-184],[-51,-209],[51,-209],[56,-184],[32,-145],[29,-107]],metal(-56,0,56,0,...steel));
        for(const [y,w] of [[-209,58],[-187,57],[-151,37]])
            panel(-w,y,2*w,9,metal(-w,0,w,0,...gold),4);
        panel(-54,-216,108,9,dark,4);
        for(const s of [-1,1]){
            const x=s*88;
            panel(x-20,-120,40,68,metal(x-20,0,x+20,0,...gold),15);
            panel(x-23,-103,46,8,brass,4);
        }
    });
    layer(.085,()=>{
        panel(-184,58,368,34,dark,8);panel(-183,59,366,7,brass,3);
        for(const side of [-1,1]){
            const x=side*153;
            panel(x-8,-87,16,148,metal(x-8,0,x+8,0,...gold),6);
            circle([x,-74],20,dark);circle([x,-74],17,brass);
            circle([x,-74],13,'#ff471d');circle([x,-74],7,'#ffef96');
            bloom(x,-74,34,'#ff5d14',.57);
            stroke([[side*138,58],[side*138,-25],[side*104,-56]],'#c2f6ff',5);
        }
        circle([0,0],121,dark);
        circle([0,0],114,metal(-95,-95,98,108,...gold));
        circle([0,0],103,'#07101e');
        circle([0,0],97,metal(-49,-91,52,95,'#628eb5','#233d59','#0a1223','#304c70'));
        circle([0,0],80,'#87b7d5',3);
        circle([0,0],74,dark,5);
        for(let i=0;i<24;i++){
            const a=i*Math.PI/12,x=89*Math.cos(a),y=89*Math.sin(a);
            circle([x,y],4.8,'#08101b');circle([x-1,y-1],3.1,ivory);
        }
        for(let i=0;i<8;i++){
            ctx.save();ctx.rotate(i*Math.PI/4);
            panel(-6,47,12,27,'#8eacc8',3);panel(-4,52,8,18,'#203554',2);ctx.restore();
        }
    });
    layer(0,()=>{
        circle([0,0],47,dark);circle([0,0],43,metal(-33,-33,35,40,...gold));
        circle([0,0],36,metal(0,-32,0,32,'#ff4821','#9c110c','#4a1118'));
        // Cast-metal No. 7
        shape([[-19,-21],[20,-21],[20,-13],[0,23],[-14,23],[7,-11],[-11,-11],[-12,-5],[-19,-5]],ivory);
        panel(-162,86,324,35,dark,7);
        panel(-157,89,314,23,metal(0,88,0,114,'#ff9360','#e33919','#851011'),5);
        for(const s of [-1,1]){
            for(let i=0;i<3;i++)circle([s*(76+i*23),100],4.2,brass);
            circle([s*143,101],17,dark);circle([s*143,101],13,metal(129*s,0,158*s,0,...steel));
        }
        panel(-33,-149,66,54,dark,15);
        circle([0,-119],34,dark);circle([0,-119],30,metal(-28,-151,23,-88,...gold));
        circle([0,-119],24,'#5c3816');circle([0,-119],21,'#fffbd4');
        bloom(0,-119,66+6*Math.sin(7*t),'#ffb338',.91);
        circle([0,-119],15,'#fffef0');
        const a=.35+.38*easeRail((t-2.35)/1.1);
        ctx.save();ctx.globalAlpha*=a;
        stroke([[-105,-119],[105,-119]],'#ffeb99',2.4);
        stroke([[0,-168],[0,-70]],'#fffbd2',2);ctx.restore();
    });
    layer(-.055,()=>{
        shape([[-124,116],[124,116],[165,176],[0,200],[-165,176]],'#090f1f');
        for(let j=-7;j<=7;j++){
            const x=j*16;
            stroke([[x,117],[j*22,194-Math.abs(j)*3]],j%2?'#ff6842':'#ef321b',8);
        }
        stroke([[-124,115],[-164,176],[0,200],[164,176],[124,115]],brass,6);
        panel(-32,106,64,26,metal(-32,0,32,0,...steel),7);panel(-19,114,38,12,dark,4);
    });
}
// All fractures and debris have deterministic paths so pausing and
// replaying never changes the outline or causes sparks to jump.
function breakThrough(t){
    const tau=Math.PI*2,hit=1.28,dt=t-hit;
    const tear=easeRail((dt+.21)/.56),seal=1-easeRail((t-4.22)/.91);
    const hole=tear*seal,burst=Math.max(0,dt);
    const jag=(i,dr=0)=>{
        const a=tau*i/42,r=(203+ore(i%42+8)*54+dr)*hole;
        return [r*Math.cos(a),r*.92*Math.sin(a)];
    };
    const rim=Array.from({length:42},(_,i)=>jag(i));
    ctx.save();
    ctx.lineJoin='round';ctx.lineCap='round';
    const shake=dt<0?2*easeRail(t):14*Math.exp(-3.8*dt);
    ctx.translate(Math.sin(t*61)*shake,Math.cos(t*47)*shake*.77);
    const a=clamp(t/.19)*seal;
    ctx.globalAlpha=a;
    bloom(0,0,95+147*tear,'#ff7022',.27+.43*tear);
    for(let i=0;i<15;i++){
        const angle=tau*(i+.28*ore(i+47))/15;
        const reach=(230+ore(i+36)*202)*easeRail((t-.19-.47*ore(i+5))/.95)*seal;
        if(reach<1)continue;
        ctx.save();ctx.rotate(angle);
        const line=[[0,0]];
        for(let s=1;s<=8;s++){
            const x=reach*s/8,y=(ore(i*8+s)-.5)*.14*reach;
            line.push([x,y]);
            if(s===5||s===7){
                const sign=s===5?1:-1;
                stroke([[x,y],[x+.045*reach,y+sign*22],[x+.13*reach,y+sign*31]],'#ffb647',2.4);
            }
        }
        stroke(line,'#220d0b',13);stroke(line,'#ee5016',6);stroke(line,'#ffea93',2.3);
        ctx.restore();
    }
    if(hole>0){
        shape(rim,'#030613');stroke(rim,'#ff540c',12*hole,true);stroke(rim,'#fff190',4*hole,true);
        for(let i=0;i<42;i++){
            const p=jag(i),q=jag(i+1);
            const f=1.08+ore(3*i+7)*.26;
            const tip=[(p[0]+q[0])*.5*f,(p[1]+q[1])*.5*f];
            shape([p,q,tip],i%3?'#703527':'#c26220');
            stroke([p,tip],i%2?'#ffe597':'#ff9c36',2.7);
        }
        // Receding ribs, ties and twin rails give the opening depth.
        ctx.save();ctx.beginPath();rim.forEach(p=>ctx.lineTo(...p));ctx.closePath();ctx.clip();
        for(let i=0;i<8;i++){
            const k=(i/8+t*.46)%1,r=15+215*k*k;
            circle([0,0],r,metal(0,-r,0,r,'#47799c','#14243b','#ff8124'),2+5*k);
            const y=29+190*k*k;
            stroke([[-.8*y,y],[.8*y,y]],'#996144',4+6*k);
        }
        for(const s of [-1,1])stroke([[0,0],[s*151,260]],'#ffecbb',6);
        ctx.restore();
    }
    if(t<1.8){
        const size=7+22*easeRail(t/1.2);
        bloom(0,0,size*3,'#ff8b13',.85);circle([0,0],size,'#fff8c5');
    }
    if(dt>0&&dt<1.65){
        for(let i=0;i<68;i++){
            const angle=tau*ore(i+120),speed=160+ore(i+90)*295;
            const at=u=>[Math.cos(angle)*(116+u*speed),Math.sin(angle)*(116+u*speed)-110*u+133*u*u];
            const u=dt-.15*ore(i);
            if(u<=0)continue;
            ctx.globalAlpha=clamp((1.55-u)*1.4);
            stroke([at(Math.max(0,u-.093)),at(u)],i%3?'#ff7c24':'#ffe462',2+i%3);
            circle(at(u),2+i%3,'#fffcd6');
        }
    }
    ctx.globalAlpha=1;
    if(t>1.11&&t<4.55){
        const rise=clamp((t-1.11)/1.63);
        const z=1.10+3.45*(1-rise)**3-.91*easeRail((t-2.85)/1.67);
        for(let i=0;i<24;i++){
            const f=(t*.72+i/24)%1,x=(i%2?1:-1)*(81+210*f+ore(2*i)*45);
            steamCloud(x,95-275*f+ore(i)*85,42+83*f,.79*Math.sin(Math.PI*f)*tear);
        }
        ctx.save();
        ctx.globalAlpha=easeRail((t-1.11)/.30)*(1-easeRail((t-4.02)/.50));
        ctx.rotate(-.13*(1-rise)+.012*Math.sin(t*10));
        railGiant(t,z);
        ctx.restore();
        for(const s of [-1,1])for(let i=0;i<8;i++){
            const u=(i/8+t*.99)%1;
            steamCloud(s*((129+193*u)/z),73/z-54*u+24*Math.sin(i),24+57*u,.87*Math.sin(u*Math.PI)*tear);
        }
    }
    // Spinning shards follow separate ballistic arcs in front of the pilot.
    for(let i=0;i<29;i++){
        const u=dt-ore(i+15)*.21;
        if(u<0||u>1.53)continue;
        const angle=tau*i/29,q=146+(182+192*ore(i))*u;
        ctx.save();ctx.translate(q*Math.cos(angle),q*Math.sin(angle)-130*u+185*u*u);
        ctx.rotate(angle+u*(i%2?1:-1)*(3+ore(i)*5));
        const r=8+ore(i+23)*16;
        ctx.scale(r*(.28+Math.abs(Math.cos(u*6+i))),r);
        ctx.globalAlpha=clamp((1.45-u)*2);
        shape([[-1,-.6],[.8,-1],[.58,.4],[-.37,1]],i%2?'#d47225':'#487596');
        shape([[-1,-.6],[.8,-1],[-.2,.16]],'#ffe193');
        stroke([[-1,-.6],[-.37,1],[.58,.4]],'#251423',.18);
        ctx.restore();
    }
    if(burst<.33&&dt>0)bloom(0,0,315,'#ffe594',.83*(1-burst/.33));
    if(t>3.85){
        const f=easeRail((t-3.85)/.61);
        for(let i=0;i<24;i++){
            const angle=tau*i/24,r=ore(i)*388;
            const drift=(t-4.35)*170;
            steamCloud(Math.cos(angle)*(r+drift),Math.sin(angle)*r*.72-drift,100+ore(i+24)*134,
                .73*f*(1-easeRail((t-4.47)/1.03)));
        }
    }
    ctx.restore();
}
function openingFrame(){
    const t=opening.age;
    // Clip exactly to the four projector corners. A single perspective
    // tangent is sufficient at the center; the surrounding cracks fall away.
    ctx.save();ctx.beginPath();board.corners.forEach(p=>ctx.lineTo(...p));ctx.closePath();ctx.clip();
    const fade=easeRail((t-4.56)/1.04);
    const light=readingMap()?readability.fill/100:0;
    ctx.fillStyle=lampTint(light*(.22+.78*fade));ctx.fillRect(0,0,W,H);
    boardFrame(ctx,500,330);
    breakThrough(t);
    ctx.restore();
}

function draw(){
    ctx.fillStyle='black';
    ctx.fillRect(0,0,W,H);
    if(opening)return openingFrame();
    if(mode==='follow')return followFrame();
    if(mode==='capture'){
        if(light)circle(light,23,'#fff');
        return;
    }
    if(mode==='review')return review();
    if(mode==='grid') return photoGrid();
    if(mode==='align') return guides();
    if(mode==='desk'){
        for(let x=32;x<W;x+=80) for(let y=32;y<H;y+=80) circle([x,y],2.2,'#626366');
        const corners=board.corners||[[32,32],[W-32,32],[W-32,H-32],[32,H-32]];
        corners.forEach(([x,y],i)=>stroke([[x+(i===0||i===3?34:-34),y],[x,y],[x,y+(i<2?34:-34)]],'#fff',6));
    }
    if(mode==='trace'){
        if(board.corners)stroke(board.corners,'#888',2,true);
        board.routes.forEach((r,i)=>{
            if(!editing || i!==selected)rail(paths[i],palette[r.color]+'70',false);
        });
        rail(draftPath,palette[color],false);
        draft.forEach((p,i)=>circle(mapping(p),i===active?8:5,i===active?'#fff':palette[color]));
        if(cursor&&!drag)cross(cursor);
        return;
    }
    const isDemo=!board.routes.length;
    if(mode==='desk') paths.forEach((p,i)=>rail(p,palette[board.routes[i]?.color??color],isDemo));
    if(board.corners){
        ctx.save();
        ctx.beginPath();
        board.corners.forEach(([x,y])=>ctx.lineTo(x,y));
        ctx.closePath();ctx.clip();
    }
    if(mode==='show'){beginBoard();drawSea(time);drawStationLights()}
    if(mode==='show'&&showGuides){
        if(board.corners)stroke(board.corners,'white',4,true);
        paths.forEach((path,i)=>stroke(path.samples.map(s=>[s.x,s.y]),palette[board.routes[i]?.color??color],2));
    }
    (isDemo?paths:motionPaths).forEach((p,i)=>train(p,i,time,isDemo));
    if(mode==='show')balanceBoard();
    if(board.corners)ctx.restore();
}
let last=performance.now();
function tick(now){
    if(opening){
        if(!paused&&!document.hidden)advanceOpening(Math.min(.1,Math.max(0,(now-last)/1000)));
        draw();
        if(speaker)mixBoard();
        last=now;requestAnimationFrame(tick);return;
    }
    if(mode==='follow')followTick(now);
    if(mode==='follow'||(!paused&&(mode==='desk'||mode==='show'))){
        if(!paused&&!live?.review&&!live?.delay&&!live?.sample&&!document.hidden){
            const dt=Math.max(0,Math.min(.1,(now-last)/1000))*board.speed;
            time+=dt;
            if(mode==='follow'&&live){
                dispatch(live.pairs,dt);
                moveDucks(live,dt);
                updateTrackingLabel();
            }
        }
        draw();
    }
    if(speaker)mixBoard();
    last=now;
    requestAnimationFrame(tick);
}
function sync(){
    $('summary').textContent=board.routes.length?
        board.routes.length+(board.routes.length===1?' route':' routes'):'Demo route';
    $('manage').hidden=!board.routes.length&&!removed;
    $('restore').hidden=!removed;
    for(const id of ['routes','edit','remove']) $(id).hidden=!board.routes.length;
    $('routes').replaceChildren(...board.routes.map((r,i)=>new Option((r.name||'Route '+(i+1))+' · '+names[r.color],i)));
    $('routes').selectedIndex=selected;
    for(const key of ['speed','size']){
        $(key).value=board[key];
        $(key+'Text').value=board[key].toFixed(2)+'×';
    }
    $('style').value=board.view==='overhead'?'overhead':'steam';
    $('pause').innerHTML=paused?'▶ &nbsp; Play':'❚❚ &nbsp; Pause';
    [...$('colors').children].forEach((el,i)=>el.setAttribute('aria-pressed',String(i===color)));
    $('align').classList.toggle('primary',!board.corners);
    $('show').classList.remove('primary');
    $('trace').classList.toggle('primary',!!board.corners&&!board.routes.length);
    $('webcam').disabled=!board.corners;
    $('follow').disabled=$('crashDemo').disabled=!board.corners;
    $('follow').classList.toggle('primary',!!board.corners);
    $('help').textContent=board.corners?'I replays or skips the train intro. In Follow pieces, H toggles piece lights, Q previews ducks and C toggles crashes. G shows controls. Esc exits.':'Fit the markers to the four board corners, then trace a printed route in fullscreen.';
    draw();
}
function hint(extra=''){
    let text='';
    if(mode==='align')text='Select 1–4 and click a corner  ·  Arrows nudge  ·  Enter saves  ·  Esc cancels';
    if(mode==='trace')text='Click to add  ·  Drag to adjust  ·  Backspace removes  ·  C changes color  ·  Enter runs  ·  Esc cancels';
    if(mode==='review')text='Frozen webcam view  ·  Match corners 1–4 to the board  ·  Enter applies  ·  Esc cancels';
    $('hint').textContent=extra||text;
    $('hint').style.bottom=movingHint?'auto':'1%';
    $('hint').style.top=movingHint?'1%':'auto';
}
function exit(){
    opening=null;
    quietBoard();
    if(live){
        if(live.demo){
            crashMode=live.previousMode;crashCount=live.previousCount;
            touching.clear();signalNotice=0;
        }else parkedFleet=live.pairs.map(pair=>pair.run);
        live=null;
        $('screen').style.cursor='';
        canvas.setAttribute('aria-label','Train preview and board alignment surface');
    }
    if(stream||camera.srcObject)stopCamera();
    reference=null;
    reviewCorners=null;
    toProjector=null;
    if(mode==='trace')color=board.routes[selected]?.color??color;
    mode='desk';
    document.body.classList.remove('live');
    cursor=null;
    drag=false;
    if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    hint();sync();
}
function enter(next){
    stationLights.clear();passing.clear();
    mode=next;
    if(next==='show'||(next==='capture'&&followRequested))enableBoardAudio();
    else if(next!=='follow')quietBoard();
    cursor=null;drag=false;active=0;movingHint=false;
    $('message').textContent='';
    if(mode==='review')anchors=copy(reviewCorners);
    if(mode==='align')anchors=copy(board.corners||initialCorners);
    if(mode==='trace'){
        if(editing)color=board.routes[selected].color;
        draft=editing?copy(board.routes[selected].points):[];
        draftPath=curve(draft,mapping);
    }
    if(mode==='show')stopCamera();
    if(mode==='show'||mode==='follow'){paused=false;showGuides=false}
    if(mode==='show'||(mode==='follow'&&live?.demo))startOpening();
    document.body.classList.add('live');
    document.activeElement?.blur();
    hint();draw();
    if(!document.fullscreenElement){
        const failed=()=>{exit();$('message').textContent='Open this file in Chrome and allow fullscreen to project.'};
        if(!$('screen').requestFullscreen)return failed();
        $('screen').requestFullscreen().catch(failed);
    }
}
document.addEventListener('fullscreenchange',()=>{
    if(!document.fullscreenElement && mode!=='desk') exit();
    else draw();
});
$('grid').onclick=()=>enter('grid');
$('align').onclick=()=>enter('align');
$('trace').onclick=()=>{editing=false;enter('trace')};
$('edit').onclick=()=>{editing=true;enter('trace')};
$('show').onclick=()=>enter('show');
function setView(view){
    board.view=view;
    $('style').value=view;
    persist();
    draw();
}
$('style').onchange=()=>setView($('style').value);
$('pause').onclick=()=>{paused=!paused;sync()};
$('routes').onchange=()=>{
    selected=$('routes').selectedIndex;
    color=board.routes[selected].color;
    sync();
};
$('remove').onclick=()=>{
    removed={route:board.routes.splice(selected,1)[0],index:selected};
    selected=Math.max(0,selected-1);
    color=board.routes[selected]?.color??color;
    rebuild();persist();sync();
};
$('restore').onclick=()=>{
    selected=removed.index;
    board.routes.splice(selected,0,removed.route);
    color=removed.route.color;
    removed=null;
    rebuild();persist();sync();
};
palette.forEach((ink,i)=>{
    const btn=document.createElement('button');
    btn.style.setProperty('--paint',ink);
    btn.setAttribute('aria-label',names[i]);
    btn.title=names[i];
    btn.onclick=()=>{
        color=i;
        if(board.routes[selected])board.routes[selected].color=i;
        persist();sync();
    };
    $('colors').append(btn);
});
for(const key of ['speed','size']) $(key).oninput=()=>{
    board[key]=Number($(key).value);
    $(key+'Text').value=board[key].toFixed(2)+'×';
    persist();draw();
};
$('save').onclick=()=>{
    const a=document.createElement('a');
    a.download='Railbeam-board.json';
    a.href=URL.createObjectURL(new Blob([JSON.stringify(board)],{type:'application/json'}));
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
};
$('load').onclick=()=>$('file').click();
$('file').onchange=async()=>{
    const f=$('file').files[0];
    if(!f)return;
    try{
        if(f.size>16*1024*1024)throw Error('Setup is too large');
        readBoard(JSON.parse(await f.text()));
        persist();sync();
        $('message').textContent='Setup loaded.';
    }catch{$('message').textContent='Choose a valid Railbeam board JSON file.'}
    $('file').value='';
};
function pointer(event){
    const rect=canvas.getBoundingClientRect();
    return [clamp((event.clientX-rect.left)/rect.width)*W,clamp((event.clientY-rect.top)/rect.height)*H];
}
function movePoint(p){
    if(cornerMode())anchors[active]=p;
    else if(mode==='trace' && draft.length){
        const uv=inverse(p);
        if(uv.every(Number.isFinite))draft[active]=uv.map(v=>clamp(v));
        draftPath=curve(draft,mapping);
    }
    draw();
}
canvas.onpointerdown=e=>{
    if(mode==='follow'&&live.review&&e.button===0)return correctPiece(pointer(e));
    if((!cornerMode()&&mode!=='trace')||e.button!==0)return;
    const p=pointer(e);
    cursor=p;
    const pts=cornerMode()?anchors:draft.map(mapping);
    let nearest=Infinity,index=-1;
    pts.forEach((q,i)=>{
        const d=distance(p,q);
        if(d<nearest){nearest=d;index=i}
    });
    if(nearest<(cornerMode()?30:e.pointerType==='touch'?25:12))active=index;
    else if(mode==='trace'){
        const uv=inverse(p);
        if(!validPoint(uv))return hint('Click inside the board outline. Esc returns to setup.');
        if(draft.length>=1000)return hint('Press Enter to save this route.');
        draft.push(uv);
        active=draft.length-1;
        draftPath=curve(draft,mapping);
    }else{
        anchors[active]=p;
    }
    hint();
    drag=true;
    canvas.setPointerCapture(e.pointerId);
    draw();
};
canvas.onpointermove=e=>{
    if(!cornerMode()&&mode!=='trace')return;
    cursor=pointer(e);
    if(cursor[1]>H-100&&!movingHint){movingHint=true;hint()}
    if(cursor[1]<100&&movingHint){movingHint=false;hint()}
    if(drag) movePoint(cursor);
    else draw();
};
canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=()=>{drag=false};
function commit(){
    if(cornerMode()){
        if(!validCorners(anchors))return hint('Keep the corners in clockwise order, starting at the upper left.');
        const result=mode==='review'?anchors.map(toProjector):copy(anchors);
        if(!validCorners(result))return hint('All corners must fit inside the projected image. Esc cancels.');
        board.corners=result;
        rebuild();persist();exit();
        $('message').textContent='Corners saved. Project trains to check the fit.';
    }else if(mode==='trace'){
        if(draft.length<2||draftPath.len<8)return hint('Add two or more points along a printed route.');
        if(!editing&&board.routes.length>=250)return hint('Remove a route before adding another.');
        if(!editing)selected=board.routes.length;
        board.routes[selected]={...board.routes[selected],points:copy(draft),color};
        time=0;
        rebuild();persist();enter('show');
    }
}
window.addEventListener('keydown',e=>{
    if(mode==='desk'||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='Escape')return exit();
    if((mode==='follow'||mode==='show')&&soundKey(e))return;
    if((mode==='show'||mode==='follow')&&!live?.review){
        const k=e.key.toLowerCase();
        if(k==='i'){
            if(!e.repeat){
                if(opening)finishOpening();
                else{paused=false;startOpening()}
                draw();
            }
            return;
        }
        if(opening){
            if(e.code==='Space'){if(!e.repeat){e.preventDefault();paused=!paused}return}
            if(k==='enter'){finishOpening();return}
            if(!['d','g','c','v','r','t','q','h','e'].includes(k))return;
            finishOpening();
        }
    }
    if(mode==='follow')return followKey(e);
    if(e.key==='Enter'){e.preventDefault();commit();return}
    if(mode==='show'){
        if(adjustProjection(e))return;
        if(!e.repeat&&effectsKey(e.key.toLowerCase()))return;
        if(e.key.toLowerCase()==='o'&&!e.repeat)toggleWater();
        if(e.key.toLowerCase()==='v'&&!e.repeat)setView(board.view==='overhead'?'steam':'overhead');
        if(e.key.toLowerCase()==='g'){showGuides=!showGuides;draw()}
        if(e.code==='Space'){e.preventDefault();paused=!paused}
        if(e.key.toLowerCase()==='t'){editing=false;enter('trace')}
        return;
    }
    if(mode==='grid'||mode==='capture')return;
    if(cornerMode() && /^[1-4]$/.test(e.key)){
        active=Number(e.key)-1;
        cursor=null;draw();
    }
    if(mode==='trace'){
        if(e.key.toLowerCase()==='c'){
            color=(color+1)%palette.length;draw();
        }
        if(e.key==='Backspace'||e.key==='Delete'){
            e.preventDefault();
            draft.splice(active,1);
            active=Math.max(0,draft.length-1);
            draftPath=curve(draft,mapping);
            hint();draw();
        }
    }
    const delta={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if(!delta)return;
    e.preventDefault();
    if(mode==='trace'&&!draft.length)return;
    const p=cornerMode()?anchors[active]:mapping(draft[active]);
    cursor=null;
    movePoint(p.map((v,i)=>clamp(v+delta[i]*(e.shiftKey?10:1),i?H:W)));
});
// The camera stays local. Frames and sampled colors stay in memory.
const camera=$('cameraPreview');
const cameraDialog=$('cameraDialog');
let stream=null, requestId=0, reference=null, toProjector=null, light=null;
let cameraMarks=[], reviewCorners=null;
let manualCorners=null;
function resetCameraCorners(){
    manualCorners=null;
    camera.style.cursor='';
    $('pickCorners').hidden=!followRequested;
    $('pickCorners').disabled=true;
    $('pickCorners').textContent='Pick camera corners';
}
function stopCamera(){
    resetCameraCorners();
    requestId++;
    const tracks=new Set([...(stream?.getTracks()||[]),...(camera.srcObject?.getTracks()||[])]);
    for(const track of tracks)track.stop();
    stream=null;
    camera.srcObject=null;
    $('capture').disabled=true;
}
async function openCamera(deviceId){
    stopCamera();
    const id=requestId;
    $('cameraNote').textContent='Waiting for camera access…';
    try{
        const constraints={width:{ideal:1920},height:{ideal:1080}};
        if(deviceId)constraints.deviceId={exact:deviceId};
        const input=await navigator.mediaDevices.getUserMedia({video:constraints,audio:false});
        if(id!==requestId){
            input.getTracks().forEach(track=>track.stop());
            return;
        }
        stream=input;
        camera.srcObject=stream;
        await camera.play();
        if(id!==requestId)return;
        const devices=await navigator.mediaDevices.enumerateDevices();
        if(id!==requestId)return;
        const available=devices.filter(d=>d.kind==='videoinput');
        $('devices').replaceChildren(...available.map((d,i)=>new Option(d.label||'Camera '+(i+1),d.deviceId)));
        $('devices').value=stream.getVideoTracks()[0].getSettings().deviceId;
        $('devices').hidden=available.length<2;
        $('cameraNote').textContent='Keep all four corners in view. Hold the camera still while four light spots appear in sequence.';
        $('capture').disabled=false;
        $('pickCorners').disabled=false;
    }catch(error){
        if(id!==requestId)return;
        stopCamera();
        $('cameraNote').textContent=error.name==='NotAllowedError'?'Allow camera access for this file in Chrome, then reopen Webcam check.':'Camera unavailable. Check the connection or use Align corners.';
    }
}
function cameraSetup(follow){
    followRequested=follow;
    $('cameraTitle').textContent=follow?'Follow pieces':'Webcam check';
    $('capture').textContent=follow?'Start tracking':'Check alignment';
    $('privacy').textContent=follow?
        'Camera stays on locally while tracking. Move a piece, then lift your hand. Press C to switch between signals and crash mode. R rescans in place. With all train tokens removed, E learns the empty tracks. D checks positions. O toggles the ocean, S ships and L city lights. A mutes audio. Esc stops the camera.':
        'The camera turns off after the alignment check. Frames stay in memory on this device.';
    cameraDialog.showModal();
    openCamera();
}
$('webcam').onclick=()=>cameraSetup(false);
$('follow').onclick=()=>cameraSetup(true);
$('devices').onchange=()=>openCamera($('devices').value);
$('cancelCamera').onclick=()=>cameraDialog.close();
cameraDialog.onclose=()=>{if(mode!=='capture'&&mode!=='follow')stopCamera()};
window.addEventListener('pagehide',stopCamera);
function snapshot(){
    const frame=document.createElement('canvas');
    frame.width=W;frame.height=H;
    const context=frame.getContext('2d',{willReadFrequently:true});
    const scale=Math.min(W/camera.videoWidth,H/camera.videoHeight);
    const w=camera.videoWidth*scale,h=camera.videoHeight*scale;
    context.drawImage(camera,(W-w)/2,(H-h)/2,w,h);
    return context;
}
// Identify the largest concentrated brightness increase and reject broad changes.
function findLight(dark,lit,width,height,after=null){
    const tile=16, cols=Math.ceil(width/tile), rows=Math.ceil(height/tile);
    const scores=new Float32Array(cols*rows);
    const points=[];
    for(let y=0;y<height;y+=2)for(let x=0;x<width;x+=2){
        const k=(y*width+x)*4;
        const base=dark[k]+dark[k+1]+dark[k+2];
        const unlit=after?Math.max(base,after[k]+after[k+1]+after[k+2]):base;
        const gain=(lit[k]+lit[k+1]+lit[k+2]-unlit)/3-30;
        if(gain<=0)continue;
        scores[Math.floor(y/tile)*cols+Math.floor(x/tile)]+=gain;
        points.push([x,y,gain]);
    }
    if(points.length>width*height*.01)throw Error('The view changed during capture. Keep the camera still and try again.');
    let best=0,cx=0,cy=0;
    for(let j=1;j<rows-1;j++)for(let i=1;i<cols-1;i++){
        let sum=0;
        for(let y=j-1;y<=j+1;y++)for(let x=i-1;x<=i+1;x++)sum+=scores[y*cols+x];
        if(sum>best){best=sum;cx=(i+.5)*tile;cy=(j+.5)*tile}
    }
    if(best<600)throw Error('A projected spot was too faint. Check the camera angle, dim the room, or use Align corners.');
    for(const radius of [65,48]){
        let sx=0,sy=0,total=0;
        for(const [x,y,gain] of points){
            if((x-cx)**2+(y-cy)**2>radius*radius)continue;
            sx+=x*gain;sy+=y*gain;total+=gain;
        }
        if(!total)throw Error('The camera lost a marker. Retry with all four corners visible.');
        cx=sx/total;cy=sy/total;
    }
    return [cx,cy];
}
async function measureCamera(attempt=0){
    const id=requestId;
    const wait=async ms=>{
        await new Promise(resolve=>setTimeout(resolve,ms));
        if(requestId!==id||mode!=='capture'||!stream)throw Error('Camera check cancelled.');
    };
    const targets=[[.1,.12],[.9,.12],[.9,.88],[.1,.88]].map(mapping);
    try{
        await wait(1500);
        if(document.fullscreenElement!==$('screen'))throw Error('Fullscreen is required for the camera check.');
        const detected=[];
        // Search the full frame so a new camera can start anywhere.

        for(const target of targets){
            light=null;draw();
            await wait(attempt?650:400);
            const base=snapshot();
            const dark=base.getImageData(0,0,W,H).data;
            light=target;draw();
            await wait(attempt?760:560);
            const bright=snapshot().getImageData(0,0,W,H).data;
            light=null;draw();
            await wait(420);
            const after=snapshot().getImageData(0,0,W,H).data;
            detected.push(findLight(dark,bright,W,H,after));
            reference=base.canvas;
        }
        if(!validCorners(detected))throw Error('Could not locate all four spots. Keep all board edges visible and try again.');
        const toCamera=transform(targets,detected);
        const points=board.corners.map(toCamera);
        if(!validCorners(points))throw Error('The board extends beyond the camera view. Move the camera farther back and retry.');
        if(followRequested){
            light=null;draw();
            await wait(720);
            startFollowing(points);
            return;
        }
        toProjector=transform(detected,targets);
        cameraMarks=detected;
        reviewCorners=points;
        stopCamera();
        enter('review');
    }catch(error){
        if(id!==requestId)return;
        if(attempt===0 && stream && mode==='capture' && document.fullscreenElement===$('screen')){
            light=null;draw();
            return measureCamera(1);
        }
        exit();
        $('message').textContent=error.message;
    }
}
// Select the camera crop directly if a player blocks the projection dots.
// This never modifies the projector-to-table mapping.
$('pickCorners').onclick=()=>{
    manualCorners=[];
    camera.style.cursor='crosshair';
    $('pickCorners').textContent='Start over';
    $('capture').disabled=true;
    $('cameraNote').textContent='Click the top left corner of the board in the camera preview.';
};
camera.onclick=e=>{
    if(!manualCorners||manualCorners.length===4||!stream)return;
    const rect=camera.getBoundingClientRect(),vw=camera.videoWidth,vh=camera.videoHeight;
    const fit=Math.min(rect.width/vw,rect.height/vh),scale=Math.min(W/vw,H/vh)/fit;
    const dx=e.clientX-rect.left-rect.width/2,dy=e.clientY-rect.top-rect.height/2;
    if(Math.abs(dx)>vw*fit/2||Math.abs(dy)>vh*fit/2)return;
    manualCorners.push([W/2+dx*scale,H/2+dy*scale]);
    const n=manualCorners.length;
    if(n<4){
        $('cameraNote').textContent='Click the '+['','top right','bottom right','bottom left'][n]+' corner of the board.';
    }else if(validCorners(manualCorners)){
        camera.style.cursor='';
        $('cameraNote').textContent='Four corners selected. Start tracking with this camera view.';
        $('capture').disabled=false;
    }else{
        manualCorners=[];
        $('cameraNote').textContent='Corners crossed. Start at the top left and click clockwise.';
    }
};
$('capture').onclick=()=>{
    if(!stream||!camera.videoWidth)return;
    light=null;
    enter('capture');
    cameraDialog.close();
    if(followRequested&&validCorners(manualCorners)){
        const id=requestId,points=manualCorners;
        setTimeout(()=>{
            if(id===requestId&&mode==='capture'&&stream)startFollowing(points);
        },1100);
    }else measureCamera();
};
function review(){
    ctx.drawImage(reference,0,0);
    cameraMarks.forEach(p=>circle(p,7,'#50fafa',2));
    if(validCorners(anchors)){
        const project=transform(unit,anchors);
        for(const r of board.routes){
            const pts=curve(r.points,project).samples.map(s=>[s.x,s.y]);
            stroke(pts,'#000a',5);
            stroke(pts,palette[r.color],2.2);
        }
    }
    stroke(anchors,validCorners(anchors)?'#fff':'#ff6060',3,true);
    anchors.forEach((p,i)=>{
        const ink=i===active?palette[0]:palette[1];
        circle(p,15,'black',5);circle(p,15,ink,3);
        cross(p,ink,22);
        ctx.font='bold 25px system-ui';
        ctx.fillText(String(i+1),p[0]+16,p[1]-14);
    });
    if(cursor&&!drag)cross(cursor);
}

// Work in the flat board plane, so the camera angle never changes route costs.
const tracks=connections.map(([a,b,...via])=>{
    const shape=curve([stations[a].uv,...via,stations[b].uv],boardUnits);
    return {a,b,...shape};
});
function nearestTrack(p){
    const nearest=stations.map((s,i)=>({city:i,point:boardUnits(s.uv),label:s.name}))
        .reduce((a,b)=>distance(a.point,p)<distance(b.point,p)?a:b);
    if(distance(nearest.point,p)<32)return nearest;
    let best={error:Infinity};
    for(const track of tracks){
        for(let i=1;i<track.samples.length;i++){
            const u=track.samples[i-1],v=track.samples[i];
            const dx=v.x-u.x,dy=v.y-u.y;
            const t=clamp(((p[0]-u.x)*dx+(p[1]-u.y)*dy)/(dx*dx+dy*dy||1));
            const q=[u.x+t*dx,u.y+t*dy];
            const error=distance(p,q);
            if(error<best.error){
                best={point:q,track,along:u.len+t*(v.len-u.len),error,
                    label:stations[track.a].name+' / '+stations[track.b].name};
            }
        }
    }
    return best;
}
function itinerary(start,finish){
    const stops=[start,finish];
    const ids=stops.map((stop,i)=>stop.city??stations.length+i);
    if(ids[0]===ids[1])return null;
    const graph=Array.from({length:stations.length+2},()=>[]);
    for(const edge of tracks){
        const cuts=[{id:edge.a,at:0},{id:edge.b,at:edge.len}];
        stops.forEach((stop,i)=>{
            if(stop.track===edge)cuts.push({id:ids[i],at:stop.along});
        });
        cuts.sort((a,b)=>a.at-b.at);
        for(let i=1;i<cuts.length;i++){
            const left=cuts[i-1],right=cuts[i];
            const len=right.at-left.at;
            graph[left.id].push({to:right.id,edge,from:left.at,until:right.at,len});
            graph[right.id].push({to:left.id,edge,from:right.at,until:left.at,len});
        }
    }
    const costs=graph.map(()=>Infinity),previous=[],visited=new Set();
    costs[ids[0]]=0;
    while(true){
        let next=-1;
        for(let i=0;i<costs.length;i++){
            if(!visited.has(i)&&costs[i]<(costs[next]??Infinity))next=i;
        }
        if(next<0)return null;
        if(next===ids[1])break;
        visited.add(next);
        for(const part of graph[next]){
            const cost=costs[next]+part.len;
            if(cost>=costs[part.to])continue;
            costs[part.to]=cost;
            previous[part.to]={node:next,part};
        }
    }
    const parts=[];
    for(let n=ids[1];n!==ids[0];n=previous[n].node)parts.unshift(previous[n].part);
    const samples=[];
    let len=0;
    function add([x,y]){
        const last=samples.at(-1);
        if(last){
            const gap=Math.hypot(x-last.x,y-last.y);
            if(gap<.0001)return;
            len+=gap;
        }
        samples.push({x,y,len});
    }
    for(const {edge,from,until} of parts){
        add(position(edge,from));
        const mid=edge.samples.filter(s=>s.len>Math.min(from,until)&&s.len<Math.max(from,until));
        if(from>until)mid.reverse();
        for(const s of mid)add([s.x,s.y]);
        add(position(edge,until));
    }
    return len>=4?{samples,len,parts}:null;
}

// Detection is in physical track units, independent of the projection angle.
// Build only the intervals covered by the visible engine and its coaches.
let crashMode=false,crashCount=0,signalNotice=0;
const touching=new Set();
function footprint(pair){
    const r=pair.run,len=pair.route.len,side=board.view!=='overhead';
    const scale=Math.min((side?1.08:36)*board.size,len*(side?1/110:.45))*(readingMap()?.82:1);
    const nose=(side?30:.46)*scale;
    let tail=nose;
    const behind=r.path?r.head-r.path.samples[0].len:0;
    const coaches=side?Number(len>=162*scale)+Number(len>=235*scale):
        Math.min(2,Math.max(0,Math.floor(len/scale*.75)-1));
    if(r.wait<1.22)for(let i=0;i<coaches;i++){
        const offset=(side?60+50*i:1+i)*scale;
        if(behind>=offset+(side?5:.12)*scale)tail=offset+(side?20:.46)*scale;
    }
    const spans=[],nodes=new Set();
    function cover(edge,start,end){
        const lo=Math.max(0,Math.min(start,end)),hi=Math.min(edge.len,Math.max(start,end));
        if(hi<lo)return;
        spans.push({edge,lo,hi});
        if(lo<3)nodes.add(edge.a);
        if(hi>edge.len-3)nodes.add(edge.b);
    }
    if(r.section){
        const {edge,from,until}=r.section,dir=Math.sign(until-from);
        cover(edge,from+dir*Math.max(0,r.progress-tail),from+dir*(r.progress+nose));
    }else if(r.place.city!=null)nodes.add(r.place.city);
    else if(r.place.track)cover(r.place.track,r.place.along-nose,r.place.along+nose);
    for(const h of r.history){
        const left=tail-(r.head-h.end);
        if(left>0)cover(h.edge,h.at,h.at-h.dir*Math.min(left,h.len));
    }
    return {spans,nodes};
}
function contact(a,b){
    for(const x of a.spans)for(const y of b.spans){
        if(x.edge!==y.edge)continue;
        const lo=Math.max(x.lo,y.lo),hi=Math.min(x.hi,y.hi);
        if(lo<=hi)return {point:position(x.edge,(lo+hi)/2),edge:x.edge};
    }
    for(const city of a.nodes)if(b.nodes.has(city))return {point:boardUnits(stations[city].uv)};
}
function detectCrashes(pairs){
    const fleet=pairs.filter(p=>p.route&&p.run&&!p.run.parked);
    const bodies=fleet.map(footprint);
    for(let i=0;i<fleet.length;i++)for(let j=i+1;j<fleet.length;j++){
        const a=fleet[i],b=fleet[j],x=a.run,y=b.run;
        const id=a.colorIndex*10+b.colorIndex;
        const hit=contact(bodies[i],bodies[j]);
        if(!hit){touching.delete(id);continue}
        if(touching.has(id)||x.wreck||y.wreck||(!x.speed&&!y.speed))continue;
        touching.add(id);
        const headOn=hit.edge&&x.section?.edge===hit.edge&&y.section?.edge===hit.edge&&
            (x.section.until-x.section.from)*(y.section.until-y.section.from)<0;
        // A following engine restarts second. Opposing engines turn back.
        const ahead=hit.edge&&x.section?.edge===hit.edge&&
            (y.section?.edge!==hit.edge||distance(enginePoint(x),hit.point)<distance(enginePoint(y),hit.point));
        const event={point:hit.point,age:0};
        for(const r of [x,y]){
            r.wreck={event,sign:r===x?1:-1,reverse:!!headOn,delay:(ahead?r===x:r===y)?.85:0};
            r.speed=0;
        }
        crashCount++;
        impactSound(hit.point[0]);
    }
}
function clearWreck(r){
    const {reverse}=r.wreck;
    r.wreck=null;
    if(!reverse||!r.section||r.progress<.01)return;
    // Rebuild the return trip at the exact impact coordinate. Current ends
    // may have changed while the scene was stopped for a piece rescan.
    const {edge,from,until}=r.section;
    const at=from+Math.sign(until-from)*r.progress;
    r.place={track:edge,along:at,point:position(edge,at)};
    r.section=r.request=r.path=null;
    r.history=[];r.progress=0;r.wait=0;r.goal=1-r.goal;
    selectSection(r);
}
function tickWrecks(active,dt){
    const events=new Set(active.map(r=>r.wreck?.event).filter(Boolean));
    for(const event of events)event.age+=dt;
    for(const r of active)if(r.wreck&&r.wreck.event.age>=2.35+r.wreck.delay)clearWreck(r);
}
function crumple(r,index){
    if(!r?.wreck)return;
    const {event,sign}=r.wreck,t=Math.max(0,event.age-.065*index);
    const kick=clamp(t/.15),settle=clamp((2.28-t-.065*index)/.55);
    const k=kick*settle,side=index%2?-sign:sign;
    const bounce=Math.abs(Math.sin(11*t))*Math.exp(-3.6*t);
    ctx.translate((-10+index*4)*k,side*10*k-26*bounce);
    ctx.rotate(side*(.45*k+.32*bounce));
}
function drawWrecks(pairs){
    const events=new Set(pairs.map(p=>p.run?.wreck?.event).filter(Boolean));
    for(const {point,age:t} of events){
        if(t>=2.3)continue;
        ctx.save();boardFrame(ctx,...point);
        const scale=Math.max(.64,Math.min(board.size,1.3));
        ctx.scale(scale,scale);
        // A short, local impact flare followed by ballistic sparks and steam.
        if(t<.42){
            const k=t/.42;
            const glow=ctx.createRadialGradient(0,-6,0,0,-6,52);
            glow.addColorStop(0,'#ffffff');glow.addColorStop(.28,'#ffed8d');
            glow.addColorStop(.59,'#ff6500bc');glow.addColorStop(1,'#ff390000');
            ctx.globalAlpha=(1-k)**2;circle([0,-6],52,glow);
            ctx.globalAlpha=1-k;circle([0,-6],9+49*k,'#fff4ae',4*(1-k));
        }
        for(let i=0;i<27;i++){
            const a=i*2.39996,s=58+(i*37)%103;
            const life=.44+(i*19%47)/100;
            if(t>=life)continue;
            const xy=u=>[s*Math.cos(a)*u,-5+(s*Math.sin(a)-52)*u+139*u*u];
            ctx.globalAlpha=clamp((life-t)*3);
            stroke([xy(Math.max(0,t-.082)),xy(t)],i%3?'#ff932e':'#fff4be',2.6);
            circle(xy(t),1.9,'#fffad7');
        }
        for(let i=0;i<10;i++){
            const u=(t-.06*i)/1.74;
            if(u<=0||u>=1)continue;
            const x=(i%2?1:-1)*(6+2*i)*Math.sqrt(u)+13*u,y=-12-85*u;
            const radius=7+21*u;
            const vapor=ctx.createRadialGradient(x,y,0,x,y,radius);
            vapor.addColorStop(0,'#fff7e7');vapor.addColorStop(1,'#fff8f000');
            ctx.globalAlpha=.72*clamp(u*7)*(1-u);
            circle([x,y],radius,vapor);
        }
        ctx.restore();
    }
}
function impactSound(x){
    const s=speaker;
    if(!s?.ready||!s.impact||!audibleScene())return;
    const now=s.c.currentTime;
    if(now-(s.lastImpact??-1)<.25)return;
    s.lastImpact=now;
    const note=s.c.createBufferSource(),gain=s.c.createGain(),pan=s.c.createStereoPanner();
    note.buffer=s.impact;gain.gain.value=.74;pan.pan.value=(x/500-1)*.65;
    note.connect(gain).connect(pan).connect(s.master);
    note.onended=()=>{note.disconnect();gain.disconnect();pan.disconnect()};
    note.start();
}
function signalStatus(){
    return crashMode?'Crash mode on · '+crashCount+(crashCount===1?' crash':' crashes'):'Crash mode off · Signals on';
}

// One dispatcher for all tracked colors. Keep train state in board coordinates,
// independent of light calibration, camera snapshots and the projection view.
let parkedFleet=null, nextTicket=1;
function cityStop(id){
    return {city:id,point:boardUnits(stations[id].uv),label:stations[id].name};
}
function sameStop(a,b){
    if(a.city!=null||b.city!=null)return a.city===b.city;
    return a.track===b.track&&Math.abs(a.along-b.along)<9;
}
function matchEnds(old,stops){
    if(!old||stops.length!==2)return stops;
    const cost=(a,b)=>sameStop(a,b)?0:1000+distance(a.point,b.point);
    const ordered=cost(old[0],stops[0])+cost(old[1],stops[1])<=
        cost(old[0],stops[1])+cost(old[1],stops[0])?stops:stops.slice().reverse();
    return ordered.map((s,i)=>sameStop(s,old[i])?old[i]:s);
}
function makeRun(stops){
    return {place:stops[0],ends:stops,goal:1,section:null,request:null,
        path:null,head:0,history:[],speed:0,miles:0,wait:0,dwell:0,
        waiting:false,arrivals:0,siding:0};
}
// Keep samples up to the nose for coaches, even when the future path changes.
function sectionPath(run,part){
    const {edge,from,until}=part;
    const samples=run.path?run.path.samples.filter(s=>s.len<run.head-.00001&&s.len>=run.head-350):[];
    function add(at){
        const [x,y]=position(edge,at);
        samples.push({x,y,len:run.head+Math.abs(at-from)});
    }
    add(from);
    const mid=edge.samples.filter(s=>s.len>Math.min(from,until)&&s.len<Math.max(from,until));
    if(from>until)mid.reverse();
    for(const s of mid)add(s.len);
    add(until);
    run.path={samples,len:run.head+part.len};
}
function selectSection(run){
    let destination=run.ends[run.goal];
    let plan=itinerary(run.place,destination);
    if(!plan){
        run.goal=1-run.goal;
        destination=run.ends[run.goal];
        plan=itinerary(run.place,destination);
    }
    if(!plan){run.request=null;return}
    const part=plan.parts[0];
    const stop=plan.parts.length===1?destination:cityStop(part.to);
    const ticket=run.request?.edge===part.edge?run.request.ticket:nextTicket++;
    run.request={...part,stop,ticket};
}
function retarget(pair,stops){
    let r=pair.run;
    if(!pair.route){
        // A picked-up marker can disappear for several seconds. Leave the
        // locomotive parked off the main line, preserving its exact location.
        if(r&&!r.parked){
            r.parked=true;r.wreck=null;
            if(r.section){
                const {edge,from,until}=r.section;
                const along=from+(until-from)*r.progress/r.section.len;
                r.place={track:edge,along,point:position(edge,along)};
                r.restore={...r.section,from:along,len:Math.abs(until-along)};
            }
            r.section=r.request=r.path=null;r.history=[];r.speed=0;
            r.waiting=false;
        }
        return;
    }
    if(!r)r=pair.run=makeRun(stops);
    else if(!r.parked&&r.ends.every((s,i)=>s===stops[i]))return;
    r.ends=stops;
    if(r.parked){
        r.parked=false;
        if(r.restore){
            r.request={...r.restore,ticket:nextTicket++,resume:true};
            r.restore=null;
        }
    }
    if(!r.section&&!r.request?.resume)return selectSection(r);
    // Stay on the current rail. A new stop ahead on this very rail can be
    // served immediately. Otherwise use the next junction for the new plan.
    const part=r.section||r.request;
    const {edge,from,until}=part;
    const dir=Math.sign(until-from);
    const at=from+(r.section?r.progress:0)*dir;
    const goal=stops[r.goal];
    // Finish an already reserved approach to a mid-track stop before
    // requesting any newly exposed stretch into the next city.
    if(part.stop.track&&goal.track!==edge){
        r.nextEdge=itinerary(part.stop,goal)?.parts[0].edge;
        return;
    }
    const ahead=goal.track===edge&&(goal.along-at)*dir>.01;
    if(part.stop.track&&!ahead)return;
    const end=ahead?goal.along:(dir>0?edge.len:0);
    part.stop=ahead?goal:cityStop(dir>0?edge.b:edge.a);
    part.until=end;part.len=Math.abs(end-from);
    if(r.section){
        const saved=r.head;
        r.head-=r.progress;
        sectionPath(r,part);
        r.head=saved;
        r.nextEdge=itinerary(part.stop,goal)?.parts[0].edge;
    }
}
function occupy(run){
    return [...run.history.map(h=>h.edge),...(run.section?[run.section.edge]:[])];
}
function depart(run){
    const part=run.section=run.request;
    run.history=run.history.filter(h=>h.edge!==part.edge);
    run.request=null;
    run.waiting=false;
    run.wait=0;run.progress=0;
    // Look ahead one city so a busy signal can be approached under braking.
    run.nextEdge=itinerary(part.stop,run.ends[run.goal])?.parts[0].edge;
    sectionPath(run,part);
}
function arrive(run){
    const {edge,stop}=run.section;
    run.history.push({edge,city:stop.city,end:run.head,at:run.section.until,len:run.section.len,dir:Math.sign(run.section.until-run.section.from)});
    if(stop.city!=null)lightStation(stop.city,run.livery,sameStop(stop,run.ends[run.goal]));
    run.place=stop;
    run.section=null;
    if(sameStop(stop,run.ends[run.goal])){
        run.goal=1-run.goal;run.arrivals++;run.dwell=1.7;
    }
    selectSection(run);
}
function dispatch(pairs,dt){
    const active=pairs.filter(p=>p.route&&p.run).map(p=>{
        p.run.livery=pieceColors[p.colorIndex].ink;
        return p.run;
    });
    tickWrecks(active,dt);
    const owners=new Map();
    const inbound=new Map();
    for(const r of active){
        for(const edge of occupy(r))owners.set(edge,r);
        // Protect a junction on approach, then until the train has cleared
        // the crossing or has pulled into the platform.
        for(const h of r.history)if(h.city!=null)inbound.set(h.city,r);
        if(r.section?.stop.city!=null)inbound.set(r.section.stop.city,r);
    }
    // Tickets are per request, so a train turning around cannot cut in line.
    const queue=active.filter(r=>!r.wreck&&r.request&&r.dwell<=0)
        .sort((a,b)=>a.request.ticket-b.request.ticket);
    for(const r of queue){
        const edge=r.request.edge;
        const city=r.request.stop.city;
        const other=inbound.get(city);
        const continuing=owners.get(edge)===r&&r.place.track===edge&&r.history.at(-1)?.dir===Math.sign(r.request.until-r.request.from);
        if(!crashMode&&((owners.has(edge)&&!continuing)||(other&&other!==r))){
            r.waiting=(owners.has(edge)&&owners.get(edge)!==r)||!!(other&&other!==r);
        }else{
            depart(r);owners.set(edge,r);
            if(city!=null)inbound.set(city,r);
        }
    }
    for(const r of active){
        if(r.wreck)continue;
        // Standing trains use a small platform offset so a passing engine
        // stays visible even when both share the city at the same instant.
        if(r.waiting&&r.request){
            const {edge,from,until}=r.request;
            const [x,y]=position(edge,from+Math.sign(until-from)*12);
            const dx=x-r.place.point[0],dy=y-r.place.point[1];
            r.normal=[-dy/(Math.hypot(dx,dy)||1),dx/(Math.hypot(dx,dy)||1)];
            r.siding=clamp(r.siding+dt*2.4);
        }else r.siding=clamp(r.siding-dt*2.6);
        if(!r.section){
            r.speed=0;
            r.dwell=Math.max(0,r.dwell-dt);
            r.wait+=dt;
            // Pull the consist into the station siding if held. Releasing the
            // inbound block here breaks head-on waits between adjacent cities.
            if(r.wait>=1.4){
                r.history=[];r.path=null;
            }
            continue;
        }
        const left=r.section.len-r.progress;
        const vmax=56,accel=88;
        const stop=sameStop(r.section.stop,r.ends[r.goal])||(!crashMode&&owners.has(r.nextEdge));
        const limit=stop?Math.min(vmax,Math.sqrt(2*accel*left)):vmax;
        r.speed=Math.min(limit,r.speed+accel*dt);
        const step=Math.min(left,r.speed*dt);
        r.head+=step;r.progress+=step;r.miles+=step;
        if(r.history.length)r.history=r.history.filter(h=>r.head-h.end<145*board.size);
        if(left-step<.000001)arrive(r);
    }
    if(crashMode)detectCrashes(pairs);
}
function enginePoint(r){
    return r.section?position(r.path,r.head):r.place.point;
}
function drawRun(pair,c){
    const r=pair.run;
    if(!r||r.parked)return;
    let path=r.path;
    if(!path&&r.request){
        const {edge,from,until}=r.request;
        const [x,y]=r.place.point;
        const front=position(edge,from+Math.sign(until-from)*Math.min(16,r.request.len));
        path={len:r.head+16,samples:[{x,y,len:r.head},{x:front[0],y:front[1],len:r.head+16}]};
    }
    if(!path)return;
    const view={...c,run:r,length:pair.route.len};
    ctx.save();
    if(r.siding&&r.normal){
        const size=34*board.size*r.siding;
        const point=enginePoint(r),a=toScreen(point);
        const b=toScreen(point.map((v,i)=>v+size*r.normal[i]));
        ctx.translate(b[0]-a[0],b[1]-a[1]);
    }
    train(path,pair.colorIndex,time,false,view);
    ctx.restore();
    if(r.waiting){
        const [x,y]=toScreen(r.place.point);
        circle([x+17,y-30],8,'#ff4325');
        circle([x+17,y-30],4,'#fff2a8');
    }
}

let seaCache=null,waterEnabled=true;
try{waterEnabled=localStorage.getItem('railbeam.island.sea')!=='off'}catch{}
function toggleWater(){
    waterEnabled=!waterEnabled;
    try{localStorage.setItem('railbeam.island.sea',waterEnabled?'on':'off')}catch{}
    draw();
}
function waterAt(x,y){
    if(x<33||x>967||y<60||y>623||(x>195&&x<805&&y<517))return null;
    let best=null;
    for(const {id,points} of coasts){
        const a=id===2?x:y;
        if(a<points[0][0]||a>points.at(-1)[0])continue;
        let j=1;
        while(points[j][0]<a)j++;
        const [t,h]=points[j-1],[u,k]=points[j];
        const edge=h+(k-h)*(a-t)/(u-t);
        const depth=id===0?edge-x:id===1?x-edge:y-edge;
        if(depth<0||best&&best.depth>depth)continue;
        best={id,a,depth};
    }
    return best;
}
// Precompute board coordinates only for illuminated water pixels.
// Rebuild the mask after any change to the projector's corner transform.
function mapSea(){
    const corners=board.corners;
    const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
    const left=Math.floor(Math.min(...xs)),top=Math.floor(Math.min(...ys));
    const w=Math.ceil(Math.max(...xs))-left,h=Math.ceil(Math.max(...ys))-top;
    const layer=document.createElement('canvas');
    layer.width=w;layer.height=h;
    const brush=layer.getContext('2d');
    const frame=brush.createImageData(w,h);
    const info=[];
    for(let py=0;py<h;py++)for(let px=0;px<w;px++){
        const [u,v]=inverse([left+px+.5,top+py+.5]);
        const x=u*1000,y=v*660,wet=waterAt(x,y);
        if(!wet)continue;
        const {id,depth:d,a}=wet;
        const wind=id===1?-x:x;
        const edge=clamp(Math.min(x-33,967-x,623-y)/6)*clamp(d/3);
        const i=(py*w+px)*4;
        frame.data[i+3]=Math.round(edge*255);
        info.push(i,d, a*.085+id*5, wind*.095+y*.205,
            wind*.046-y*.36,wind*.17+y*.7,Math.exp(-d/20),Math.sin(a*.14+d*.04));
    }
    // The ocean is semi-transparent. Give it its own black backing so
    // board light cannot alter even the dim troughs between the waves.
    const mask=document.createElement('canvas');
    mask.width=w;mask.height=h;
    const m=mask.getContext('2d'),silhouette=m.createImageData(w,h);
    for(let n=0;n<info.length;n+=8)silhouette.data[info[n]+3]=255;
    m.putImageData(silhouette,0,0);
    return {mask,layer,brush,frame,info:new Float32Array(info),left,top,project:mapping,last:-Infinity};
}
function drawSea(t){
    if(!waterEnabled||!board.corners)return;
    if(seaCache?.project!==mapping)seaCache=mapSea();
    const s=seaCache;
    if(Math.abs(t-s.last)>=1/40){
        s.last=t;
        const p=s.info,out=s.frame.data,sin=Math.sin;
        for(let n=0;n<p.length;n+=8){
            const i=p[n],d=p[n+1],a=p[n+2],f=p[n+3],g=p[n+4],k=p[n+5],near=p[n+6];
            const swell=sin(f+t*1.32+.72*sin(g*.51-t*.7));
            const chop=sin(g-t*1.63+.8*swell);
            const ripple=sin(k+t*2.04+1.45*chop);
            const light=.5+.22*swell+.16*chop+.12*ripple;
            const sun=clamp((light-.73)*3.8);
            const breaker=sin(d*.32+t*1.8+.87*sin(a+t*.62)+.46*chop+.25*ripple+p[n+7]*.5);
            const crest=clamp((breaker-.58)*2.38);
            const foam=near*crest*crest*(.52+.48*light);
            const glint=150*sun*sun*sun+185*foam;
            out[i]=3+10*light+glint;
            out[i+1]=36+81*light+65*near+glint;
            out[i+2]=111+99*light+20*near+glint;
        }
        s.brush.putImageData(s.frame,0,0);
        if(shipsOn)drawShips(s,t);
    }
    ctx.save();
    if(readingMap()){
        ctx.drawImage(s.mask,s.left,s.top);
        ctx.globalAlpha=.68;
    }
    ctx.drawImage(s.layer,s.left,s.top);
    ctx.restore();
}

// Independent switches keep the waves, ships and arrival cues useful in
// either projection mode. The ocean switch hides its whole layer.
let shipsOn=true,lightsOn=true;
const stationLights=new Map(), passing=new Map();
function effectsKey(k){
    if(k==='s'){
        shipsOn=!shipsOn;
        if(shipsOn)waterEnabled=true;
        if(seaCache)seaCache.last=-Infinity;
    }else if(k==='l'){
        lightsOn=!lightsOn;
        stationLights.clear();
    }else return false;
    draw();
    return true;
}
function lightStation(city,ink,terminal){
    if(terminal||mode==='show')stationBell(city);
    if(!lightsOn||city==null)return;
    stationLights.set(city,{ink,start:time,duration:terminal?2.25:1.48});
}
// Freehand paths have no dispatch events. Trigger at the leading edge as
// it enters a station and re-arm only when it has moved clear.
function checkPassing(index,point,ink){
    if(mode!=='show'||!board.corners)return;
    const old=passing.get(index);
    if(old!=null&&distance(point,boardUnits(stations[old].uv))<29)return;
    passing.delete(index);
    const city=stations.findIndex(s=>distance(point,boardUnits(s.uv))<19);
    if(city>=0){
        passing.set(index,city);
        lightStation(city,ink,false);
    }
}
function boardFrame(g,x,y){
    const [px,py]=toScreen([x,y]),[u,v]=toScreen([x+1,y]),[s,t]=toScreen([x,y+1]);
    g.transform(u-px,v-py,s-px,t-py,px,py);
}
function drawStationLights(){
    for(const [city,light] of stationLights){
        const age=time-light.start,f=age/(light.duration*(readingMap()?.77:1));
        if(f<0||f>=1){stationLights.delete(city);continue}
        const [x,y]=boardUnits(stations[city].uv);
        const alpha=clamp(age/.12)*clamp((1-f)*2);
        const rise=1-(1-clamp(age/.9))**3;
        ctx.save();
        boardFrame(ctx,x,y);
        if(readingMap())ctx.scale(.68,.68);
        const radius=29+14*rise;
        const glow=ctx.createRadialGradient(0,0,2,0,0,radius);
        glow.addColorStop(0,'#ffffee');
        glow.addColorStop(.28,'#ffdf92df');
        glow.addColorStop(.63,'#ff972a64');
        glow.addColorStop(1,'#ffb53b00');
        ctx.globalAlpha=alpha*(readingMap()?.51:.97);
        circle([0,0],radius,glow);
        circle([0,0],10,'#fffce4',3);
        ctx.globalAlpha=alpha*.9;
        circle([0,0],14+19*rise,light.ink,3.2-1.2*rise);
        // Small warm windows switch on around the station in sequence.
        for(let j=0;j<10;j++){
            const a=city*.87+j*2.4;
            const d=19+(j*7)%12;
            const px=Math.cos(a)*d,py=Math.sin(a)*d;
            ctx.globalAlpha=alpha*clamp((age-j*.032)/.15);
            circle([px,py],2.35,'#fff8cf');
            if(j%3===0)circle([px+4,py-3],1.65,'#ffda70');
        }
        ctx.restore();
    }
}
// Each sailing circuit has a length table so vessels slow only slightly
// when rounding the ends of their passages.
function sailingLoop(speed,offset,scale,cloth,track){
    const p={samples:[],len:0};
    for(let i=0;i<=360;i++){
        const [x,y]=track(i*Math.PI/180);
        const q=p.samples.at(-1);
        if(q)p.len+=Math.hypot(x-q.x,y-q.y);
        p.samples.push({x,y,len:p.len});
    }
    return {speed,scale,cloth,path:p,point(t){
        const s=offset*p.len+t*speed;
        return position(p,((s%p.len)+p.len)%p.len);
    }};
}
const fleetAtSea=[
    sailingLoop(14,.36,1,'#ff7640',a=>[88+31*Math.cos(a),508+27*Math.sin(a)]),
    sailingLoop(11,.22,.82,'#ffca39',a=>[925+13*Math.cos(a),449+38*Math.sin(a)]),
    sailingLoop(16,.67,.87,'#ff7063',a=>[513+60*Math.cos(a),575+16*Math.sin(a)])

];
function shipPose(ship,t){
    const [x,y]=ship.point(t);
    const a=ship.point(t-.45),b=ship.point(t+.45);
    const yaw=Math.atan2(b[1]-a[1],b[0]-a[0]);
    return {x,y,dx:Math.cos(yaw),dy:Math.sin(yaw)};
}
function sail(g,ship,t,index){
    const {x,y,dx,dy}=shipPose(ship,t);
    const bob=Math.sin(2.45*t+index*4);
    const size=ship.scale;
    // Trail the actual path through each turn, splitting into two ripples.
    for(const side of [-1,1]){
        let prev;
        for(let j=0;j<13;j++){
            const f=j/12;
            const p=shipPose(ship,t-(9+32*f)*size/ship.speed);
            const w=(4+7*f+Math.sin(12*f-t*3))*size*side;
            const q=toScreen([p.x-p.dy*w,p.y+p.dx*w]);
            if(prev){
                g.beginPath();g.moveTo(...prev);g.lineTo(...q);
                g.strokeStyle='rgba(196,248,255,'+(.88*(1-f))+')';
                g.lineWidth=2.3-1.2*f;g.stroke();
            }
            prev=q;
        }
    }
    g.save();
    boardFrame(g,x,y+1.35*bob);
    g.scale(size,size);
    g.rotate(.06*Math.sin(t*1.83+index));
    g.lineJoin='round';g.lineCap='round';
    function poly(pts,fill,ink,width=1.4){
        g.beginPath();
        for(const p of pts)g.lineTo(...p);
        if(fill){g.closePath();g.fillStyle=fill;g.fill()}
        if(ink){g.lineWidth=width;g.strokeStyle=ink;g.stroke()}
    }
    // Rotate the waterline in the board plane. The mast stays upright.
    const deck=(l,b,h)=>[l*dx-b*dy,l*dy+b*dx-h];
    const hull=[[21,0], [10,6],[-14,7],[-19,4],[-19,-4],[-14,-7],[10,-6]];
    const rim=hull.map(([l,b])=>deck(l,b,4));
    const keel=hull.map(([l,b])=>deck(.8*l,b*.72,-3));
    poly(keel,'#032343','#acfaff',2);
    for(let k=0;k<hull.length;k++){
        const j=(k+1)%hull.length;
        if(rim[k][0]<rim[j][0])continue;
        poly([rim[k],rim[j],keel[j],keel[k]],'#401d27','#ffbc53',1.4);
    }
    poly(rim,'#442423','#ffe095',2.2);
    // The boom swings athwart the keel so the canvas stays visible when
    // the vessel is coming straight towards the viewer.
    const side=index===2?-1:1;
    const billow=1.6*Math.sin(2.9*t+index)+1;
    const tilt=dx*.06+dy*.16;
    g.transform(side*(.81+.19*dx*dx),tilt*side,.08*dy,1,0,-5);
    poly([[0,1],[0,-37]],null,'#fff0c4',2);
    poly([[1,-36],[-10,-37+bob],[-7,-34+bob],[-11,-31+bob],[1,-32]],'#ff5525','#ffbd5f',.8);
    g.beginPath();g.moveTo(-2,-31);g.quadraticCurveTo(-8-billow,-16,-18,-4);
    g.quadraticCurveTo(-10,-6,-2,-3);g.closePath();
    g.fillStyle='#ffffea';g.fill();g.strokeStyle='#17304a';g.lineWidth=1;g.stroke();
    poly([[-3,-15],[-3,-11],[-12,-11],[-10,-15]],ship.cloth);
    poly([[2,-27],[17,-5],[3,-3]],'#ffedb4','#152e47',1.1);
    poly([[3,-8],[14,-8],[16,-5],[3,-4]],ship.cloth);
    g.restore();
}
function drawShips(s,t){
    const g=s.brush;
    g.save();
    g.translate(-s.left,-s.top);
    // Destination alpha is the exact shoreline mask made by mapSea.
    g.globalCompositeOperation='source-atop';
    fleetAtSea.forEach((boat,i)=>sail(g,boat,t,i));
    g.restore();
}

// Adjust only the finished projection. Camera capture and alignment
// targets need full contrast, and the black surround must stay black.
const readability={enabled:true,effects:100,fill:55,reference:50};
const visibilityKey='railbeam.island.mapLight.v2';
try{
    const prior=localStorage.getItem(visibilityKey);
    const saved=JSON.parse(prior||localStorage.getItem('railbeam.island.mapLight.v1')||'null');
    if(typeof saved?.enabled==='boolean'&&Number.isFinite(saved.effects)&&Number.isFinite(saved.fill)){
        readability.enabled=saved.enabled;
        readability.effects=Math.max(15,clamp(saved.effects,100));
        readability.reference=clamp(Number.isFinite(saved.reference)?saved.reference:saved.fill,50);
        readability.fill=clamp(saved.fill+(prior?0:5),75);
    }
}catch{}
function readingMap(){
    return readability.enabled&&(mode==='show'||mode==='follow');
}
function lightSummary(){
    return readability.enabled?'Map mode · Effects '+readability.effects+'% · Board light '+readability.fill+'%':'Original brightness';
}
function adjustProjection(e){
    const k=e.key.toLowerCase();
    if(!['m','-','_','=','+','[',']','{','}'].includes(k))return false;
    e.preventDefault();
    if(k==='m'){
        if(e.repeat)return true;
        readability.enabled=!readability.enabled;
    }else{
        readability.enabled=true;
        if('[]{}'.includes(k))readability.fill=clamp(readability.fill+(']}'.includes(k)?5:-5),75);
        else readability.effects=Math.max(15,clamp(readability.effects+('=+'.includes(k)?5:-5),100));
    }
    try{localStorage.setItem(visibilityKey,JSON.stringify(readability))}catch{}
    if(live)updateTrackingLabel();
    draw();
    return true;
}
function beginBoard(){
    // Both calls happen inside the existing board clip. Transparent pixels
    // between the engines can now receive their own illumination.
    if(readingMap()&&board.corners)ctx.clearRect(0,0,W,H);
}
function lampTint(level){
    const x=Math.round(255*level);
    return 'rgb('+x+','+Math.round(x*.98)+','+Math.round(x*.94)+')';
}
function balanceBoard(){
    if(!readingMap()||!board.corners)return;
    const base=readability.reference/100;
    const span=(1-base)*readability.effects/100;
    ctx.save();
    if(span<1){
        ctx.globalCompositeOperation='source-atop';
        ctx.globalAlpha=1-span;
        ctx.fillStyle=lampTint(base/(1-span));
        ctx.fillRect(0,0,W,H);
    }
    ctx.globalCompositeOperation='destination-over';
    ctx.globalAlpha=1;
    ctx.fillStyle=lampTint(readability.fill/100);
    ctx.fillRect(0,0,W,H);
    ctx.restore();
}

const mixKey='railbeam.island.sound.v1';
const mix={muted:false,level:35};
let speaker=null;
try{
    const saved=JSON.parse(localStorage.getItem(mixKey)||'null');
    if(saved&&Number.isFinite(saved.level)){
        mix.level=Math.max(5,clamp(saved.level,100));mix.muted=!!saved.muted;
    }
}catch{}
function soundStatus(){
    if(mix.muted)return 'Sound muted';
    if(!speaker||speaker.failed)return 'Audio unavailable';
    if(speaker.c.state!=='running')return 'A to enable sound';
    if(!speaker.ready)return 'Loading audio';
    return 'Sound '+mix.level+'%';
}
function audibleScene(){
    return (mode==='show'||mode==='follow')&&!paused&&!document.hidden&&!live?.review&&!live?.delay&&!live?.sample&&!mix.muted;
}
function quietBoard(){
    if(!speaker)return;
    const s=speaker;
    speaker=null;
    s.master.gain.setTargetAtTime(0,s.c.currentTime,.015);
    setTimeout(()=>s.c.close().catch(()=>{}),100);
}
function enableBoardAudio(){
    if(mix.muted||!window.AudioContext)return;
    if(speaker){
        if(speaker.c.state==='suspended')speaker.c.resume().catch(()=>{});
        return;
    }
    try{
        const c=new window.AudioContext();
        const master=c.createGain();
        master.gain.value=0;master.connect(c.destination);
        const s=speaker={c,master,ready:false,lastBell:-100,next:0};
        c.resume().catch(()=>{});
        Promise.all(['quack','cluck','peep','pip','rail','surf','bell','impact'].map(async name=>{
            const sample=railEffect(c,name);

            if(speaker!==s)return;
            if(name!=='rail'&&name!=='surf'){s[name]=sample;return}
            const src=c.createBufferSource(),gain=c.createGain(),pan=c.createStereoPanner();
            gain.gain.value=0;
            src.buffer=sample;src.loop=true;src.connect(gain).connect(pan).connect(master);
            s[name]={src,gain,pan};
            src.start();
        })).then(()=>{
            if(speaker===s){s.ready=true;mixBoard(true)}
        }).catch(()=>{s.failed=true});
    }catch{if(speaker)speaker.failed=true}
}
// Use the audio clock so changing train speed never changes the birds' pitch
// or fires a backlog of calls. Queue replies only while this family is here.
function mixFamily(s,active){
    const f=mode==='follow'?live?.family:null,now=s.c.currentTime;
    let calls=s.duckCalls;
    if(calls&&(!active||calls.family!==f||f?.exit)){
        for(const source of calls.playing){
            source.volume.gain.setTargetAtTime(0,now,.012);
            source.note.stop(now+.06);
        }
        for(const bird of calls.family.birds)bird.callEnd=0;
        s.duckCalls=null;
        calls=null;
    }
    if(!active||!f||f.exit||!s.quack)return;
    const mama=f.birds[0],wet=mama.wet>.55;
    if(!calls){
        calls=s.duckCalls={family:f,playing:new Set(),queue:[],last:-100,next:now+.24,wet,round:0};
    }
    if(wet&&!calls.wet&&now-calls.last>6)calls.next=Math.min(calls.next,now+.14);
    calls.wet=wet;
    if(now>=calls.next&&mama.show>.5){
        const first=!calls.round;
        calls.last=now;
        calls.next=now+10+Math.random()*5;
        const double=first||Math.random()<.34;
        const add=(delay,i,name,level,rate)=>calls.queue.push({at:now+delay,i,name,level,rate});
        add(0,0,calls.round%2?'cluck':'quack',.82,.96+Math.random()*.08);
        if(double)add(.50,0,'cluck',.57,1.03+Math.random()*.05);
        const n=first?3:1+Math.floor(Math.random()*3);
        let at=double?1.03:.58;
        for(let j=0;j<n;j++){
            const index=1+(calls.round+j)%3;
            add(at,index,index===2?'pip':'peep',.42,[0,.94,1.02,1.10][index]+Math.random()*.035);
            at+=.21+Math.random()*.13;
        }
        calls.round++;
    }
    const cue=calls.queue[0];
    if(!cue||cue.at>now)return;
    const bird=f.birds[cue.i];
    if(!bird.done&&bird.show<.3)return;
    calls.queue.shift();
    if(bird.done||now-cue.at>.75)return;
    const note=s.c.createBufferSource(),volume=s.c.createGain(),pan=s.c.createStereoPanner();
    note.buffer=s[cue.name];note.playbackRate.value=cue.rate;
    volume.gain.value=cue.level;
    pan.pan.value=Math.max(-.68,Math.min(.68,(bird.p[0]/500-1)*.68));
    note.connect(volume).connect(pan).connect(s.master);
    const source={note,volume};
    calls.playing.add(source);
    note.onended=()=>{
        calls.playing.delete(source);
        note.disconnect();volume.disconnect();pan.disconnect();
    };
    note.start(now);
    bird.callEnd=now+(cue.i?.13:.27);
}

function mixBoard(force=false){
    const s=speaker;
    if(!s?.ready)return;
    const now=s.c.currentTime,active=audibleScene();
    mixFamily(s,active&&!opening);
    if(!force&&now<s.next&&s.active===active)return;
    s.next=now+.1;
    s.active=active;
    s.master.gain.setTargetAtTime(active?mix.level/100:0,now,active?.11:.018);
    if(!active)return;
    // One shared train bed avoids stacking five identical engines. Move
    // its balance toward the moving locomotives and ease it down at stops.
    let motion=0,balance=0;
    if(opening)motion=easeRail(opening.age/1.6)*(1-easeRail((opening.age-3.95)/.82));
    else if(mode==='show')motion=1;
    else for(const p of live.pairs){
        const r=p.run;
        if(!p.route||!r?.section||r.parked)continue;
        const weight=clamp(r.speed/56);
        balance+=(enginePoint(r)[0]/500-1)*weight;
        motion+=weight;
    }
    s.rail.pan.pan.setTargetAtTime(.59*balance/Math.max(1,motion),now,.35);
    s.rail.src.playbackRate.setTargetAtTime(.79*Math.sqrt(board.speed)*(.8+.2*clamp(motion)),now,.28);
    s.rail.gain.gain.setTargetAtTime(.66*clamp(motion)*(.76+.24*clamp(motion/4)),now,.19);
    s.surf.gain.gain.setTargetAtTime(waterEnabled?.29:0,now,.23);
}
function stationBell(city){
    const s=speaker;
    if(!s?.ready||!audibleScene()||city==null)return;
    const now=s.c.currentTime;
    if(now-s.lastBell<9)return;
    s.lastBell=now;
    const note=s.c.createBufferSource(),gain=s.c.createGain(),pan=s.c.createStereoPanner();
    note.buffer=s.bell;
    note.playbackRate.value=.91;
    gain.gain.value=.60;
    pan.pan.value=(stations[city].uv[0]-.5)*1.3;
    note.connect(gain).connect(pan).connect(s.master);
    note.onended=()=>{note.disconnect();gain.disconnect();pan.disconnect()};
    note.start();
}
function soundKey(e){
    const k=e.key.toLowerCase();
    if(!['a',',','.','<','>'].includes(k))return false;
    e.preventDefault();
    if(k==='a'){
        if(e.repeat)return true;
        mix.muted=!(mix.muted||!speaker||speaker.c.state==='suspended');
    }else{
        mix.level=Math.max(5,clamp(mix.level+('.>'.includes(k)?5:-5),100));
        mix.muted=false;
    }
    try{localStorage.setItem(mixKey,JSON.stringify(mix))}catch{}
    if(!mix.muted)enableBoardAudio();
    mixBoard(true);
    if(live)updateTrackingLabel();
    draw();
    return true;
}
document.addEventListener('visibilitychange',()=>mixBoard(true));
window.addEventListener('pagehide',quietBoard);

// Tracked pairs are independent of the user's saved animation routes.
const pieceColors=[
    {name:'Yellow',ink:'#ffe234',palette:0},
    {name:'Blue',ink:'#3bb9ff',palette:1},
    {name:'Green',ink:'#4aff70',palette:3},
    {name:'Red',ink:'#ff342a',palette:2},
    {name:'Black',ink:'#d4e1f2',palette:4}
];
const scanWidth=500,scanHeight=330;
let followRequested=false,live=null;
function boardReader(corners){
    const project=transform(unit,corners);
    const surface=document.createElement('canvas');
    surface.width=scanWidth;surface.height=scanHeight;
    const target=surface.getContext('2d',{willReadFrequently:true});
    const cropped=document.createElement('canvas');
    const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
    const x0=Math.floor(Math.min(...xs)),y0=Math.floor(Math.min(...ys));
    cropped.width=Math.ceil(Math.max(...xs))-x0+1;
    cropped.height=Math.ceil(Math.max(...ys))-y0+1;
    const source=cropped.getContext('2d',{willReadFrequently:true});
    const lookup=new Uint32Array(scanWidth*scanHeight);
    for(let y=0;y<scanHeight;y++)for(let x=0;x<scanWidth;x++){
        const [cx,cy]=project([(x+.5)/scanWidth,(y+.5)/scanHeight]);
        lookup[y*scanWidth+x]=(Math.round(cy)-y0)*cropped.width+Math.round(cx)-x0;
    }
    const output=target.createImageData(scanWidth,scanHeight);
    const pixels=new Uint32Array(output.data.buffer);
    const scale=Math.min(W/camera.videoWidth,H/camera.videoHeight);
    const w=camera.videoWidth*scale,h=camera.videoHeight*scale;
    return {surface,read(){
        source.drawImage(camera,(W-w)/2-x0,(H-h)/2-y0,w,h);
        const buffer=source.getImageData(0,0,cropped.width,cropped.height);
        const raw=new Uint32Array(buffer.data.buffer);
        for(let i=0;i<lookup.length;i++)pixels[i]=raw[lookup[i]];
        target.putImageData(output,0,0);
        return output.data;
    }};
}
// Score compact patches of saturated color. Averaging over the footprint
// rejects the much thinner printed rails and most lit edges of moving cars.
function colorMaps(rgba,projected=false){
    const maps=pieceColors.map(()=>new Uint8Array(scanWidth*scanHeight));
    // Some cameras see a magenta cast once the board light turns on.
    // Measure that cast from the board's midtones, leaving dark scans alone.
    let tint=0,n=0;
    if(projected)for(let j=0;j<rgba.length;j+=64){
        const r=rgba[j],g=rgba[j+1],b=rgba[j+2];
        if(g>105&&g<235&&r>120&&b>120){tint+=Math.min(r,b)-g;n++}
    }
    const pink=n>200&&tint>n*13;
    for(let i=0,j=0;i<rgba.length;i+=4,j++){
        const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
        if(r>90&&g>70&&g>r*.69&&r>g*.94&&b<g*.8)
            maps[0][j]=clamp((Math.min(g,r)-b-17)*2.6,255);
        if(b>58&&r<b*.62&&b>g*1.11)
            maps[1][j]=clamp((b-r-22)*1.9+(b-g-10)*1.4,255);
        if(g>38&&r<g*.73&&b<g*1.06&&g-r>15)
            maps[2][j]=clamp((g-r-10)*3.2+(g-b)*1.2,255);
        if(r>105&&g<r*.64&&b<r*.67&&b<g+38)
            maps[3][j]=clamp((r-Math.max(g,b)-31)*2.65,255);
        // Dark plastic is close to neutral even in the blue cast of the
        // camera. Strongly colored shadows are handled by the other maps.
        const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
        if(hi<94&&hi-lo<Math.max(24,hi*.37)&&r>=g*.55&&r>=b*.49)
            maps[4][j]=clamp((94-hi)*4.8,255);
        // Dark plastic can pick up blue spill even with the board light off.
        if(!pink&&hi<100&&g<65&&r<66&&b>=g&&b>=r){
            maps[4][j]=Math.max(maps[4][j],clamp((112-hi)*4,255));
            maps[1][j]=0;
        }
        if(pink){
            // The projector washes yellow plastic toward cream, especially
            // beside the ocean. Look for warm highlights in the pink cast.
            if(r>=222&&g>=177&&g>=r*.72&&r>=g-3&&r-b>=38&&g-b>=21)
                maps[0][j]=Math.max(maps[0][j],clamp(126+(g-b-21)*2,232));
            // Teal plastic is greener than blue pieces. Red plastic turns
            // rose, while printed orange rails stay stronger in green.
            if(g>65&&r<g*.73&&b<g*1.26&&g-r>31)
                maps[2][j]=clamp((g-r-19)*2.9,255);
            if(g>59&&b<g*1.26)maps[1][j]=0;
            maps[3][j]=(r>137&&g<r*.51&&b<r*.81&&b>g+9)?
                clamp((r-g-52)*2.7,255):0;
            if(hi<136&&hi-lo<Math.max(42,hi*.54)&&r>=g*.61&&r>=b*.53)
                maps[4][j]=clamp((136-hi)*4.3,255);
            // Projected white on black plastic appears navy on this camera.
            // Blue plastic is brighter and has much less red relative to blue.
            if(b<207&&g<134&&r<135&&r>b*.29&&g<b*.73&&b-r>32){
                maps[4][j]=Math.max(maps[4][j],clamp((220-b)*3.6,255));
                maps[1][j]=0;
            }
        }
    }
    return maps;
}
function candidates(map,background,index=-1){
    const stride=scanWidth+1;
    const sums=new Float32Array(stride*(scanHeight+1));
    for(let y=0;y<scanHeight;y++){
        let row=0;
        for(let x=0;x<scanWidth;x++){
            const i=y*scanWidth+x,k=(y+1)*stride+x+1;
            row+=Math.max(0,map[i]-(background?background[i]*.94:0));
            sums[k]=row+sums[k-stride];
        }
    }
    const list=[];
    for(let y=16;y<scanHeight-17;y+=2)for(let x=16;x<scanWidth-15;x+=2){
        const a=(y-9)*stride+x-10,b=a+18*stride;
        const score=(sums[b+20]-sums[b]-sums[a+20]+sums[a])/360;
        if(score>10)list.push({x,y,score});
    }
    list.sort((a,b)=>b.score-a.score);
    const peaks=[];
    for(const {x,y,score} of list){
        if(peaks.some(p=>Math.hypot(p.x-x,p.y-y)<21))continue;
        let weight=0,sx=0,sy=0,xx=0,xy=0,yy=0,dense=0;
        for(let j=y-11;j<=y+11;j++)for(let k=x-11;k<=x+11;k++){
            const i=j*scanWidth+k;
            const w=Math.max(0,map[i]-(background?background[i]*.94:0));
            sx+=k*w;sy+=j*w;weight+=w;
            xx+=k*k*w;xy+=k*j*w;yy+=j*j*w;
            if(w>68)dense++;
        }
        if(weight>0){
            // A printed rail can fill a long diagonal through a window.
            // Measure spread perpendicular to its long axis in any orientation.
            const mx=sx/weight,my=sy/weight;
            const a=xx/weight-mx*mx,b=xy/weight-mx*my,c=yy/weight-my*my;
            const width2=(a+c-Math.hypot(a-c,2*b))/2;
            if(width2<5.5||dense<42)continue;
            // Count dense color in
            // the central patch, and suppress the light cast on open water.
            const bx=sx/weight*2,by=sy/weight*2+14;
            if(index===1&&(waterAt(bx,by)?.depth>0||waterAt(bx,by-14)?.depth>0))continue;
            let adjusted=score;
            if(index>=3){
                const point=[bx,by];
                const gap=Math.min(...stations.map(s=>distance(boardUnits(s.uv),point)));
                const col=Math.round(sx/weight),row=Math.round(sy/weight);
                let core=0;
                for(let yy=row-5;yy<=row+5;yy++)for(let xx=col-5;xx<=col+5;xx++)
                    if(map[yy*scanWidth+xx]>50)core++;
                if(core<31)continue;
                // Printed red plus a parallel track can look wide in a
                // window, but leaves a pale gap through its center.
                if(index===3&&(core<56||dense<78))continue;
                adjusted*=clamp(core/85)*(.65+.55*clamp(1-gap/40));
            }
            // Compensate for the height of the plastic above the board.
            peaks.push({x,y,score:adjusted,p:[bx,by],dense,width2});
        }
        if(peaks.length===15)break;
    }
    return peaks.sort((a,b)=>b.score-a.score);
}
function maskFootprint(map,p){
    const x=Math.round(p[0]/2),y=Math.round((p[1]-14)/2);
    for(let row=Math.max(0,y-12);row<=Math.min(scanHeight-1,y+12);row++){
        map.fill(0,row*scanWidth+Math.max(0,x-13),row*scanWidth+Math.min(scanWidth,x+14));
    }
}
function newPair(colorIndex){
    return {colorIndex,markers:[],stops:[],lost:0,pending:null,hits:0,route:null,started:0};
}
function applyPair(pair,markers){
    pair.markers=markers;
    pair.pending=null;pair.hits=0;pair.lost=0;
    const raw=markers.map(m=>nearestTrack(m.p));
    pair.stops=matchEnds(pair.run?.ends,raw);
    if(raw.length===2&&distance(pair.stops[0].point,raw[1].point)<distance(pair.stops[0].point,raw[0].point))
        pair.markers=markers.slice().reverse();
    pair.route=pair.stops.length===2?itinerary(...pair.stops):null;
    const unchanged=pair.route&&pair.run&&!pair.run.parked&&pair.stops.every((s,i)=>s===pair.run.ends[i]);
    if(!unchanged)pair.started=time;
    retarget(pair,pair.stops);
}
function closePair(a,b,limit){
    return a.length===b.length&&a.every(m=>b.some(n=>distance(n.p,m.p)<limit));
}
function findPair(pair,peaks,initial){
    // Prefer the last stable locations when the plastic is still visible.
    const matched=[];
    for(const m of pair.markers){
        const peak=peaks.find(q=>distance(q.p,m.p)<25&&!matched.includes(q)&&q.score>Math.max(11,m.score*.26));
        if(peak)matched.push(peak);
    }
    // A hand-set position stays when another piece hides the color from
    // this oblique camera. Two real, stable detections supersede it.
    const held=pair.markers.filter(m=>m.manual);
    if(held.length){
        peaks=peaks.filter(q=>q.score>=39||matched.includes(q));
        for(const m of held){
            const j=matched.findIndex(q=>distance(q.p,m.p)<25);
            if(j!==-1&&matched[j].score<39)matched.splice(j,1);
        }
    }
    if(!initial&&matched.length===2){
        pair.lost=0;pair.pending=null;pair.hits=0;
        return;
    }
    const picks=matched.slice();
    for(const q of peaks){
        if(picks.length===2)break;
        if(q.score<(pair.colorIndex>=3?(initial?38:27):20)||picks.some(m=>distance(m.p,q.p)<43))continue;
        // Printed ocean areas at the edge can score as brightly as blue
        // pieces. A physical endpoint must sit near a mapped rail or city.
        if((nearestTrack(q.p).error??0)>40)continue;
        picks.push(q);
    }
    for(const m of held){
        if(picks.length<2&&!picks.some(q=>distance(q.p,m.p)<35))picks.push(m);
    }
    if(initial){
        applyPair(pair,picks);
        return;
    }
    if(picks.length<2){
        pair.pending=null;pair.hits=0;
        if(++pair.lost>=12&&!closePair(pair.markers,picks,23))applyPair(pair,picks);
        return;
    }
    if(held.length&&closePair(picks,pair.markers,23)){
        pair.lost=0;pair.pending=null;pair.hits=0;
        return;
    }
    if(!pair.pending||!closePair(picks,pair.pending,17)){
        pair.pending=picks;pair.hits=1;
        return;
    }
    if(++pair.hits>=4)applyPair(pair,picks);
}
// Recognition runs on the rectified tabletop only. At this angle the toy's
// green head projects above its orange feet. A flat rail piece lacks that pair.
function woodenDuck(pixels,previous=null,tokens=[],profile=null,greens=[]){
    const matches=(r,g,b,[R,G,B])=>(r-R)**2+(g-G)**2+(b-B)**2+((g-b)-(G-B))**2<1650;
    const w=scanWidth,h=scanHeight,step=w+1;
    const head=new Int32Array(step*(h+1)),feet=new Int32Array(head.length),body=new Int32Array(head.length);
    // With the map light on, the crown loses saturation, the base turns
    // rose, and a narrow dark shadow is visible beside the neck.
    const cyan=new Int32Array(head.length),wing=new Int32Array(head.length);
    const aqua=new Int32Array(head.length),lavender=new Int32Array(head.length),cap=new Int32Array(head.length);
    const teal=new Int32Array(head.length),rose=new Int32Array(head.length),shade=new Int32Array(head.length);
    for(let y=0;y<h;y++){
        let a=0,b=0,c=0,d=0,e=0,f=0,blue=0,purple=0,neckBlue=0,feather=0,darkBlue=0;
        for(let x=0;x<w;x++){
            const k=(y*w+x)*4,r=pixels[k],g=pixels[k+1],v=pixels[k+2],i=(y+1)*step+x+1;
            // Near the far edge the head is cropped and the projector
            // illuminates the wooden body more than the top of the toy.
            const edge=y<28;
            if(g>46&&g<174&&g-r>17&&v-r>4&&r<133&&v<(edge?226:212)&&g>v*(edge?.57:.67))a++;
            // The printed red scoring strip can line up below a green
            // marker. Only count feet on the map side of that strip.
            const onMap=x>=13&&x<w-13&&y>=11&&y<h-21;
            if(onMap&&r>125&&r-g>43&&r-v>30&&g>56&&g>r*.34&&v<=g+(y<83?70:49))b++;
            if((g<155&&r<193&&v<203&&r>g+12&&v<r+50)||(y<70&&g<164&&r<224&&v<238&&r>g+25&&v<r+54))c++;
            if(g>45&&g<180&&r<145&&g-r>5&&v-r>12&&v<231&&g>v*.54)d++;
            if(onMap&&r>167&&r-g>56&&r-v>17&&g>r*.36&&v<=g+85)e++;
            if(r>=g&&r<163&&g<137&&v<181&&v-r<72)f++;
            // Side view under the board light shows a bright cyan head
            // and lavender wing, with the shadow outside the body.
            if(r<146&&g>92&&g-r>30&&v>g+18&&g>v*.55)blue++;
            if(v>185&&v-r>18&&v-g>60&&r>g+12&&g<184)purple++;
            if(g-r>18&&v>g+27&&g<v*.79&&
               (profile?matches(r,g,v,profile[0]):r>=57&&r<152&&v>200&&g>106&&g>v*.56))neckBlue++;
            if(r>g+9&&v>g+34&&
               (profile?v-g>=profile[1][2]-profile[1][1]-17&&matches(r,g,v,profile[1]):r>145&&g<179&&v>184&&v>r+14&&v>g+55))feather++;
            if(r<142&&g<148&&v<203&&v>r+21&&v>g+20)darkBlue++;
            aqua[i]=aqua[i-step]+neckBlue;lavender[i]=lavender[i-step]+feather;cap[i]=cap[i-step]+darkBlue;
            cyan[i]=cyan[i-step]+blue;wing[i]=wing[i-step]+purple;
            teal[i]=teal[i-step]+d;rose[i]=rose[i-step]+e;shade[i]=shade[i-step]+f;
            head[i]=head[i-step]+a;feet[i]=feet[i-step]+b;body[i]=body[i-step]+c;
        }
    }
    function box(map,x,y,rx,ry){
        const l=Math.max(0,x-rx),r=Math.min(w,x+rx),t=Math.max(0,y-ry)*step,u=Math.min(h,y+ry)*step;
        return map[u+r]-map[u+l]-map[t+r]+map[t+l];
    }
    let best=null;
    for(let y=6;y<h-24;y+=3)for(let x=8;x<w-8;x+=3){
        const top=box(head,x,y,7,11),cropped=y<22;
        const regular=top>=(cropped?60:87)&&box(head,x,y,4,6)>=(cropped?23:32);
        const cool=box(teal,x,y,7,11);
        const nearby=previous&&Math.hypot(previous.crown[0]-2*x,previous.crown[1]-2*y)<28;
        const tinted=cool>=(nearby?30:48)&&box(teal,x,y,4,6)>=(nearby?11:19);
        const face=box(cyan,x,y,7,11);
        const side=face>=88&&box(cyan,x,y,4,6)>=32;
        if(!regular&&!tinted&&!side)continue;
        // Projection can wash the feet completely white. Look for the
        // dark cap, tall cyan profile and a broad lavender wing.
        // A piece can match the head color, but lacks this silhouette.
        // Check this before discarding blue candidates as rail tokens.
        if(greens.some(p=>Math.hypot(p[0]-2*x,p[1]-14-2*y)<32))continue;
        const tall=side&&box(aqua,x,y,7,11)>=(profile?66:91)&&
            box(aqua,x,y-6,6,4)>=18&&box(aqua,x,y+6,6,4)>=18&&
            box(cap,x,y-10,9,7)>=(profile?9:24);
        if(tall)for(let dx=-21;dx<=21;dx+=3)for(let dy=22;dy<=37;dy+=3){
            const u=x+dx,m=y+dy,v=m+Math.round(dy*.83);
            if(u<14||u>w-14||v>=h-21)continue;
            const plumage=box(lavender,u,m,11,12);
            if(plumage<(profile?83:116)||box(lavender,u,m,6,7)<44)continue;
            const score=face/308+plumage/528+Math.min(box(cap,x,y-10,9,7)/65,1)*.48-.009*Math.abs(dy-28);
            if(score>(best?.score??0))best={point:[u*2,v*2+5],crown:[x*2,y*2],score};
        }
        // A square piece above an orange rail can resemble a head and feet.
        // Reject it before picking the best duck so the real toy can win.
        if(tokens.some(p=>Math.hypot(p[0]-2*x,p[1]-14-2*y)<26))continue;
        for(let dy=25;dy<=69&&y+dy<h-2;dy+=4)for(let dx=-32;dx<=32;dx+=4){
            const u=x+dx,v=y+dy;
            if(u<13||u>w-13||v>=h-21)continue;
            const base=box(feet,u,v,9,7),pink=box(rose,u,v,9,7);
            if(base<55&&pink<42)continue;
            const mx=x+Math.round(dx*.65),my=y+Math.round(dy*.54);
            const mid=box(body,mx,my,10,10);
            const penalty=.006*Math.abs(dy-48)+.008*Math.max(0,Math.abs(dx)-14)
                +(dy<37&&Math.abs(dx)>20?.32:0);
            let score=0;
            if(regular&&base>=55&&mid>=32&&dy>=29){
                const confidence=top/308+base/252+Math.min(1,mid/200)*.52-penalty;
                if(confidence>(cropped&&dy>=37?.83:1.02))score=confidence;
            }
            // Require a compact base and a dark strip extending below
            // the head. Flat blue and red rails alone cannot form a duck.
            if(tinted&&pink>=42&&box(rose,u,v,5,5)>=24){
                const locked=nearby&&Math.hypot(previous.point[0]-2*u,previous.point[1]-2*v-5)<28;
                const shadow=box(shade,mx,my,14,10);
                const neck=box(shade,x+Math.round(dx*.35),y+Math.round(dy*.3),14,8);
                const confidence=cool/308+pink/252+Math.min(1,shadow/105)*.36+Math.min(1,neck/105)*.23-penalty;
                if(shadow>=(locked?14:30)&&neck>=25&&confidence>(locked?.68:.94))
                    score=Math.max(score,confidence);
            }
            // In a narrow side view the neck shadow can sit off center.
            if(regular&&top>=105&&dy>=37&&dy<=61&&Math.abs(dx)<=20&&pink>=82&&
               box(rose,u,v,5,5)>=36&&box(shade,mx,my,20,17)>=28){
                score=Math.max(score,top/308+pink/252+.54-penalty);
            }
            if(side&&dy>=37&&Math.abs(dx)<=24&&pink>=56&&box(rose,u,v,5,5)>=27){
                const plumage=box(wing,u,y+Math.round(dy*.61),14,12);
                const rim=box(shade,mx,my,24,17);
                if(plumage>=72&&rim>=42){
                    const shape=face/308+pink/252+Math.min(1,plumage/175)*.64+Math.min(1,rim/100)*.32;
                    score=Math.max(score,shape-.009*Math.abs(dy-51)-.006*Math.abs(dx));
                }
            }
            if(score>(best?.score??0))best={point:[u*2,v*2+5],crown:[x*2,y*2],score};
        }
    }
    // At a confirmed position look for two independent features in the
    // current frame. This can retain a toy but never introduce a new one.
    if(previous&&(!best||distance(best.crown,previous.crown)>28)){
        const [x,y]=previous.crown.map(n=>Math.round(n/2));
        const [u,v]=previous.point.map(n=>Math.round(n/2));
        const onGreen=greens.some(p=>Math.hypot(p[0]-2*x,p[1]-14-2*y)<32);
        const face=box(aqua,x,y,8,12);
        const wingY=Math.round(y+(v-y)*.53);
        const paired=face>=34&&box(lavender,u,wingY,13,13)>=52;
        // If a train lights up the entire wing, the tall two-tone head
        // is still visible. A flat marker or a shadow alone is insufficient.
        const tall=face>=85&&box(aqua,x,y+7,7,5)>=26&&box(cap,x,y-11,9,6)>=22;
        if(!onGreen&&(paired||tall))return {...previous,retained:true};
    }
    if(previous&&!tokens.some(p=>Math.hypot(p[0]-previous.crown[0],p[1]-14-previous.crown[1])<26)){
        const [x,y]=previous.crown.map(n=>Math.round(n/2));
        const [u,v]=previous.point.map(n=>Math.round(n/2));
        const mx=Math.round((x+u)/2),my=Math.round((y+v)/2);
        // Passing light can wash out the feet or make a nearby route look
        // like a second base. Require both head and neck to keep the lock.
        if(Math.max(box(teal,x,y,8,11),box(cyan,x,y,8,11))>=62&&box(shade,mx,my,21,15)>=40&&
           (!best||distance(previous.crown,best.crown)<24))
            return best?previous:{...previous,partial:true};
    }
    return best;
}
// Keep a coarse color grid of the uncovered map in session memory only.
// Freeze it as soon as a toy candidate appears. A slow update reduces the
// imprint of moving trains and of the hand placing the toy.
const duckGridWidth=Math.ceil(scanWidth/4),duckGridHeight=Math.ceil(scanHeight/4);
function learnDuckMap(state,pixels){
    const old=state.duckMap;
    const grid=old||new Float32Array(3*duckGridWidth*duckGridHeight);
    let j=0;
    for(let y=0;y<scanHeight;y+=4)for(let x=0;x<scanWidth;x+=4){
        const i=4*(y*scanWidth+x);
        for(let k=0;k<3;k++,j++)grid[j]=old?grid[j]*.96+pixels[i+k]*.04:pixels[i+k];
    }
    state.duckMap=grid;
}
// An existing blue-black marker over warm track can look like a duck.
// Require a visible change at the crown before acquiring a new toy.
function crownChanged(grid,pixels,crown){
    const cx=crown[0]/2,cy=crown[1]/2;
    let changed=0,total=0;
    for(let y=Math.max(0,Math.ceil((cy-9)/4));y<duckGridHeight&&4*y<=cy+9;y++)
    for(let x=Math.max(0,Math.ceil((cx-6)/4));x<duckGridWidth&&4*x<=cx+6;x++){
        const j=3*(y*duckGridWidth+x),i=16*(y*scanWidth+x);
        const delta=Math.abs(pixels[i]-grid[j])+Math.abs(pixels[i+1]-grid[j+1])+Math.abs(pixels[i+2]-grid[j+2]);
        if(delta>62)changed++;
        total++;
    }
    return changed>=total*.32;
}
function mapVisible(grid,pixels,{point,crown}){
    const cx=(point[0]+crown[0])/4,cy=(point[1]+crown[1])/4;
    // Offset modest camera exposure shifts using samples across the map.
    const shift=[0,0,0];
    let n=0;
    for(let y=3;y<duckGridHeight;y+=7)for(let x=3;x<duckGridWidth;x+=7){
        const j=3*(y*duckGridWidth+x),i=16*(y*scanWidth+x);
        for(let k=0;k<3;k++)shift[k]+=Math.max(-30,Math.min(30,pixels[i+k]-grid[j+k]));
        n++;
    }
    const [r,g,b]=shift.map(v=>v/n);
    let clear=0,total=0,center=0,seen=0;
    for(let y=Math.max(0,Math.floor((cy-44)/4));y<duckGridHeight&&4*y<=cy+44;y++)
    for(let x=Math.max(0,Math.floor((cx-36)/4));x<duckGridWidth&&4*x<=cx+36;x++){
        const j=3*(y*duckGridWidth+x),i=16*(y*scanWidth+x);
        const dr=pixels[i]-grid[j]-r,dg=pixels[i+1]-grid[j+1]-g,db=pixels[i+2]-grid[j+2]-b;
        const match=Math.abs(dr)+Math.abs(dg)+Math.abs(db)<52&&Math.abs(dr-db)<29;
        total++;if(match)clear++;
        if(Math.abs(4*x-cx)<=16&&Math.abs(4*y-cy)<=30){
            center++;if(match)seen++;
        }
    }
    return clear>=total*.62&&seen>=center*.5;
}
// Reject blank, overexposed or obscured views even without a reference.
function duckViewBlocked(pixels,{point,crown}){
    const cx=Math.round((point[0]+crown[0])/4),cy=Math.round((point[1]+crown[1])/4);
    let covered=0,n=0;
    for(let y=Math.max(0,cy-32);y<Math.min(scanHeight,cy+33);y+=3){
        for(let x=Math.max(0,cx-24);x<Math.min(scanWidth,cx+25);x+=3){
            const i=4*(y*scanWidth+x),r=pixels[i],g=pixels[i+1],b=pixels[i+2];
            if(Math.max(r,g,b)<48||Math.min(r,g,b)>236||
               (r>115&&r>g+34&&g>b+10&&r>b+60))covered++;
            n++;
        }
    }
    return n===0||covered>n*.56;
}
function watchToy(state,hit,pixels=null){
    const t=state.toy??={recent:[],misses:0};
    // Masked frames and local confirmations do not count as sightings
    // elsewhere. A partial head/shadow alone can still expire.
    const retained=hit?.retained;
    if(hit?.partial||retained)hit=null;
    t.recent.push(hit);
    if(t.recent.length>5)t.recent.shift();
    const nearby=t.present&&hit&&distance(t.present.point,hit.point)<40&&
        distance(t.present.crown,hit.crown)<32;
    const stable=hit&&t.recent.filter(h=>h&&distance(h.point,hit.point)<40).length>=3;
    if(nearby||stable){
        if(!t.present||distance(hit.point,t.present.point)>40)t.litAt=time;
        t.present=hit;t.misses=0;
        if(!t.suppressed&&(!state.family||state.family.exit))bringDucks(state,hit.point);
    }else if(t.present){
        const blocked=pixels&&(duckViewBlocked(pixels,t.present)||
            state.duckMap&&!mapVisible(state.duckMap,pixels,t.present));
        if(retained||blocked){
            t.misses=0;return;
        }
        // Allow a moved toy two extra scans to establish its new position.
        // Random sightings elsewhere cannot extend the delay indefinitely.
        // Starting with a duck already on the board leaves no background
        // for comparison. Wait longer until an empty view can be learned.
        const required=pixels&&!state.duckMap?18:6;
        if(++t.misses>=required&&(!hit||t.misses>=required+2)){
            t.recent.length=0;
            t.present=null;t.suppressed=false;
            if(!state.family?.manual)sendHome(state);
        }
    }
}
function nearestBank([x,y]){
    const d=Math.min(x,1000-x,y,660-y);
    if(d===x)return [-70,y];
    if(d===1000-x)return [1070,y];
    return d===y?[x,-70]:[x,730];
}
function sendHome(s){
    const f=s.family;
    if(!f||f.exit)return;
    f.exit=nearestBank(f.birds[0].p);
    f.course=null;
}

function bringDucks(s,origin,manual=false){
    const nearest=[0,5,7].sort((a,b)=>distance(ponds[a],origin)-distance(ponds[b],origin))[0];
    const p=[Math.max(42,Math.min(958,origin[0])),Math.max(44,Math.min(616,origin[1]))];
    s.family={manual,age:0,next:nearest,course:null,exit:null,birds:[0,1,2,3].map(i=>
        ({p:p.slice(),radius:i?15:27,dir:1,step:i*2.4,wet:0,show:0,done:false}))};
}
function trainZones(pairs){
    const zones=[];
    for(const p of pairs){
        const r=p.run;
        if(!p.route||!r||r.parked)continue;
        const side=board.view!=='overhead',len=p.route.len;
        const scale=Math.min((side?1.08:36)*board.size,len*(side?1/110:.45))*(readingMap()?.82:1);
        const n=side?Number(len>=162*scale)+Number(len>=235*scale):Math.min(2,Math.max(0,Math.floor(len/scale*.75)-1));
        const offset=r.siding&&r.normal?r.normal.map(v=>34*board.size*r.siding*v):[0,0];
        for(let i=0;i<=n;i++){
            const at=r.head-(side?(i?60+50*(i-1):0):i)*scale;
            if(i&&(!r.path||at<=r.path.samples[0].len||r.wait>=1.4))continue;
            let [x,y]=i?position(r.path,at):enginePoint(r);
            x+=offset[0];y+=offset[1]-(side?(i?12:17)*scale:0);
            const radius=side?(i?29:43)*scale:scale*.56;
            zones.push({x,y,r:radius+(r.wreck?23:4)});
            if(i===0&&r.section&&r.speed>0){
                const [a,b]=position(r.path,Math.min(r.path.len,at+r.speed*.54));
                zones.push({x:x+a-enginePoint(r)[0],y:y+b-enginePoint(r)[1],r:radius+1});
            }
        }
    }
    return zones;
}
function duckRoom(x,y,zones){
    let free=1e5;
    for(const z of zones){
        const dx=x-z.x,dy=y-z.y;
        free=Math.min(free,Math.sqrt(dx*dx+dy*dy)-z.r);
    }
    return free;
}
// Route around moving trains on a coarse grid. Recheck clearance against
// every actual carriage after each physics substep, separately for each bird.
function nextPondStep(p,dest,zones,rad){
    const w=51,h=34,n=w*h;
    const endX=Math.round(clamp(dest[0],1000)/20),endY=Math.round(clamp(dest[1],660)/20);
    const start=Math.round(clamp(p[1],660)/20)*w+Math.round(clamp(p[0],1000)/20);
    const seen=new Uint8Array(n),parent=new Int32Array(n),q=new Int32Array(n);
    let best=start,cost=Infinity,tail=1;
    q[0]=start;seen[start]=1;
    for(let j=0;j<tail;j++){
        const m=q[j],x=m%w,y=Math.floor(m/w),c=(endX-x)**2+(endY-y)**2;
        if(c<cost){best=m;cost=c}
        if(!c)break;
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
            const xx=x+dx,yy=y+dy,k=yy*w+xx;
            if(xx<1||yy<1||xx>=w-1||yy>=h-1||seen[k])continue;
            seen[k]=1;
            if(duckRoom(xx*20,yy*20,zones)<rad+9)continue;
            q[tail++]=k;parent[k]=m;
        }
    }
    if(best===start)return dest;
    const path=[];
    for(let i=best;i!==start;i=parent[i])path.push([i%w*20,Math.floor(i/w)*20]);
    if(path.length<=2&&cost<=1)return dest;
    for(let i=Math.min(6,path.length)-1;i>0;i--){
        const [x,y]=path[path.length-1-i];
        let clear=true;
        for(let j=1;j<=i+1;j++){
            const k=j/(i+1);
            if(duckRoom(p[0]+(x-p[0])*k,p[1]+(y-p[1])*k,zones)<rad+3){clear=false;break}
        }
        if(clear)return [x,y];
    }
    return path.at(-1);
}
function avoidTrains(b,zones,exit){
    let [x,y]=b.p;
    const pad=b.radius;
    function inside(){
        if(!exit||exit[0]>=0)x=Math.max(pad,x);
        if(!exit||exit[0]<=1000)x=Math.min(1000-pad,x);
        if(!exit||exit[1]>=0)y=Math.max(pad,y);
        if(!exit||exit[1]<=660)y=Math.min(660-pad,y);
    }
    inside();
    for(let pass=0;pass<5;pass++){
        let ok=true;
        for(const z of zones){
            const dx=x-z.x,dy=y-z.y,rr=z.r+pad;
            if(dx*dx+dy*dy>=rr*rr)continue;
            const a=Math.atan2(dy,dx);
            x=z.x+(rr+.8)*Math.cos(a);y=z.y+(rr+.8)*Math.sin(a);
            inside();ok=false;
        }
        if(ok)break;
    }
    // A newly added train or a wreck can abruptly close a narrow gap.
    if(duckRoom(x,y,zones)<pad){
        outer:for(let d=4;d<=1250;d+=5)for(let i=0;i<40;i++){
            const a=i*Math.PI/20;
            x=b.p[0]+Math.cos(a)*d;y=b.p[1]+Math.sin(a)*d;inside();
            if(duckRoom(x,y,zones)>=pad)break outer;
        }
    }
    b.p=[x,y];
}
function duckStep(s,dt){
    const f=s.family;
    if(!f)return;
    const zones=trainZones(s.pairs);
    if(s.toy?.present&&!f.exit){
        const {point,crown}=s.toy.present;
        for(const [x,y] of [point,crown])zones.push({x,y,r:26});
    }
    f.age+=dt;
    const goal=f.exit||ponds[f.next];
    const lag=f.birds.some((bird,i)=>i&&bird.show&&distance(bird.p,f.birds[i-1].p)>78);
    const lead=f.birds[0];
    if(!f.exit&&distance(lead.p,goal)<19){
        f.next=(f.next+1)%ponds.length;f.course=null;f.since=f.age;
    }
    if(!f.exit&&f.age-(f.since||0)>15){
        f.next=(f.next+1)%ponds.length;f.course=null;f.since=f.age;
    }
    if(!f.course||f.age>=f.until||distance(lead.p,f.course)<8){
        f.course=nextPondStep(lead.p,f.exit||ponds[f.next],zones,lead.radius);f.until=f.age+.25;
    }
    for(const [i,b] of f.birds.entries()){
        if(b.done||f.age<i*.42&&!f.exit)continue;
        const ahead=f.birds[i-1],last=ahead&&!ahead.done;
        let dest=last?ahead.p:i?f.exit:f.course;
        if(last&&distance(b.p,ahead.p)>63){
            if(!b.course||f.age>=b.until||distance(b.p,b.course)<7){
                b.course=nextPondStep(b.p,ahead.p,zones,b.radius);b.until=f.age+.17;
            }
            dest=b.course;
        }else b.course=null;
        if(!dest)continue;
        const gap=last&&!b.course?(i===1?44:31):0;
        const [x,y]=b.p,dx=dest[0]-x,dy=dest[1]-y,d=Math.hypot(dx,dy);
        const wet=!!waterAt(x,y);
        const speed=(f.exit?155:wet?48:68)*(i?1.45:1);
        const step=Math.min(Math.max(0,d-gap),dt*speed*(lag&&!i&&!f.exit?.42:1));
        if(d>.01)b.p=[x+step*dx/d,y+step*dy/d];
        avoidTrains(b,zones,f.exit);
        if(f.exit&&distance(b.p,f.exit)<6){b.done=true;continue}
        if(Math.abs(dx)>6&&step>.01)b.dir=Math.sign(dx);
        b.step+=distance(b.p,[x,y])*(i?.38:.27);
        b.show=clamp(b.show+dt*4);
        b.wet+=((waterAt(...b.p)?1:0)-b.wet)*clamp(dt*9);
    }
    if(f.birds.every(b=>b.done))s.family=null;
}
function moveDucks(s,dt){
    if(!s.family)return;
    const n=Math.max(1,Math.ceil(dt/.04));
    for(let j=0;j<n;j++)duckStep(s,dt/n);
}
function duckOval(x,y,w,h,fill,angle=0){
    ctx.beginPath();ctx.ellipse(x,y,w,h,angle,0,2*Math.PI);ctx.fillStyle=fill;ctx.fill();
}
function drawFamily(f){
    if(!f)return;
    for(let i=f.birds.length-1;i>=0;i--){
        const b=f.birds[i];
        if(b.done||!b.show)continue;
        const kid=i!==0,w=b.wet,phase=b.step,s=(kid?.61:1)*b.show;
        const bob=(1-w)*(Math.abs(Math.sin(phase))*3-1.5)+w*Math.sin(time*4+i)*1.6;
        ctx.save();boardFrame(ctx,...b.p);
        ctx.scale(b.dir*s,s);ctx.lineCap='round';ctx.lineJoin='round';
        if(w>.05){
            ctx.save();ctx.globalAlpha=w*.84;
            for(let j=0;j<3;j++){
                const f=(time*1.32+j/3+i*.21)%1;
                ctx.globalAlpha=w*(1-f);
                ctx.strokeStyle='#bbffff';ctx.lineWidth=2;
                ctx.beginPath();ctx.ellipse(-7-14*f,11,18+13*f,3+5*f,0,.22,Math.PI*1.78);ctx.stroke();
            }
            ctx.restore();
        }
        if(w<.94){
            for(const sign of [-1,1]){
                const k=phase+(sign<0?Math.PI:0),x=sign*5+Math.sin(k)*5;
                const y=19-5*Math.max(0,Math.cos(k))-w*14;
                stroke([[sign*5,8],[x,y]],'#ff9926',3.8);
                duckOval(x+2.6,y,5.7,2.5,'#ff8a0a',.12*Math.sin(k));
            }
        }
        ctx.translate(0,bob+w*4);
        ctx.rotate((1-w)*Math.sin(phase)*.072);
        const down=kid?'#ffcf2b':'#fff7d9';
        shape([[-10,-2],[-24,-8],[-19,3],[-10,9]],kid?'#ffae12':'#2a5768');
        duckOval(-2,2,18,11.7,down);
        if(!kid)duckOval(9,0,8,10,'#db783f',-.34);
        duckOval(-7,1,12,7.4,kid?'#ffed85':'#b8d5df',.23+Math.sin(time*5+i)*.12);
        if(!kid){
            stroke([[-16,1],[-9,4],[-3,4]],'#158ddb',3.6);
            stroke([[-16,4],[-10,7],[-4,7]],'#fff',1.8);
            duckOval(10,-6,7.8,3.8,'#fff');
        }
        ctx.translate(10,-13+(kid?1:0)+Math.sin(time*3.5+i)*.72);
        const crown=kid?'#ffe342':'#20e3af';
        if(kid)shape([[-9,-4],[-9,-13],[-4,-9],[-2,-14],[3,-7]],crown);
        duckOval(0,0,kid?12:10.4,11,crown);
        duckOval(-2,-5,6,3,kid?'#fff7ad':'#72ffe6',-.33);
        if(!kid)duckOval(-3,3,6,5,'#11bba6');
        const bill=kid?'#ff7800':'#ffbd1e';
        if(b.callEnd>(speaker?.c.currentTime??Infinity)){
            shape([[7,0],[20,-2],[18,1],[8,3]],bill);
            shape([[8,3],[18,7],[16,9],[8,6]],bill);
        }else shape([[7,1],[19,2],[17,5],[9,6]],bill);
        if((time+i*.28)%4.1<.12)stroke([[1,-2],[6,-2]],'#101622',2);
        else{circle([3,-2],3.2,'#08142b');circle([4,-3],1.15,'#fff')}
        ctx.restore();
    }
}
function duckStatus(s){
    const f=s.family;
    if(!f)return s.duckMap?'Ducks off · Map learned':'Ducks off';
    if(f.exit)return 'Ducks leaving';
    const n=f.birds.filter(b=>b.wet>.5).length;
    return (f.manual?'Duck preview':'Wooden duck detected '+(s.toy?.present?.point.join(',')||''))+' · '+(n?n+' swimming':'Walking');
}

// Color samples are medians from the centers of the physical markers.
// Keep only RGB values for this camera session. A sample never pins a stop.
function samplePiece(pixels,p,colorIndex){
    const x=Math.round(p[0]/2),y=Math.round(p[1]/2),channels=[[],[],[]];
    for(let j=Math.max(0,y-4);j<=Math.min(scanHeight-1,y+4);j++)
        for(let i=Math.max(0,x-4);i<=Math.min(scanWidth-1,x+4);i++)
            for(let c=0;c<3;c++)channels[c].push(pixels[(j*scanWidth+i)*4+c]);
    const rgb=channels.map(a=>a.sort((a,b)=>a-b)[a.length>>1]);
    if(colorIndex===-1)return rgb;
    if(colorIndex===0)return rgb[0]>175&&rgb[1]>130&&rgb[0]-rgb[2]>20&&rgb[1]-rgb[2]>8?rgb:null;
    return rgb[0]<158&&rgb[1]<160&&rgb[2]<232?rgb:null;
}
function matchYellow(pixels,profiles,map){
    // Match the two observed shades independently. Averaging the samples
    // would lose a shaded piece when the other is in bright light.
    for(let j=0;j<map.length;j++){
        const r=pixels[j*4],g=pixels[j*4+1],b=pixels[j*4+2];
        if(r<174||g<130||r-b<21||g-b<9)continue;
        for(const [R,G,B] of profiles){
            const d=(r-R)**2+(g-G)**2+.65*(b-B)**2+.5*((g-b)-(G-B))**2;
            if(d<1650){map[j]=Math.max(230,map[j]);break}
        }
    }
}
function matchBlack(pixels,profiles,ink,blue){
    const response=new Uint8Array(ink.length);
    for(let j=0;j<ink.length;j++){
        const r=pixels[j*4],g=pixels[j*4+1],b=pixels[j*4+2];
        if(r>165||g>164||b>235)continue;
        for(const [R,G,B] of profiles){
            const d=(r-R)**2+1.5*(g-G)**2+.6*(b-B)**2+((b-g)-(B-G))**2;
            if(d<1560){response[j]=225;break}
        }
    }
    const matches=candidates(response,null,4).filter(q=>q.width2>=7&&q.dense>=70&&q.score>=24);
    for(const q of matches){
        const cx=Math.round(q.p[0]/2),cy=Math.round((q.p[1]-14)/2);
        for(let y=cy-10;y<=cy+10;y++)for(let x=cx-10;x<=cx+10;x++){
            const j=y*scanWidth+x;
            ink[j]=Math.max(ink[j],response[j]);
        }
        maskFootprint(blue,q.p);
    }
    return matches.map(q=>q.p);
}
function separateBlackPieces(state,maps,initial,pixels){
    if(initial)return [];
    const ink=maps[4],blue=maps[1];
    // Map light and white ring highlights can lift navy plastic above
    // the dark threshold. Check compact patches without mistaking the
    // much taller blue-green head of the mallard for a train piece.
    const trained=state.blackRGB?.length?matchBlack(pixels,state.blackRGB,ink,blue):[];
    const cast=new Uint8Array(blue.length);
    for(let j=0;j<cast.length;j++){
        const r=pixels[4*j],g=pixels[4*j+1],b=pixels[4*j+2];
        if(b>145&&b<212&&r>68&&r<140&&g<154&&g>=r-3&&
           g-r<46&&g<b*.81&&b-r>49&&r>b*.39)cast[j]=208;
    }
    for(const m of candidates(cast,null,4)){
        if(m.width2<8||m.dense<99||m.score<39||trained.some(p=>distance(p,m.p)<30))continue;
        const x=Math.round(m.p[0]/2),y=Math.round((m.p[1]-14)/2);
        let width=0,height=0;
        for(let k=-11;k<=11;k++){
            if(cast[y*scanWidth+x+k])width++;
            if(cast[(y+k)*scanWidth+x])height++;
        }
        if(width<12||height<9||height>width*1.42)continue;
        trained.push(m.p);
        for(let row=y-10;row<=y+10;row++)for(let col=x-10;col<=x+10;col++){
            const k=row*scanWidth+col;ink[k]=Math.max(ink[k],cast[k]);
        }
        maskFootprint(blue,m.p);
    }
    // A single glossy piece can have a dark edge and a blue highlight.
    // Classify the whole patch once, using both colors for its footprint.
    const combined=new Uint8Array(ink.length);
    for(let i=0;i<ink.length;i++)combined[i]=Math.max(ink[i],blue[i]);
    const recent=state.sample?.dark[4]??state.pairs[4].markers;
    const tokens=trained.slice();
    for(const m of candidates(combined,null)){
        if(trained.some(p=>distance(p,m.p)<30))continue;
        if(m.dense<66||m.width2<7||m.score<22)continue;
        let navy=0,bright=0,teal=0;
        const cx=Math.round(m.p[0]/2),cy=Math.round((m.p[1]-14)/2);
        for(let y=cy-7;y<=cy+7;y++)for(let x=cx-7;x<=cx+7;x++){
            const j=y*scanWidth+x,k=4*j;
            const r=pixels[k],g=pixels[k+1],b=pixels[k+2];
            if(ink[j]>68)navy++;
            if(g>95&&g>b*.71&&g-r>12)teal++;
            if(blue[j]>68&&(b>214||r<b*.26))bright++;
        }
        // Previous identity only breaks a tie on a live, dense object.
        // An empty cell or a genuine bright blue replacement releases it.
        const known=recent.some(q=>q.score>=20&&distance(q.p,m.p)<26);
        const black=teal<70&&(navy>=65&&navy>bright*.6||known&&bright<85);
        if(black){
            for(let y=cy-10;y<=cy+10;y++)for(let x=cx-10;x<=cx+10;x++){
                const j=y*scanWidth+x;
                ink[j]=combined[j];
            }
            maskFootprint(blue,m.p);
            tokens.push(m.p);
        }else if(bright>90&&teal<40){
            maskFootprint(ink,m.p);
            tokens.push(m.p);
        }
    }
    return tokens;
}
function greenTokenCenters(map,pixels){
    // Classify compact green plastic before the toy can mask rail markers.
    // Under projection its center is much brighter than the mallard's head.
    const centers=[];
    for(const q of candidates(map,null,2)){
        if(q.width2<7||q.dense<68||q.score<21)continue;
        const cx=Math.round(q.p[0]/2),cy=Math.round((q.p[1]-14)/2);
        let bright=0;
        for(let y=cy-6;y<=cy+6;y++)for(let x=cx-6;x<=cx+6;x++){
            const k=(y*scanWidth+x)*4,r=pixels[k],g=pixels[k+1],b=pixels[k+2];
            if(g>=148&&g-r>48&&g>b*.78)bright++;
        }
        if(bright>=48)centers.push(q.p);
    }
    return centers;
}
function markerPeaks(state,maps,i,background=null){
    const peaks=candidates(maps[i],background,i);
    if(i===0){
        // Discard isolated reflections and narrow streaks on printed rails.
        for(let j=peaks.length-1;j>=0;j--){
            if(peaks[j].dense<72||peaks[j].width2<7)peaks.splice(j,1);
        }
    }
    if(i===1){
        // Water can throw a fringe of blue onto the eastern score border.
        for(let j=peaks.length-1;j>=0;j--){
            const [x,y]=peaks[j].p;
            if((x>932&&y>340)||state.pairs[4].markers.some(m=>distance(m.p,peaks[j].p)<32))
                peaks.splice(j,1);
        }
    }
    if(i===2){
        // Blue pieces can have a green fringe when a train passes over one.
        for(let j=peaks.length-1;j>=0;j--){
            if(state.pairs[1].markers.some(m=>distance(m.p,peaks[j].p)<26))peaks.splice(j,1);
        }
    }
    if(i===4){
        const occupied=state.pairs.slice(0,4).flatMap(other=>other.markers);
        for(let j=peaks.length-1;j>=0;j--){
            if(occupied.some(m=>distance(m.p,peaks[j].p)<28))peaks.splice(j,1);
        }
    }
    return peaks;
}
// Measure the color of the printed routes under the actual board light.
// Only the five color-response maps are needed, held in RAM for this run.
function startTrackSample(state,empty=false){
    state.sample={empty,count:0,maps:null,dark:[]};
    state.nextRead=performance.now()+900;
    state.steady=0;
    if(empty){
        for(const pair of state.pairs){
            applyPair(pair,[]);
            pair.run=null;
        }
        touching.clear();
    }
    updateTrackingLabel();
}
function sampleTracks(state,maps){
    const s=state.sample;
    if(!s.maps)s.maps=maps;
    else for(let i=0;i<maps.length;i++){
        const saved=s.maps[i],frame=maps[i];
        for(let j=0;j<frame.length;j++)if(frame[j]>saved[j])saved[j]=frame[j];
    }
    if(++s.count<4)return;
    for(const pair of state.pairs){
        const i=pair.colorIndex,base=s.maps[i];
        if(!s.empty){
            // Keep cutouts for plastic already on the board. Trust compact
            // patches seen in both lighting conditions or very strong ones
            // visible only with light. Retest against the learned background.
            for(const q of markerPeaks(state,maps,i)){
                const dark=s.dark[i].some(m=>m.score>=18&&distance(m.p,q.p)<27);
                if((dark&&q.score>=19)||(q.score>=40&&q.width2>=8&&q.dense>=86))
                    maskFootprint(base,q.p);
            }
        }
        state.background[i]=base;
        if(!s.empty){
            const pins=pair.markers.filter(m=>m.manual);
            for(const m of pins)maskFootprint(base,m.p);
            const seen=markerPeaks(state,maps,i,base);
            findPair(pair,seen,true);
        }
    }
    state.sample=null;
    if(state===live&&state.openingPending){
        state.openingPending=false;startOpening();
    }
    updateTrackingLabel();
}
function scanPieces(state,initial=false){
    const pixels=state.reader.read();
    const maps=colorMaps(pixels,!initial);
    if(!initial&&state.yellowRGB?.length)matchYellow(pixels,state.yellowRGB,maps[0]);
    const tokens=separateBlackPieces(state,maps,initial,pixels);
    const greens=initial?[]:greenTokenCenters(maps[2],pixels);
    tokens.push(...greens);
    let hit=woodenDuck(pixels,state.toy?.present,tokens,state.duckRGB,greens);
    if(!initial&&hit&&state.duckMap&&(!state.toy?.present||distance(hit.crown,state.toy.present.crown)>30)&&
       !crownChanged(state.duckMap,pixels,hit.crown))hit=null;
    if(!initial&&!paused)watchToy(state,hit,pixels);
    const toy=(hit?.partial?null:hit)||(state.toy?.present&&!tokens.some(p=>
        Math.hypot(p[0]-state.toy.present.crown[0],p[1]-14-state.toy.present.crown[1])<26)
        ?state.toy.present:null);
    if(toy){
        // Exclude the physical toy from the rail-marker classifier.
        for(const map of maps){
            // A red rail can be mistaken for the base when it crosses
            // the duck's neck. Also cover the feet below the real crown.
            const [x,y]=toy.crown;
            for(const dy of [46,82,110]){
                for(const dx of [-24,0,24])maskFootprint(map,[x+dx,y+dy+14]);
            }
            for(let k=0;k<=4;k++)
                maskFootprint(map,toy.point.map((v,i)=>v+(toy.crown[i]-v)*k/4+(!i?0:14)));
        }
    }
    if(!initial&&state.lastPixels){
        let changes=0;
        for(let i=0;i<pixels.length;i+=16){
            if(Math.abs(pixels[i]-state.lastPixels[i])+Math.abs(pixels[i+1]-state.lastPixels[i+1])+Math.abs(pixels[i+2]-state.lastPixels[i+2])>105)changes++;
        }
        state.lastPixels.set(pixels);
        if(changes>scanWidth*scanHeight*.012){
            state.steady=0;return;
        }
        if(++state.steady<2)return;
    }
    if(initial)state.lastPixels=pixels.slice();
    if(!initial&&state.sample){sampleTracks(state,maps);return}
    if(!initial&&!paused&&!hit&&!state.toy?.present&&!state.family&&
       !state.toy?.recent.some(Boolean))learnDuckMap(state,pixels);
    for(const pair of state.pairs){
        const i=pair.colorIndex;
        const peaks=markerPeaks(state,maps,i,initial?null:state.background[i]);
        if(initial&&state.sample){
            state.sample.dark[i]=peaks;
            continue;
        }
        findPair(pair,peaks,initial);
        if(initial){
            state.background[i]=maps[i].slice();
            for(const marker of pair.markers)maskFootprint(state.background[i],marker.p);
        }
    }
    updateTrackingLabel();
}
$('crashDemo').onclick=()=>{
    // Same dispatch, collision, rendering and sound as camera tracking.
    // Keep these sample trains separate from any paused physical fleet.
    const pairs=demoPairs.map(([a,b],i)=>{
        const pair=newPair(i);
        applyPair(pair,[a,b].map(id=>({p:boardUnits(stations[id].uv)})));
        return pair;
    });
    live={pairs,demo:true,previousMode:crashMode,previousCount:crashCount};
    crashMode=true;crashCount=0;touching.clear();
    enableBoardAudio();
    enter('follow');updateTrackingLabel();
};
function startFollowing(corners){
    // A profile learned with T is scoped to this camera session.

    const state={openingPending:true,duckRGB:null,reader:boardReader(corners),pairs:pieceColors.map((_,i)=>newPair(i)),
        background:[],steady:0,review:false,choice:0,nextRead:0,delay:0};
    if(parkedFleet){
        state.pairs.forEach((pair,i)=>pair.run=parkedFleet[i]);
        parkedFleet=null;
    }
    live=state;
    reference=null;
    cameraMarks=[];
    camera.srcObject.getVideoTracks()[0].onended=()=>{
        if(live===state){exit();$('message').textContent='Camera disconnected. Reconnect and choose Follow pieces.'}
    };
    startTrackSample(state);
    scanPieces(state,true);
    enter('follow');
}
function trackingText(pair){
    const {name}=pieceColors[pair.colorIndex];
    if(pair.stops.length<2)return name+' · '+pair.stops.length+' of 2 pieces';
    return name+' · '+pair.stops.map(s=>s.label).join(' ↔ ')+(pair.run?.wreck?' · Crashed':pair.run?.waiting?' · Waiting at '+(pair.run.place.label||'signal'):'');
}
function updateTrackingLabel(){
    if(!live)return;
    const samples=live.review&&live.learning?(live.learnColor===-1?'Duck':pieceColors[live.learnColor].name)+' samples '+live.learning.length+' of 2 | ':
        (live.blackRGB?.length?'Black calibrated | ':'')+(live.yellowRGB?.length?'Yellow calibrated | ':'');
    const summary=(opening?'Opening · I to skip | ':'')+(!live.demo?'Piece lights '+(pieceLights?'on':'off')+' | ':'')+samples+(live.duckRGB?'Duck calibrated'+(live.review?' '+live.duckRGB.join(' / '):'')+' | ':'')+(live.sample?'Reading track colors | ':'')+(live.demo?'Crash demo | ':'')+live.pairs.map(trackingText).join(' | ')+(waterEnabled?' | Ocean on':' | Ocean off')+
        (shipsOn&&waterEnabled?' | Ships on':' | Ships off')+(lightsOn?' | City lights on':' | City lights off')+' | '+lightSummary()+' | '+soundStatus()+' | '+signalStatus()+' | '+duckStatus(live);
    if(canvas.getAttribute('aria-label')!==summary)canvas.setAttribute('aria-label',summary);
}
function reviewPieces(){
    const {surface}=live.reader;
    ctx.drawImage(surface,70,45,1490,983.4);
    if(!live.bare&&live.toy?.present){
        const [x,y]=live.toy.present.point,p=[70+x*1.49,45+y*1.49];
        circle(p,30,'black',8);circle(p,30,'#ffb448',4);
        const tx=p[0]>1440?p[0]-101:p[0]+24,ty=p[1]-34;
        ctx.fillStyle='black';ctx.fillRect(tx,ty,77,33);
        ctx.font='bold 22px system-ui';ctx.fillStyle='#ffb448';ctx.fillText('Duck',tx+9,ty+24);
    }
    ctx.font='bold 24px system-ui';
    for(const pair of live.pairs){
        const c=pieceColors[pair.colorIndex];
        if(!live.bare)pair.markers.forEach((marker,j)=>{
            const p=[70+marker.p[0]*1.49,45+marker.p[1]*1.49];
            const n=pair.colorIndex*2+j;
            circle(p,30,'black',8);circle(p,30,c.ink,4);
            if(n===live.choice)circle(p,36,'white',3);
            ctx.fillStyle='black';ctx.fillRect(p[0]+20,p[1]-42,23,29);
            ctx.fillStyle=c.ink;ctx.fillText(String((n+1)%10),p[0]+24,p[1]-19);
        });
        const y=84+pair.colorIndex*146;
        ctx.fillStyle=c.ink;ctx.fillText(c.name,1590,y);
        for(let j=0;j<2;j++){
            const n=pair.colorIndex*2+j;
            ctx.fillStyle=n===live.choice?c.ink:'white';
            ctx.fillText(((n+1)%10)+'   '+(pair.stops[j]?.label||'Click piece'),1590,y+39+37*j,306);
        }
    }
    ctx.fillStyle='white';
    ctx.font='22px system-ui';
    const help=live.learning&&live.learnColor===-1?['Click the center of the',live.learning.length?'lavender wing':'blue-green head',live.sampleError||'','T   Cancel','D   Resume tracking']:
        live.learning?['Click the center of the',(live.learning.length?'second ':'first ')+pieceColors[live.learnColor].name.toLowerCase()+' piece',live.sampleError||'', (live.learnColor===0?'Y':'B')+'   Cancel','D   Resume tracking']:
        ['1–9, 0   Select a piece','Click its position','B   Learn black pieces','Y   Learn yellow pieces','T   Learn duck','H   Toggle markers','D   Resume tracking','R   Rescan     Esc   Stop'];
    help.forEach((s,i)=>ctx.fillText(s,1590,800+34*i,304));
}
function correctPiece([x,y]){
    const p=[(x-70)/1.49,(y-45)/1.49];
    if(!validPoint(p,1000,660))return;
    if(live.learning){
        const i=live.learnColor,rgb=samplePiece(live.lastPixels,p,i);
        if(i===-1){
            const [r,g,b]=rgb,first=live.learning[0];
            if(!first){
                if(g>r+18&&b>g+27&&g<b*.79){live.learning.push({p,rgb});live.sampleError=''}
                else live.sampleError='Try the blue head';
            }else if(p[1]-first.p[1]>=30&&p[1]-first.p[1]<100&&Math.abs(p[0]-first.p[0])<80&&r>g+9&&b>g+34){
                live.duckRGB=[first.rgb,rgb];live.learning=null;live.bare=false;
            }else live.sampleError='Try the wing below';
            updateTrackingLabel();draw();return;
        }
        if(!rgb||live.learning.some(m=>distance(m.p,p)<32)){
            live.sampleError=i===0?'Try a yellow center':'Try a dark piece center';
        }else{
            live.sampleError='';
            live.learning.push({p,rgb});
            if(live.learning.length===2){
                live[i===0?'yellowRGB':'blackRGB']=live.learning.map(m=>m.rgb);
                if(i===4){
                    const blue=live.pairs[1];
                    const keep=blue.markers.filter(q=>!live.learning.some(m=>distance(q.p,[m.p[0],m.p[1]+14])<35));
                    if(keep.length!==blue.markers.length)applyPair(blue,keep);
                }
                // Relearning a color returns any corrected endpoints to automatic tracking.
                for(const marker of live.pairs[i].markers)delete marker.manual;
                for(const m of live.learning)maskFootprint(live.background[i],[m.p[0],m.p[1]+14]);
                live.learning=null;live.bare=false;
            }
        }
        updateTrackingLabel();draw();return;
    }
    const pair=live.pairs[Math.floor(live.choice/2)];
    const markers=pair.markers.slice();
    markers[Math.min(markers.length,live.choice%2)]={p,score:35,manual:true};
    maskFootprint(live.background[pair.colorIndex],p);
    applyPair(pair,markers);
    updateTrackingLabel();draw();
}
function followFrame(){
    if(live.review)return reviewPieces();
    if(live.delay)return;
    ctx.save();
    ctx.beginPath();
    board.corners.forEach(p=>ctx.lineTo(...p));ctx.closePath();ctx.clip();
    beginBoard();
    drawSea(time);
    if(live.sample){balanceBoard();ctx.restore();return}
    if(live.demo||showGuides){
        ctx.save();
        for(const track of tracks)stroke(track.samples.map(p=>toScreen([p.x,p.y])),'#ffe9b956',2);
        for(const stop of stations)circle(mapping(stop.uv),6,'#ffe9b9',2);
        ctx.restore();
    }
    drawStationLights();
    for(const pair of live.pairs){
        const c=pieceColors[pair.colorIndex];
        const age=time-pair.started;
        if(pair.route){
            if(showGuides&&pair.run?.section){
                const r=pair.run;
                const onward=itinerary(r.section.stop,r.ends[r.goal]);
                const pts=[enginePoint(r),...r.path.samples.filter(s=>s.len>r.head).map(s=>[s.x,s.y])];
                if(onward)pts.push(...onward.samples.map(s=>[s.x,s.y]));
                ctx.save();ctx.globalAlpha=.65;stroke(pts.map(toScreen),c.ink,4);ctx.restore();
            }
            if(showGuides||age<(readingMap()?1.35:2.8)){
                ctx.save();
                ctx.globalAlpha=showGuides?.85:readingMap()?clamp((1.35-age)/.8)*.45:clamp((2.8-age)/1.2)*.65;
                stroke(pair.route.samples.map(p=>toScreen([p.x,p.y])),c.ink,3);
                ctx.restore();
            }
            drawRun(pair,c);
        }
        if(showGuides||age<(readingMap()?1.35:2.8)){
            for(const stop of pair.stops)circle(toScreen(stop.point),12,c.ink,3);
        }
    }
    drawWrecks(live.pairs);
    drawPieceLights(live);
    drawFamily(live.family);
    balanceBoard();
    ctx.restore();
    if(!showGuides&&performance.now()<signalNotice){
        ctx.save();ctx.textAlign='center';ctx.font='bold 23px system-ui';
        ctx.fillStyle=crashMode?'#ffbd71':'#8fffc9';
        ctx.fillText(crashMode?'Crash mode on':'Signals on',W/2,H-92);
        ctx.restore();
    }
    const missing=live.pairs.filter(pair=>!pair.route&&(pair.markers.length||pair.run));
    if(missing.length&&!showGuides){
        ctx.save();ctx.textAlign='center';ctx.font='18px system-ui';
        ctx.fillStyle=readingMap()?'#777':'#fff';
        ctx.fillText(missing.map(trackingText).join('    •    ')+'     D   Check pieces',W/2,H-40,W-100);ctx.restore();
    }
    if(showGuides){
        ctx.textAlign='center';ctx.font='22px system-ui';ctx.fillStyle='#fff';
        ctx.fillText(duckStatus(live)+'      Q   Duck preview      H   Piece lights '+(pieceLights?'on':'off')+'      I   Replay intro',W/2,H-139,W-100);
        ctx.fillText(live.pairs.map(trackingText).join('     •     '),W/2,H-65,W-100);
        ctx.fillText('C   '+signalStatus()+'      M   Map mode      − / +   Effects      [ / ]   Board light      '+(live.demo?'Esc   Exit demo':'D   Check pieces      R   Rescan      E   Learn empty tracks      Esc   Stop camera'),W/2,H-28,W-100);
        ctx.fillText(lightSummary()+'      O   Ocean      S   Ships      L   City lights      '+soundStatus()+'      A   Mute      , / .   Volume',W/2,H-102,W-100);
        ctx.textAlign='start';
    }
}
function followTick(now){
    if(live.demo)return;
    if(live.review||now<live.nextRead||document.hidden)return;
    live.nextRead=now+230;
    if(live.delay&&now<live.delay)return;
    if(!stream||!camera.videoWidth||camera.readyState<2)return;
    try{
        if(live.delay)startTrackSample(live);
        scanPieces(live,!!live.delay);
        live.delay=0;
    }catch(error){
        exit();$('message').textContent='Tracking stopped. '+error.message;
    }
}
function followKey(e){
    const k=e.key.toLowerCase();
    if(live.demo&&['r','d','e'].includes(k))return;
    if(live.sample&&k==='d')return;
    if(!live.review&&adjustProjection(e))return;
    if(e.repeat)return;
    if(k==='h'&&!live.review){
        pieceLights=!pieceLights;updateTrackingLabel();
    }else if(k==='q'&&!live.review){
        if(live.family&&!live.family.exit){if(live.toy?.present)live.toy.suppressed=true;sendHome(live)}
        else bringDucks(live,live.toy?.present?.point||[375,338],true);
        updateTrackingLabel();
    }else if(k==='c'&&!live.review){
        crashMode=!crashMode;
        if(crashMode)crashCount=0;
        touching.clear();
        signalNotice=performance.now()+1550;
        updateTrackingLabel();
    }else if((k==='b'||k==='y'||k==='t')&&live.review){
        const colorIndex=k==='t'?-1:k==='b'?4:0;
        live.learning=live.learning&&live.learnColor===colorIndex?null:[];
        live.learnColor=colorIndex;
        live.sampleError='';live.bare=!!live.learning;updateTrackingLabel();
    }else if(k==='d'){
        live.learning=null;
        live.review=!live.review;live.bare=false;
        live.nextRead=performance.now()+700;
        $('screen').style.cursor=live.review?'crosshair':'none';
    }else if(k==='e'&&!live.review){
        live.delay=0;
        startTrackSample(live,true);
    }else if(k==='r'){
        live.learning=null;
        live.review=false;
        $('screen').style.cursor='none';
        live.delay=performance.now()+800;
    }else if(live.review&&/^[0-9]$/.test(k))live.choice=(Number(k)+9)%10;
    else if(live.review&&k==='h')live.bare=!live.bare;
    else if(effectsKey(k))return;
    else if(k==='o')toggleWater();
    else if(k==='g')showGuides=!showGuides;
    else if(k==='v')setView(board.view==='overhead'?'steam':'overhead');
    else if(e.code==='Space'){e.preventDefault();paused=!paused}
    draw();
}

try{
    const saved=JSON.parse(localStorage.getItem(storageKey)||'null');
    if(saved?.version===2)readBoard(saved);

}catch{$('message').textContent='Save a setup file to keep your routes.'}
sprite.onload=draw;
sprite.onerror=()=>{$('message').textContent='Could not load the train artwork.'};
rebuild();sync();requestAnimationFrame(tick);
