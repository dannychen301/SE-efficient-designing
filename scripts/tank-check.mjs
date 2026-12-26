import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-dock',server:{port:5226,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 window.positions=()=>project.grids.flatMap(g=>g.blocks.map(b=>viewport.blocks.get(b.id).getWorldPosition(new Vector3()).toArray()))
 window.mouseCheck=()=>({ref:project.grids.findIndex(g=>!project.joints.some(j=>j.topGridId===g.id)),pos:project.grids.slice(0,2).filter(g=>g.blocks.length).map(g=>viewport.blocks.get(g.blocks[0].id).getWorldPosition(new Vector3()).toArray()),sel:selectionIds().length,b:project.grids[0].blocks[0]?.min,msg:document.querySelector('.transform-dock')?.innerText.slice(-125)||document.querySelector('.toast')?.innerText,form:document.querySelector('.transform-dock')?Object.fromEntries(new FormData(document.querySelector('.transform-dock'))):null})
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
 await call('Page.navigate',{url:'http://127.0.0.1:5226/?dock'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 const probe=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 async function mouse(type,[x,y],buttons,modifiers=0){
   await call('Input.dispatchMouseEvent',{type,x,y,buttons,button:'left',clickCount:1,modifiers})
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
 const handle=(axis,f)=>probe(`(()=>{
   const el=document.querySelector('[data-handle=${axis}]')
   if(!el)return null
   const r=el.ownerSVGElement.getBoundingClientRect(),p=el.getPointAtLength(el.getTotalLength()*${f})
   return [r.left+p.x,r.top+p.y]
 })()`)
 async function drag(rotating){
   const start=await handle('Y',rotating?.06:.75)
   assert.ok(start,'missing Y handle');console.log('starting Y',start)
   const points=[]
   for(let i=1;i<=12;i++)points.push(rotating?await handle('Y',.06+i/48):[start[0],start[1]-Number(process.env.DOCK_STEP||5)*i])
   await mouse('mouseMoved',start,0)
   await mouse('mousePressed',start,1)
   for(const p of points)await mouse('mouseMoved',p,1)
   await mouse('mouseReleased',points.at(-1),0)
   await wait(250)
   const state=await read()
   console.log('after drag',state.form)
   return state
 }
 const {root}=await call('DOM.getDocument',{})
 const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector:'#file-blueprint'})
 await call('DOM.setFileInputFiles',{nodeId,files:[process.env.BP]})
 await wait(1600)
 console.log(await read())
 await click(await probe("(()=>{const r=document.querySelector('.component .assembly-name').getBoundingClientRect();return [r.x+10,r.y+8]})()"))
 console.log(await read())
 const positions=()=>probe('window.positions()')
 const original=await positions()
 assert.equal(original.length,1499)
 function check(actual,expected){
   assert.equal(actual.length,expected.length)
   const error=Math.max(...actual.map((p,i)=>Math.hypot(...p.map((v,k)=>v-expected[i][k]))))
   console.log('Max position error (m)',error)
   assert.ok(error<1e-5)
 }
 let moved
 for(const label of ['移动','旋转']){
   await click(label)
   const {form}=await drag(label==='旋转')
   await click('应用')
   const r=await read();console.log(r)
   assert.ok(!r.form)
   if(label==='移动'){
     assert.ok(+form.Y)
     moved=await positions()
     check(moved,original.map(([x,y,z])=>[x,y+.5*form.Y,z]))
   }else{
     assert.equal(+form.turn,90)
     const [a,,b]=r.pos[1]
     check(await positions(),moved.map(([x,y,z])=>[a+z-b,y,b-x+a]))
   }
 }
 for(const expected of [moved,original]){
   await click(await probe("(()=>{const r=document.querySelector('#undo').getBoundingClientRect();return [r.x+8,r.y+8]})()"))
   check(await positions(),expected)
 }
}finally{browser.kill();await server.close()}
