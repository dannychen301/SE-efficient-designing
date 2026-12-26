import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-input',server:{port:5256,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?selection")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const grid=project.grids[0]
 grid.blocks=[-1,0,1].map(x=>createBlock('CubeBlock','LargeBlockArmorBlock',[x*2,0,0],[1,1,1]))
 renderAll(true)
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
     const p=viewport.blocks.get(b.id).getWorldPosition(new Vector3()).project(viewport.camera)
     return [rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]
   })
   const targets=viewport.pickTargets()
   const bits=fn=>grid.blocks.map(b=>Number(fn(b))).join('')
   return {rot:viewport.camera.quaternion.toArray(),targetPos:viewport.controls.target.toArray(),warning:viewport.removal.length,visible:bits(b=>viewport.blocks.get(b.id).visible),target:bits(b=>targets.includes(viewport.blocks.get(b.id))),highlight:bits(b=>viewport.highlighted.has(b.id)),parents:project.components.map(c=>project.components.findIndex(d=>d.id===c.parentId)),points,picked:grid.blocks.map(b=>Number(picked.has(b.id))).join(''),count:grid.blocks.length}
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
 await call('Page.navigate',{url:'http://127.0.0.1:5256/?selection'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 console.log(initial); const [a,b,c]=initial.points

 const send=async(type,button,[x,y],modifiers=0)=>call('Input.dispatchMouseEvent',{type,button,x,y,modifiers,buttons:type==='mouseReleased'?0:{left:1,right:2,middle:4}[button],clickCount:1})
 async function gesture(button,p,q,mod=0,back=false){
   await send('mousePressed',button,p,mod)
   if(button==='right')assert.equal((await read()).warning,1)
   await send('mouseMoved',button,q,mod)
   if(back)await send('mouseMoved',button,p,mod)
   await send('mouseReleased',button,back?p:q,mod)
   await wait(350)
   return read()
 }
 assert.equal((await gesture('left',a.map(v=>v-14),a.map(v=>v+14))).picked,'100')
 assert.equal((await gesture('right',b,c,0,true)).count,3)
 assert.equal((await gesture('right',b,b)).count,2)
 const next=await gesture('middle',b,[b[0]+55,b[1]])
 assert.notDeepEqual(next.rot,initial.rot)
 const pan=await gesture('middle',b,[b[0],b[1]+55],8)
 assert.notDeepEqual(next.targetPos,pan.targetPos)
 assert.equal(pan.count,2)
 console.log('plain box, right drag cancel, warning, delete, orbit, pan OK')
}finally{browser.kill();await server.close()}


