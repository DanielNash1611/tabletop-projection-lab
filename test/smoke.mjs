// Run with Node 20+. Simulate browser events without a real screen or webcam.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read = file => readFileSync(new URL('../'+file, import.meta.url),'utf8');
const html = read('index.html');
const noop = ()=>{};
const events = {};
const context2D = new Proxy({
    createImageData: (w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    createLinearGradient: ()=>({addColorStop:noop}),
    createRadialGradient: ()=>({addColorStop:noop}),
    measureText: ()=>({width:42})
}, {get:(o,k)=>o[k]??noop});
const node = ()=>({
    width:1920,height:1080,children:[],style:{setProperty:noop},
    append(child){this.children.push(child)}, replaceChildren:noop,
    setAttribute:noop,getAttribute:noop,addEventListener:noop,
    getContext:()=>context2D,classList:{remove:noop,add:noop,toggle:noop},
    requestFullscreen(){document.fullscreenElement=this;return Promise.resolve()},
    play:async()=>{}
});
const ids = new Map(Array.from(html.matchAll(/ id="([^"]+)"/g),m=>[m[1],node()]));
const document = {body:node(),querySelector:node,createElement:node,getElementById:id=>ids.get(id),
    addEventListener:noop,exitFullscreen(){this.fullscreenElement=null;return Promise.resolve()}};
const storage=new Map();
let captures=0,stops=0;
const cameraTrack={stop(){stops++},getSettings:()=>({deviceId:'test'})};
const navigator={mediaDevices:{
    async getUserMedia(config){
        assert.equal(config.audio,false);captures++;
        return {getTracks:()=>[cameraTrack],getVideoTracks:()=>[cameraTrack]};
    },enumerateDevices:async()=>[]
}};
const ctx=vm.createContext({document,navigator,performance,console,requestAnimationFrame:noop,
    Option:class {},Image:class {naturalWidth=1536},window:{addEventListener:(k,f)=>events[k]=f},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
const run=src=>vm.runInContext(src,ctx);
for(const [,file] of html.matchAll(/<script src="([^"]+)"/g))
    vm.runInContext(read(file),ctx,{filename:file});
const press=key=>events.keydown({key,preventDefault:noop});
assert.equal(run('validCorners(board.corners)'),true);
assert.ok(run('unit.every(p=>distance(inverse(mapping(p)),p)<1e-7)'));
assert.ok(run('stations.every((a,i)=>stations.every((b,j)=>i===j || itinerary(cityStop(i),cityStop(j))?.len>0))'));
assert.throws(()=>run('readBoard({...board,speed:Infinity})'));
run('readBoard({...board, extra:"ignore"});persist()');
assert.ok(!storage.get(run('storageKey')).includes('extra'));
ids.get('crashDemo').onclick();
assert.ok(run('live.demo && live.pairs.length===5 && live.pairs.every(p=>p.route)'));
press('i');press('q');
assert.ok(run('live.family.birds.length===4'));
run('for(let i=0;i<600;i++){time+=.05;dispatch(live.pairs,.05);if(i%100===0)draw()}');
assert.ok(run('crashCount>0'));
press('v');press('g');press('c');press('Escape');
assert.equal(run('mode'),'desk');
assert.equal(captures,0);
await run('openCamera()');
run('stopCamera()');
assert.equal(stops,1);
await run('const pending=openCamera();stopCamera();pending');
assert.equal(stops,2);
assert.ok(run('!camera.srcObject && !stream'));
for(const name of ['quack','cluck','peep','pip','rail','surf','bell','impact']){
    const sound=ctx.railEffect({sampleRate:48000,createBuffer:(_,n)=>{const data=new Float32Array(n);return {getChannelData:()=>data}}},name);
    const samples=sound.getChannelData(0);
    assert.ok(samples.some(x=>x!==0) && samples.every(x=>Math.abs(x)<=1));
}
console.log('Passed alignment, routing, imports, demo, camera lifecycle and sound checks.');
