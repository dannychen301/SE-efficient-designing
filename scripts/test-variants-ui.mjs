import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-term',server:{port:5281,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]
 g.blocks=[0,1].map(i=>({...createBlock('CubeBlock','LargeBlockArmorBlock',[i*4,0,0],[1,1,1]),name:'Rotor '+i,showInTerminal:i===0}))
 placementMode=false;renderAll(true)

 const armor=catalog.find(i=>i.subtype==='LargeBlockArmorBlock')
 chooseBuildItem(armor)

 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const p=viewport.blocks.get(g.blocks[1].id).localToWorld(new Vector3(0,0,0)).project(viewport.camera)
   return {variant:activeCatalog.subtype,groups:variants.size,zoom:viewport.camera.zoom,dist:viewport.camera.position.length(),hover:lastPlacementHover?.blockId,rot:placementRotationSteps,cam:viewport.camera.quaternion.toArray(),count:g.blocks.length,xy:[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2],idx:g.blocks.findIndex(b=>b.id===selectedBlockId),mark:!!viewport.terminalOutline,selected:termList.querySelector('[aria-pressed=true]')?.firstChild.textContent,station:g.isStatic,group:g.groupEdits?.[0],off:g.blocks.every(b=>b.enabled===false),opacity:slider.value}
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
   const id=++seq,timer=setTimeout(()=>reject(Error(method)),15000)
   callbacks.set(id,e=>{clearTimeout(timer);callbacks.delete(id);e.error?reject(Error(e.error.message)):resolve(e.result)})
   browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
 })
}
try{
 const {targetId}=await call('Target.createTarget',{url:'about:blank'})
 sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
 await call('Page.navigate',{url:'http://127.0.0.1:5281/?dock'})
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

 console.log(initial)
 assert.ok(initial.groups>0)
 const wheel=async ([x,y],modifiers,deltaY=120)=>{
   await call('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaY,deltaX:0,modifiers})
   await wait(300)
 }
 await wait(500);await mouse('mouseMoved',initial.xy,0);await wait(400)
 await key('KeyR')
 const a=await read();console.log(a.hover)
 await wheel(initial.xy,1)
 const b=await read()
 console.log(b)
 assert.equal(b.variant,'LargeBlockArmorSlope')
 assert.ok(b.hover && b.hover===a.hover)
 assert.equal(b.rot,a.rot)
 assert.equal(b.zoom,a.zoom);assert.equal(b.dist,a.dist)
 assert.ok(await probe("!document.querySelector('.variant-strip').hidden"))
 await wheel(initial.xy,1,-120)
 assert.equal((await read()).variant,'LargeBlockArmorBlock')
 await click(initial.xy)
 assert.equal((await read()).count,3)
 await wheel(initial.xy,8)
 assert.equal(await probe("JSON.parse(localStorage.getItem('sede.buildToolbar.1')).page"),1)
 await wheel(initial.xy,0)
 const c=await read()
 assert.ok(c.zoom!==b.zoom || c.dist!==b.dist)
 await key('KeyG')
 await at('#build-menu input')
 await call('Input.insertText',{text:'LargeBlockArmorBlock'})
 await wait(300)
 await at('.build-items button')
 await key('Digit1')
 await at('#build-menu header button')
 await key('Digit1')
 const xy=await probe("(()=>{const r=document.querySelector('.center .build-bar .build-slot').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
 await mouse('mouseMoved',xy,0);await wheel(xy,0)
 console.log(await read())
 assert.equal((await read()).variant,'LargeBlockArmorSlope')
 assert.equal(await probe("JSON.parse(localStorage.getItem('sede.buildToolbar.1')).pages[9]"),'CubeBlock/LargeBlockArmorSlope/Large')
}finally{browser.kill();await server.close()}




