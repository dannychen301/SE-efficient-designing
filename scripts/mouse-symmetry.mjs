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
 grid.blocks=[0].map(x=>createBlock('CubeBlock','LargeBlockArmorBlock',[x*2,0,0],[1,1,1]))
 placementMode=true;viewport.setPlacementMode(true);renderAll(true)
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
 window.locate=(label,index)=>{
  const element=index===undefined?[...document.querySelectorAll('button')].find(b=>b.textContent===label||b.title===label):document.querySelectorAll('.tree-row.component .assembly-name')[index]
  if(!element)return null
  element.scrollIntoView({block:'nearest'})
  const r=element.getBoundingClientRect()
  return [r.x+r.width/2,r.y+r.height/2]
 }
 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const points=grid.blocks.map(b=>{
     const p=viewport.blocks.get(b.id).getWorldPosition(new Vector3()).add(new Vector3(1.25,0,0)).project(viewport.camera)
     return [rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]
   })
   return {native:catalog.filter(d=>d.collision?.length).length,placementMode,hover:lastPlacementHover,readout:document.getElementById("placement-readout").textContent,points,step:planeStep,symmetricBuild,planes:grid.symmetry,ghosts:viewport.mirrored.length,blocks:grid.blocks.map(b=>b.min)}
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

 let [x,y]=initial.points[0]
 async function key(k){
   for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key:k,code:k==='Escape'?k:'Key'+k.toUpperCase()})
   await wait(100)
 }
 async function click(button='left'){
   for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button,clickCount:1,buttons:type==='mousePressed'?button==='left'?1:2:0})
   await wait(200)
 }
 async function strip(id){
   const result=await call('Runtime.evaluate',{expression:`(()=>{const b=document.getElementById('${id}'==='term-close'?'term-close':'')||document.querySelector('.key-strip [data-command="${id}"]'),r=b.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`,returnByValue:true})
   const [x,y]=result.result.value
   for(const type of ['mouseMoved','mousePressed','mouseReleased'])await call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1,buttons:type==='mousePressed'?1:0})
   await wait(200)
 }
 await strip('cycle-symmetry')
 assert.equal((await read()).step,0)
 await click()
 console.log(await read())
 assert.equal((await read()).planes.X,0)
 await strip('toggle-symmetry');assert.equal((await read()).symmetricBuild,false)
 await key('n');assert.equal((await read()).symmetricBuild,true)
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+2,y})
 await wait(180)
 console.log(await read())
 assert.equal((await read()).ghosts,1)
 await click()
 assert.deepEqual((await read()).blocks.map(b=>b[0]).sort(),[-1,0,1])
 const placed=await read()
 ;[x,y]=placed.points[placed.blocks.findIndex(p=>p[0]===1)]
 await click('right')
 assert.equal((await read()).blocks.length,1)
 assert.ok((await read()).placementMode)
 ;[x,y]=initial.points[0]
 await click()
 assert.equal((await read()).blocks.length,3)
 await key('m');await click('right')
 assert.equal((await read()).blocks.length,3)
 assert.equal((await read()).planes.X,undefined)
 for(let i=0;i<7;i++){await key('m');assert.equal((await read()).step,i===6?-1:i)}
 console.log('M cycle, left/right plane, N, mirrored ghost and placement passed')
 await strip('open-terminal')
 assert.equal((await call('Runtime.evaluate',{expression:'document.querySelector("#terminal").open'})).result.value,true)
 await strip('term-close')
}finally{browser.kill();await server.close()}


