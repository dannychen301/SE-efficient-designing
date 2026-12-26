import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-drag',server:{port:5263,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?selection")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))

 window.setupDrag=(direction=[0,0,1],cells=[[0,0,0]],remove=false,sym=false,parallel=true)=>{
   project=newProject()
   activeGridId=project.grids[0].id;activeComponentId=project.components[0].id
   const g=project.grids[0]
   g.blocks=cells.map(min=>createBlock('CubeBlock','LargeBlockArmorBlock',min,[1,1,1]))
   symmetricBuild=sym
   if(sym)g.symmetry={X:0}
   reconcileParts(project);renderAll(true)
   viewport.setParallelProjection(parallel);viewport.setView(new Vector3(...direction));viewport.fit()
   viewport.camera.zoom*=.15;viewport.camera.updateProjectionMatrix()
   if(remove){placementMode=false;viewport.setPlacementMode(false)}
   else chooseBuildItem(catalog.find(b=>b.subtype==='LargeBlockArmorBlock'))
 }
 window.setupDrag()
 window.mouseCheck=()=>{
   const grid=project.grids[0],rect=document.querySelector('#viewport').getBoundingClientRect()
   const pos=v=>{const p=new Vector3(...v).multiplyScalar(2.5).addScalar(1.25).applyMatrix4(viewport.flightGrid(grid.id)).project(viewport.camera);return [rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]}
   const xy=pos([0,0,0]),seed=viewport.camera.isPerspectiveCamera?1:0,base=pos([0,0,seed])
   return {active:!!dragBuild,xy,axes:[[1,0,0],[0,1,0],[0,0,1]].map(v=>pos([v[0],v[1],v[2]+seed]).map((x,i)=>x-base[i])),cells:grid.blocks.map(b=>b.min.join(',')),hint:document.querySelector('#placement-readout').textContent,help:document.querySelector('#mouse-help').textContent,msg:document.querySelector('#toast').textContent}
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
   const event=JSON.parse(line);if(event.method==='Runtime.exceptionThrown')console.error(event.params.exceptionDetails.exception?.description)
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
 await call('Runtime.enable')
 await call('Page.navigate',{url:'http://127.0.0.1:5263/?selection'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')

 const evaluate=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 const reset=async(...args)=>{
   await evaluate('window.setupDrag(...'+JSON.stringify(args)+')')
   await wait(250)
 }
 async function drag(delta,area=false,erase=false,key=''){
   const s=await read(),[x,y]=s.xy
   const end=s.xy.map((v,k)=>v+s.axes.reduce((n,a,i)=>n+a[k]*delta[i],0))
   const modifiers=area?10:2
   const send=(type,[x,y],buttons)=>call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':erase?'right':'left',buttons,clickCount:1,modifiers})
   await send('mouseMoved',[x,y],0);await wait(90)
   await send('mousePressed',[x,y],erase?2:1)
   await send('mouseMoved',end,erase?2:1);await wait(80)
   if(key)await call('Input.dispatchKeyEvent',{type:'keyDown',key:key==='Space'?' ':key,code:key,modifiers})
   const preview=await read()
   await send('mouseReleased',end,0);await wait(160)
   const state=await read()
   if(key!=='Escape')assert.match(preview.hint,erase?/删/:/建/)
   if(key==='Space')assert.match(preview.hint,/锁定/)
   return state.cells
 }
 for(const sign of [-1,1]){
   await reset([sign,.55,.6])
   const row=await drag([sign*3,0,0])
   assert.deepEqual(row.sort(),Array.from({length:5},(_,i)=>[i*sign,0,0].join(',')).sort())
 }
 const front=[0,0,1]
 await reset(front,[[0,0,0],[3,0,1]])
 const fill=await drag([3,0,0])
 assert.equal(fill.length,5)
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'z',code:'KeyZ',modifiers:2})
 await wait(150)
 assert.equal((await read()).cells.length,2)
 assert.ok(fill.includes('2,0,1'))
 for(const i of [0,1,2]){
   const v=[0,0,0];v[i]=1
   await reset(v)
   const delta=v.map(n=>n?0:2)
   const panel=await drag(delta,true)
   assert.equal(panel.length,10)
   assert.ok(panel.includes(v.map(n=>n?1:2).join(',')))
 }
 await reset([.65,.75,1])
 await drag([2,1,0],true,false,'Space')
 await reset(front,[[0,0,0]],false,false,false)
 assert.ok((await drag([2,0,0])).includes('2,0,1'))
 const square=Array.from({length:9},(_,i)=>[i%3,Math.floor(i/3),0])
 await reset(front,square,true)
 assert.equal((await drag([2,0,0],false,true)).length,6)
 await reset(front,square,true)
 assert.equal((await drag([2,2,0],true,true,'Escape')).length,9)
 assert.equal((await drag([2,2,0],true,true)).length,0)
 await reset(front,[[-2,0,0],[-1,0,0],[0,0,0],[1,0,0],[2,0,0]],true,true)
 assert.equal((await drag([2,0,0],false,true)).length,0)
 console.log('PASS drag grid')
}finally{browser.kill();await server.close()}
