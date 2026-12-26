import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-selection',server:{port:5217,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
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
   return {visible:bits(b=>viewport.blocks.get(b.id).visible),target:bits(b=>targets.includes(viewport.blocks.get(b.id))),highlight:bits(b=>viewport.highlighted.has(b.id)),parents:project.components.map(c=>project.components.findIndex(d=>d.id===c.parentId)),points,picked:grid.blocks.map(b=>Number(picked.has(b.id))).join(''),count:grid.blocks.length}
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
 await call('Page.navigate',{url:'http://127.0.0.1:5217/?selection'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 console.log(initial); const [a,b,c]=initial.points
 async function drag(start,end,modifiers,expected){
   const send=(type,[x,y],buttons)=>call('Input.dispatchMouseEvent',{type,x,y,buttons,button:'left',clickCount:1,modifiers})
   await send('mouseMoved',start,0)
   await send('mousePressed',start,1)
   if(end!==start)await send('mouseMoved',end,1)
   await send('mouseReleased',end,0)
   await wait(200)
   const state=await read()
   console.log({modifiers,expected,actual:state.picked})
   assert.equal(state.picked,expected)
   assert.equal(state.count,3)
   assert.deepEqual(state.points,initial.points,'camera moved')
 }
 const box=(p,q)=>[[-1,-1],[1,1]].map(([sign])=>p.map((v,i)=>(sign<0?Math.min:Math.max)(v,q[i])+sign*8))
 await drag(a,a,2,'100')
 await drag(b,b,2,'110')
 await drag(a,a,2,'010')
 await drag(...box(b,c),8,'011')
 await drag(...box(a,a),10,'111')
 await drag(...box(a,b).reverse(),8,'110')
 const locate=async(label,index)=> (await call('Runtime.evaluate',{expression:'window.locate('+JSON.stringify(label)+','+index+')',returnByValue:true})).result.value
 const mouse=(type,[x,y],buttons)=>call('Input.dispatchMouseEvent',{type,x,y,buttons,button:'left',clickCount:1})
 async function click(label,index){
   const pos=await locate(label,index)
   assert.ok(pos,label)
   await mouse('mouseMoved',pos,0);await mouse('mousePressed',pos,1);await mouse('mouseReleased',pos,0)
   await wait(240)
 }
 async function check(label,visible,highlight){
   const state=await read()
   console.log(label,state.visible,state.target,state.highlight,state.parents)
   assert.equal(state.visible,visible)
   assert.equal(state.target,visible)
   if(highlight)assert.equal(state.highlight,highlight)
 }
 await drag(...box(a,a),10,'110')
 await click('建组件')
 await click('创建组件')
 await check('create','111','110')
 await click('隐藏 组件 2')
 await check('hide','001')
 await click('显示 组件 2')
 await check('show','111')
 await click('切换隔离 组件 2')
 await check('isolate','110')
 await click('全部显示')
 await check('restore','111')
 await drag(...box(c,c),8,'001')
 await click('建组件')
 await click('创建组件')
 await check('child','111','001')
 assert.deepEqual((await read()).parents,[-1,0,1])
 const source=await locate('',2),dest=await locate('',0)
 await mouse('mouseMoved',source,0)
 await mouse('mousePressed',source,1)
 for(let t=1;t<=10;t++){
   await mouse('mouseMoved',source.map((x,i)=>x+(dest[i]-x)*t/10),1)
   await wait(40)
 }
 await mouse('mouseMoved',dest,1);await mouse('mouseMoved',dest,1);await wait(140);await mouse('mouseReleased',dest,0)
 await wait(300)
 await check('reparent','111','001')
 assert.deepEqual((await read()).parents,[-1,0,0])
}finally{browser.kill();await server.close()}


