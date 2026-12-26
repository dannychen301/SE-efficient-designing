import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-placebench',server:{port:5267,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search.startsWith('?selection'))void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const grid=project.grids[0]
 const width=Number(new URLSearchParams(location.search).get('width'))||25
 grid.blocks=Array.from({length:width*width},(_,i)=>createBlock('CubeBlock','LargeBlockArmorBlock',[0,Math.floor(i/width)-(width>>1),i%width-(width>>1)],[1,1,1]))
 placementMode=true;viewport.setPlacementMode(true);renderAll(true)
 while(viewport.assembling)await new Promise(r=>setTimeout(r,100))
 await new Promise(r=>setTimeout(r,800))
 const first=viewport.blocks.get(grid.blocks[0].id)
 let start=0,ms=0
 const canvas=document.querySelector('#viewport')
 window.addEventListener('pointerup',()=>{start=performance.now()},true)
 canvas.addEventListener('pointerup',()=>{ms=performance.now()-start},true)
 window.locate=(label,index)=>{
  const element=index===undefined?[...document.querySelectorAll('button')].find(b=>b.textContent===label||b.title===label):document.querySelectorAll('.tree-row.component .assembly-name')[index]
  if(!element)return null
  element.scrollIntoView({block:'nearest'})
  const r=element.getBoundingClientRect()
  return [r.x+r.width/2,r.y+r.height/2]
 }
 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const points=[grid.blocks.length===width*width?grid.blocks[width*width>>1]:grid.blocks.at(-1)].map(b=>{
     const p=viewport.blocks.get(b.id).getWorldPosition(new Vector3()).add(new Vector3(1.25,0,0)).project(viewport.camera)
     return [rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]
   })
   return {points,ms,count:grid.blocks.length,retained:first===viewport.blocks.get(grid.blocks[0].id),patches:[...viewport.blocks.values()].filter(n=>n.children.some(c=>c.userData.mountPoint)).length}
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
 await call('Page.navigate',{url:'http://127.0.0.1:5267/?selection&width='+(process.argv[2]||25)})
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
 for(let i=1;i<=4;i++){
   ;[x,y]=(await read()).points[0]
   await click()
   const state=await read()
   console.log(state)
   assert.equal(state.retained,true)
   assert.equal(state.patches,0)
   assert.equal(state.count,initial.count+i)
 }
}finally{browser.kill();await server.close()}


