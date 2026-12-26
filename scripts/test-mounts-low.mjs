import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-term',server:{port:5284,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]
 g.blocks=[0,1].map(i=>({...createBlock('CubeBlock','LargeBlockArmorBlock',[i*4,0,0],[1,1,1]),name:'Rotor '+i,showInTerminal:i===0}))
 placementMode=false;renderAll(true)

 const armor=catalog.find(i=>i.subtype==='LargeBlockArmorBlock')
 chooseBuildItem(armor)

 window.testMounts=()=>{
   const failures=[],empty=[],batteries=[]
   let faces=0,points=0
   const saved=activeCatalog,blocks=g.blocks
   for(const item of catalog){
     const b=createBlock(item.type,item.subtype,[0,0,0],item.dimensions)
     const mounts=mountPointsFor(item)
     g.size=item.size;activeCatalog=item;placementMountFaceAuto=false
     if(!mounts.length)empty.push(item.subtype)
     if(item.type==='BatteryBlock')batteries.push([item.subtype,mounts.length])
     if(mounts.length&&!mounts.some(p=>p.face===defaultMountFace(item)))failures.push([item.subtype,'default'])
     const armor=createBlock('CubeBlock',item.size+'BlockArmorBlock',[0,0,0],[1,1,1])
     for(const face of new Set(mounts.map(p=>p.face))){
       faces++
       const normal=DIRECTIONS[face]
       placementMountFace=face
       armor.min=[0,0,0];g.blocks=[armor]
       const test=resolvePlacementCandidate(g.id,armor.id,normal.map(v=>-v),[0,0,0])
       if(!test.valid)failures.push([item.subtype,face,test.reason])
       for(const point of mounts.filter(p=>p.face===face)){
         points++
         const corners=mountPointCorners(b,point)
         const c=normal.map((v,k)=>v?corners[0][k]+Math.min(0,v):Math.floor((corners[0][k]+corners[2][k])/2))
         armor.min=c
         const extent=blockExtents(b)
         if(c.some((v,i)=>!normal[i]&&(v<0||v>=extent[i])))failures.push([item.subtype,face,'outside',c,extent])
         if(!c.every(Number.isFinite)||mountAreaOverlapScore(b,face,armor,oppositeMountFace(face),normal)<=0)failures.push([item.subtype,face,point])
       }
     }
   }
   g.blocks=blocks;g.size="Large";activeCatalog=saved;placementMountFaceAuto=true;placementMountFace=defaultMountFace(saved)
   return {count:catalog.length,faces,points,empty,batteries,failures}
 }
 window.battery=()=>chooseBuildItem(catalog.find(i=>i.subtype==='LargeBlockBatteryBlock'))
 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const p=viewport.blocks.get(g.blocks[1].id).localToWorld(new Vector3(0,0,0)).project(viewport.camera)
   return {triangles:viewport.renderer.info.render.triangles,calls:viewport.renderer.info.render.calls,low:viewport.lowDetail,assets:viewport.nativeAssets.size,last:g.blocks.at(-1).subtype,variant:activeCatalog.subtype,groups:variants.size,zoom:viewport.camera.zoom,dist:viewport.camera.position.length(),hover:lastPlacementHover?.blockId,rot:placementRotationSteps,cam:viewport.camera.quaternion.toArray(),count:g.blocks.length,xy:[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2],idx:g.blocks.findIndex(b=>b.id===selectedBlockId),mark:!!viewport.terminalOutline,selected:termList.querySelector('[aria-pressed=true]')?.firstChild.textContent,station:g.isStatic,group:g.groupEdits?.[0],off:g.blocks.every(b=>b.enabled===false),opacity:slider.value}
 }
})()
`
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1366,840','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/dock-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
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
 await call('Page.navigate',{url:'http://127.0.0.1:5284/?dock'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 const probe=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 async function mouse(type,[x,y],buttons,modifiers=0){
   await call('Input.dispatchMouseEvent',{type,x,y,buttons,button:type==='mouseMoved'?'none':'left',clickCount:1,modifiers})
 }
 async function click(label,modifiers=0){
   const point=Array.isArray(label)?label:await probe(`(()=>{
     const el=Array.from(document.querySelectorAll('.part-tools button,.transform-dock button')).find(b=>b.textContent.trim()===${JSON.stringify(label)})
     if(!el)return null
     const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
     if(!el.contains(document.elementFromPoint(x,y)))el.scrollIntoView({block:'center'})
     const t=el.getBoundingClientRect()
     return [t.x+t.width/2,t.y+t.height/2]
   })()`)
   assert.ok(point,'not found '+label)
   await mouse('mouseMoved',point,0,modifiers)
   await mouse('mousePressed',point,1,modifiers)
   await mouse('mouseReleased',point,0,modifiers)
   await wait(300)
 }
 const at=async sel=>click(await probe("(()=>{const e=document.querySelector('"+sel+"');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"))
 const key=async code=>{
   for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,code,key:code.slice(-1).toLowerCase()})
   await wait(200)
 }

 const audit=await probe('window.testMounts()')
 console.log(audit?.count,audit?.faces,audit?.points,audit?.failures.length,audit?.failures.slice(0,6))
 assert.ok(audit.count>1000)
 await probe('window.battery()')
 await wait(500)
 await mouse('mouseMoved',initial.xy,0)
 await wait(300)
 await click(initial.xy)
 assert.equal((await read()).last,'LargeBlockBatteryBlock')
 await key('Digit0')
 await wait(900)
 const full=await read()
 await at('#display-button')
 await at('#low-detail')
 await wait(300)
 assert.equal((await read()).low,true)
 assert.equal((await read()).assets,0)
 const lite=await read()
 console.log('full',full.triangles,full.calls,'lite',lite.triangles,lite.calls)
 assert.ok(lite.triangles<full.triangles)
 await call('Page.reload')
 await wait(1800)
 const state=await read()
 console.log(state)
 assert.ok(state.low&&state.assets===0&&state.groups>100)
 await at('#display-button')
 await at('#full-detail')
 for(let i=0;i<50&&!(await read()).assets;i++)await wait(250)
 assert.ok(!(await read()).low&&(await read()).assets>0)
 assert.equal(audit.failures.length,0)
}finally{browser.kill();await server.close()}





