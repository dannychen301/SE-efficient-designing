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
 const grid=project.grids[0]
 grid.blocks=[-1,0,1].map(x=>createBlock('CubeBlock','LargeBlockArmorBlock',[x*2,0,0],[1,1,1]))
 renderAll(true)
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))

 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const points=project.grids[0].blocks.map(b=>{
     const p=viewport.blocks.get(b.id).getWorldPosition(new Vector3()).project(viewport.camera)
     return [rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]
   })
   const panel=document.querySelector('.transform-dock')
   const bounds=panel?.getBoundingClientRect()
   const clipped=points.filter(([x,y])=>bounds&&x>=bounds.left&&x<=bounds.right&&y>=bounds.top&&y<=bounds.bottom)
   return {points,clipped,rect:rect.toJSON(),bounds:bounds?.toJSON(),modal:!!document.querySelector('.modal-backdrop'),form:panel?Object.fromEntries(new FormData(panel)):null,blocks:project.grids[0].blocks.map(b=>[...b.min,b.forward,b.up])}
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
 await click(initial.points[1],2)
 await click('移动')
 const opened=await read()
 console.log('dock',opened)
 assert.ok(opened.bounds&&!opened.modal,'view blocked by modal')
 assert.ok(Math.abs(opened.bounds.right-opened.rect.right)<=20 && Math.abs(opened.bounds.bottom-opened.rect.bottom)<=20,'not docked')
 assert.equal(opened.clipped.length,0,'model center covered')
 const move=await drag(false)
 assert.ok(+move.form.Y>0)
 assert.deepEqual(move.blocks,initial.blocks)
 await click('取消')
 assert.deepEqual((await read()).blocks,initial.blocks)
 await click('移动')
 const shift=await drag(false)
 await click('应用')
 assert.equal((await read()).blocks[1][1],+shift.form.Y)
 await click('旋转')
 const spin=await drag(true)
 assert.equal(spin.form.axis,'Y')
 assert.equal(Math.abs(+spin.form.turn),90)
 await click('应用')
 assert.notEqual((await read()).blocks[1][3],'Forward')
 await click('复制')
 const copy=await drag(false)
 assert.ok(+copy.form.Y>0)
 await click('应用')
 const final=await read()
 assert.equal(final.blocks.length,4)
 assert.equal(final.blocks[3][1],+shift.form.Y+Number(copy.form.Y))
 await click('移动')
 const y=await probe("(()=>{const r=document.querySelector('.transform-dock [name=Y]').getBoundingClientRect();return [r.x+10,r.y+10]})()")
 await click(y)
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2,windowsVirtualKeyCode:65})
 await call('Input.insertText',{text:String(-copy.form.Y)})
 await click('应用')
 const invalid=await read()
 assert.deepEqual(invalid.blocks,final.blocks)
 assert.ok(invalid.bounds && await probe("document.querySelector('.transform-dock output').textContent.includes('占用')"),'missing overlap warning')
 await click('取消')
 console.log('Mouse move/cancel/rotate/copy passed',final.blocks)
}finally{browser.kill();await server.close()}


