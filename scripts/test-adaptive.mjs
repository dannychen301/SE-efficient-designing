import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-adaptive',server:{port:5261,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]

 const item=catalog.find(i=>i.subtype==='LargeBlockGyro')
 for(let y=0;y<25;y++)for(let x=0;x<40;x++)
   g.blocks.push(createBlock(item.type,item.subtype,[x*2,y*2,0],item.dimensions))
  let pending=0,ms,start
 for(const fn of ['loadNativeModel','setModel']){
   const orig=viewport[fn].bind(viewport)
   viewport[fn]=(...args)=>{
     if(fn==='setModel'){ms=null;start=performance.now();return orig(...args)}
     pending++
     return orig(...args).finally(()=>pending--)
   }
 }
 const render=viewport.renderer.render.bind(viewport.renderer)
 viewport.renderer.render=(...args)=>{
   render(...args)
   if(ms===null&&!pending&&!viewport.assembling&&!viewport.coarse)ms=Math.round(performance.now()-start)
 }
 changeQuality("balanced"); placementMode=false
 renderAll(true)

 window.mode=mode=>{changeQuality(mode);viewport.fit()}
 window.zoomIn=()=>{viewport.setParallelProjection(true);viewport.fit();viewport.camera.zoom*=22;viewport.camera.updateProjectionMatrix();viewport.dirty=true}
 window.focusBlock=on=>viewport.selectExisting(on?g.blocks[0].id:undefined,g.id)
 window.mouseCheck=()=>({ms,auto:viewport.adaptive,cache:[...viewport.nativeGeometryCache.keys()].slice(-3),count:g.blocks.length,active:viewport.detail.count,
   triangles:viewport.renderer.info.render.triangles,calls:viewport.renderer.info.render.calls,
   ready:!viewport.assembling&&pending===0,errors:viewport.renderer.info.programs.filter(p=>p.diagnostics?.runnable===false).length})
})()
`
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1800,1100','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/dock-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
let seq=0,sessionId,buffer=''
const callbacks=new Map()
browser.stdio[4].setEncoding('utf8').on('data',chunk=>{
 const lines=(buffer+chunk).split('\0')
 buffer=lines.pop()
 for(const line of lines){
   const event=JSON.parse(line)
   callbacks.get(event.id)?.(event)
 }
})
function call(method,params={}){
 return new Promise((resolve,reject)=>{
   const id=++seq,timer=setTimeout(()=>reject(Error(method)),90000)
   callbacks.set(id,e=>{clearTimeout(timer);callbacks.delete(id);e.error?reject(Error(e.error.message)):resolve(e.result)})
   browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
 })
}
try{
 const {targetId}=await call('Target.createTarget',{url:'about:blank'})
 sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId

 await call('Page.navigate',{url:'http://127.0.0.1:5261/?dock'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 const probe=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value

 async function ready(){
   for(let i=0;i<300;i++){await wait(120);const state=await read();if(state?.ready&&state.ms)return state}
   throw Error('Native model loading timed out')
 }
 const balanced=await ready()
 const labels=await probe("Array.from(document.querySelectorAll('.model-levels button'),b=>b.textContent)")
 assert.deepEqual(labels,['低模','LOD 3','LOD 2','LOD 1','LOD 0','自动'])
 const totals=[]
 for(const mode of ['low','lod3','balanced','lod1','full','balanced']){
   await probe("document.getElementById('"+mode+"-detail').click()")
   const state=await ready()
   assert.equal(state.errors,0)
   totals.push(state.triangles)
 }
 console.log('Low, 3, 2, 1, 0, 2',totals)
 assert.deepEqual(totals.slice(0,5),totals.slice(0,5).sort((a,b)=>a-b))
 assert.equal(totals[5],balanced.triangles)
 assert.ok(totals[1]<totals[2]&&totals[2]<totals[3]&&totals[3]<totals[4])
 await probe('mode("auto")')
 const auto=await ready()
 console.log({balanced,auto})
 assert.ok(!balanced.auto&&auto.auto);assert.ok(auto.triangles>0&&auto.triangles<balanced.triangles)
 await probe('focusBlock(true)');await wait(900)
 const near=await ready()
 console.log({near})
 assert.equal(near.active,1)
 assert.ok(near.triangles>auto.triangles)
 await probe('focusBlock(false)');await wait(500)
 const far=await ready()
 assert.equal(far.active,0)
 assert.equal(far.triangles,auto.triangles)
 assert.equal(far.errors,0)
 await probe('zoomIn()')
 await wait(1300)
 const zoom=await ready()
 console.log({zoom})
 assert.ok(zoom.active>0&&zoom.active<=32&&zoom.errors===0)
 console.log('Selection promotion and restoration passed')
}finally{browser.kill();await server.close()}
