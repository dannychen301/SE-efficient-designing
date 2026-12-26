import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-symmetry',server:{port:5234,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?selection")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const grid=project.grids[0]
 grid.blocks=Array.from({length:9},(_,i)=>i).map(x=>createBlock('CubeBlock','LargeBlockArmorBlock',[0,Math.floor(x/3)-1,x%3-1],[1,1,1]))
 placementMode=true;viewport.setPlacementMode(true);renderAll(true)
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
 window.locate=(label,index)=>{
  const element=index===undefined?[...document.querySelectorAll('button')].find(b=>b.textContent===label||b.title===label):document.querySelectorAll('.tree-row.component .assembly-name')[index]
  if(!element)return null
  element.scrollIntoView({block:'nearest'})
  const r=element.getBoundingClientRect()
  return [r.x+r.width/2,r.y+r.height/2]
 }
 window.resumePlacement=(pair=false)=>{
   if(pair){
    activeCatalog=catalog.find(c=>c.subtype==='LargeBlockFloorCenter')
    for(const pack of activeCatalog.dlcs??[])enabledPacks.add(pack)
    placementMountFace=defaultMountFace(activeCatalog)
   }
   placementMode=true;viewport.setPlacementMode(true);renderAll(false)}
 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const grid=project.grids[0]
   const points=grid.blocks.map(b=>{
     const p=viewport.blocks.get(b.id).getWorldPosition(new Vector3()).add(new Vector3(1.25,0,0)).project(viewport.camera)
     return [rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]
   })
   return {models:viewport.mirrored.map(m=>[m.userData.subtype,m.children.some(c=>c.userData.nativeModel)]),types:grid.blocks.map(b=>b.subtype),selectedBlockId,placementMode,hover:lastPlacementHover,readout:document.getElementById("placement-readout").textContent,points,step:planeStep,symmetricBuild,planes:grid.symmetry,ghosts:viewport.mirrored.length,blocks:grid.blocks.map(b=>b.min)}
 }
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
 await call('Page.navigate',{url:'http://127.0.0.1:5234/?selection'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')

 let [x,y]=initial.points[4]
 async function key(k){
   for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key:k,code:k.length===1?'Key'+k.toUpperCase():k})
   await wait(100)
 }
 async function click(button='left'){
   for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button,clickCount:1,buttons:type==='mousePressed'?button==='left'?1:2:0})
   await wait(200)
 }

 const at=async i=>{[x,y]=(await read()).points[i]}
 for(const n of [2,3]){
   if(n===2){await key('m');await click()}
   await at(4)
   for(let j=0;j<2*n-1;j++)await key('m')
   await click()
   console.log('planes',(await read()).planes)
   await at(8)
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
   await wait(300)
   const state=await read()
   console.log(state.readout,state.ghosts)
   assert.equal(state.ghosts,2**n-1)
   await click()
   const placed=await read()
   assert.equal(placed.blocks.length,9+2**n)
   for(const a of [-1,1])for(const b of [-1,1])for(const c of n===2?[1]:[-1,1])
     assert.ok(placed.blocks.some(v=>v.join()===[a,b,c].join()))
   await key('Escape')
   await at(9);await click()
   assert.ok((await read()).selectedBlockId)
   await key('Delete')
   assert.deepEqual((await read()).blocks,initial.blocks)
   console.log(n,'planes add and delete OK')

   if(n===2)await call('Runtime.evaluate',{expression:'window.resumePlacement()'})
 }

 await call('Runtime.evaluate',{expression:'window.resumePlacement(true)'})
 await at(8)
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
 await wait(1600)
 const pair=await read()
 console.log(pair.readout,pair.models)
 assert.equal(pair.models.length,7)
 assert.equal(pair.models.filter(([v])=>v==='LargeBlockFloorCenterMirrored').length,4)
 assert.ok(pair.models.every(([,ready])=>ready))
 await click()
 const landed=await read()
 assert.deepEqual(landed.types.slice(10),pair.models.map(m=>m[0]))
 await key('Escape');await key('n')
 await at(9);await click();await key('Delete')
 assert.equal((await read()).blocks.length,16)
 const undo=async()=>{
   const result=await call('Runtime.evaluate',{expression:'window.locate("撤销 Ctrl+Z")',returnByValue:true})
   ;[x,y]=result.result.value
   await click()
 }
 await undo()
 assert.equal((await read()).blocks.length,17)
 await key('n')
 await at(9);await click();await key('Delete')
 assert.deepEqual((await read()).blocks,initial.blocks)
 await undo()
 assert.deepEqual((await read()).types,landed.types)
 console.log('Paired native ghosts, N off, group delete and undo OK')
 const report=await call('Runtime.evaluate',{expression:`(()=>{
   document.querySelector('[title^="查看后台性能"]').click()
   const p=sedePerf.snapshot()
   const panel=document.querySelector('.perf-panel')
   const visible=panel.open && panel.innerText.includes('P95')
   panel.querySelectorAll('button')[2].click()
   return {visible,summary:p.summary,action:p.actions.find(a=>a.stages.place),clear:sedePerf.snapshot().actions.length}
 })()`,returnByValue:true})
 const data=report.result.value
 console.log(data)
 assert.ok(data.visible && data.summary.renderSubmit && data.action?.stages.edit!==undefined && data.clear===0)
}finally{browser.kill();await server.close()}
