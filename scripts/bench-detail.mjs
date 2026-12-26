import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-detailbench',server:{port:5292,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search.startsWith('?selection'))void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const grid=project.grids[0]
 const mode=new URLSearchParams(location.search).get('mode')
 changeQuality(mode)
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const defs=['LargeBlockArmorBlock','LargeBlockArmorSlope','LargeBlockArmorCorner','LargeBlockBatteryBlock','LargeBlockArmorCornerInv'].map(name=>catalog.find(c=>c.subtype===name))
 grid.blocks=Array.from({length:400},(_,i)=>{
   const d=defs[i%defs.length]
   return createBlock(d.type,d.subtype,[i%20,Math.floor(i/20),0],d.dimensions)
 })
 if(new Set(grid.blocks.map(b=>b.id)).size!==400)throw Error('duplicate block ID')
 const start=performance.now()
 placementMode=false;renderAll(true)
 for(let i=0;i<600;i++){
   if(!viewport.assembling && (mode==='low'||[...viewport.blocks.values()].every(g=>g.children.some(m=>m.userData.nativeModel))))break
   await new Promise(r=>setTimeout(r,30))
 }
 const load=Math.round(performance.now()-start)
 const ready=[...viewport.blocks.values()].filter(g=>g.children.some(m=>m.userData.nativeModel)).length
 const times=[]
 viewport.renderer.render(viewport.scene,viewport.camera)
 const off=viewport.renderer.info.render.calls
 if(location.search.includes('wire'))viewport.setCollisionEnvelopeVisible(true)

 for(let i=0;i<15;i++){
   await new Promise(requestAnimationFrame)
   const t=performance.now()
   viewport.camera.position.x+=.01;viewport.renderer.render(viewport.scene,viewport.camera)
   viewport.renderer.getContext().finish()
   times.push(performance.now()-t)
 }
 const {triangles,calls}=viewport.renderer.info.render
 const frames=[]
 const canvas=document.querySelector('#viewport'),rect=canvas.getBoundingClientRect()
 let tracking=false,prev=0
 canvas.addEventListener('pointerdown',()=>{tracking=true;prev=performance.now()})
 window.addEventListener('pointerup',()=>tracking=false)
 function sample(t){
  if(tracking&&t>prev){frames.push(t-prev);prev=t}
  requestAnimationFrame(sample)
 }
 requestAnimationFrame(sample)
 window.mouseCheck=()=>({off,xy:[rect.left+rect.width/2,rect.top+rect.height/2],cam:viewport.camera.quaternion.toArray(),frames,mode,load,ready,triangles,calls,submitMedian:times.sort((a,b)=>a-b)[7]})
})()
`
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1600,1050','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/selection-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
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
 for(const mode of (process.argv.includes('--wire')?['low','balanced']:['full','balanced','low'])){
  await call('Page.navigate',{url:'http://127.0.0.1:5292/?selection&mode='+mode+(process.argv.includes('--wire')?'&wire':'')})
  let result
  for(let i=0;i<240;i++){
   await wait(200)
   result=(await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
   if(result?.mode===mode)break
  }
  const [x,y]=result.xy
  const event=(type,dx)=>call('Input.dispatchMouseEvent',{type,x:x+dx,y,button:'middle',buttons:type==='mouseReleased'?0:4})
  await event('mousePressed',0)
  for(let i=1;i<=30;i++){await event('mouseMoved',i*4);await wait(20)}
  await event('mouseReleased',120)
  const after=(await call('Runtime.evaluate',{expression:'window.mouseCheck()',returnByValue:true})).result.value
  assert.notDeepEqual(result.cam,after.cam)
  const frames=after.frames.sort((a,b)=>a-b)
  console.log(mode,'load',result.load,'triangles',result.triangles,'calls',result.calls,'off',result.off,'submit',result.submitMedian,'dragMedian',frames[frames.length>>1],'samples',frames.length)
  if(process.argv.includes('--wire'))assert.equal(result.calls-result.off,1)
  assert.equal(result?.ready,mode==='low'?0:400)
 }
}finally{browser.kill();await server.close()}
