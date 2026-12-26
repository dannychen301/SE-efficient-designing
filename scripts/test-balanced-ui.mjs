import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-balanced',server:{port:5293,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]
 const types=['LargeBlockArmorBlock','LargeBlockArmorSlope','LargeBlockArmorCorner','LargeBlockArmorCornerInv','LargeHalfArmorBlock','LargeRoundArmor_Slope','LargeBlockBatteryBlock','LargeStator','LargeBlockGyro','LargeBlockSmallGenerator','LargeBlockSmallThrust','LargeBlockLargeThrust']
 const rows=Number(new URLSearchParams(location.hash.slice(1)).get('repeat')||1)
 g.blocks=Array.from({length:rows},(_,k)=>types.map((name,i)=>{
   const item=catalog.find(b=>b.subtype===name)
   if(!item)throw Error(name)
   return createBlock(item.type,name,[(i%4)*3,0,Math.floor(i/4)*3+k*12],item.dimensions)
 })).flat()
 window.workCheck=(setup=false)=>{ if(setup==='colors')return g.blocks.map(b=>b.colorHex);
   if(setup==='mirror'){g.symmetry={X:0};symmetricBuild=true;return}
   if(setup==='cells')return g.blocks.map(b=>b.min.join(','))
   if(setup){
     g.blocks=[createBlock('CubeBlock','LargeBlockArmorBlock',[0,0,0],[1,1,1])]
     changeQuality('full');renderAll(true)
     viewport.setParallelProjection(true);viewport.setView(new Vector3(0,0,1));viewport.fit()
     viewport.camera.zoom*=.35;viewport.camera.updateProjectionMatrix()
     chooseBuildItem(catalog.find(b=>b.subtype==='LargeBlockArmorBlock'))
   }
   const r=document.querySelector('#viewport').getBoundingClientRect()
   return [g.blocks.length,g.blocks.at(-1).colorHex,Math.abs(viewport.camera.projectionMatrix.elements[0])*2.5*r.width/2,!!lastPlacementHover]
 }
 window.paintCheck=(setup=false)=>{
   if(setup){
     const thrust=catalog.find(b=>b.subtype==='LargeBlockSmallThrust')
     g.blocks=['#ff0000','#00ff00'].flatMap((colorHex,i)=>[
       {...createBlock(thrust.type,thrust.subtype,[i*3,0,0],thrust.dimensions),colorHex},
       createBlock('MotorRotor','LargeRotor',[i*3,2,0],[1,1,1])
     ])
     changeQuality('balanced');renderAll(true)
   }
   const data=[]
   viewport.scene.traverse(o=>{
     if(o.userData.rotorStripe)data.push(o.geometry.type)
     if(o.geometry?.userData.layers)data.push(o.geometry.userData.layers.map(l=>l[2]))
   })
   return {data,errors:viewport.renderer.info.programs.filter(p=>p.diagnostics?.runnable===false).length}
 }
 let pending=0,ms,start
 for(const fn of ['loadNativeModel','setModel']){
   const orig=viewport[fn].bind(viewport)
   viewport[fn]=(...args)=>{
     if(fn==='setModel'){ms=null;start=performance.now();return orig(...args)}
     pending++
     return orig(...args).finally(()=>pending--)
   }
 }
 const render=viewport.renderer.render.bind(viewport.renderer)
 viewport.renderer.render=(...args)=>{
   render(...args)
   if(ms===null&&!pending&&!viewport.assembling&&!viewport.coarse)ms=Math.round(performance.now()-start)
 }
 placementMode=false
 renderAll(true)
 window.surfaceTest=action=>{
   const cube=i=>createBlock('CubeBlock','LargeBlockArmorBlock',[i%10+15,Math.floor(i/10)%10,Math.floor(i/100)],[1,1,1])
   if(action==='build'){
     g.blocks=Array.from({length:1000},(_,i)=>cube(i))
     viewport.setParallelProjection(true)
     viewport.setView(new Vector3(0,0,1))
     renderAll(true)
   }
   if(action==='gap'){
     g.blocks=g.blocks.filter(b=>b.min[2]===0||b.min[2]===9)
     viewport.setParallelProjection(true)
     viewport.setView(new Vector3(0,0,1))
     renderAll(true)
   }
   if(action==='diag')viewport.setView(new Vector3(-1,1,1).normalize())
   if(action==='perspective')viewport.setParallelProjection(false)
   if(action==='arm')chooseBuildItem(catalog.find(b=>b.subtype==='LargeBlockArmorBlock'))
   const rect=viewport.canvas.getBoundingClientRect()
   const p=viewport.gridNodes.get(g.id).localToWorld(new Vector3(24.5*2.5,9.5*2.5,10*2.5)).project(viewport.camera)
   const xy=[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2]

   const info=viewport.renderer.info.render
   return {xy,blocks:g.blocks.length,tri:info.triangles,lines:info.lines,calls:info.calls,version:viewport.modelGeneration}
 }
 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const p=viewport.blocks.get(g.blocks[0].id).localToWorld(new Vector3(0,0,0)).project(viewport.camera)
   const info=viewport.renderer.info
   return {ms,triangles:info.render.triangles,calls:info.render.calls,textures:info.memory.textures,count:g.blocks.length,mode:viewport.lowDetail?'low':viewport.balanced?'balanced':'full',xy:[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2],selected:g.blocks.findIndex(b=>b.id===selectedBlockId)}
 }
})()
`
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1800,1100','--remote-debugging-pipe','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/dock-')),'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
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
   const id=++seq,timer=setTimeout(()=>reject(Error(method)),90000)
   callbacks.set(id,e=>{clearTimeout(timer);callbacks.delete(id);e.error?reject(Error(e.error.message)):resolve(e.result)})
   browser.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0')
 })
}
try{
 const {targetId}=await call('Target.createTarget',{url:'about:blank'})
 sessionId=(await call('Target.attachToTarget',{targetId,flatten:true})).sessionId
 if(process.env.SEDE_FIRST==='balanced')await call('Page.addScriptToEvaluateOnNewDocument',{source:"localStorage.setItem('sede.modelQuality','balanced')"})
 await call('Page.navigate',{url:'http://127.0.0.1:5293/?dock#repeat='+(process.env.SEDE_REPEAT||1)})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')
 const probe=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 async function mouse(type,[x,y],buttons,modifiers=0){
   await call('Input.dispatchMouseEvent',{type,x,y,buttons,button:type==='mouseMoved'?'none':'left',clickCount:1,modifiers})
 }
 const click=async p=>{
   const point=Array.isArray(p)?p:await probe('(()=>{const e=document.querySelector("'+p+'"); const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
   assert.ok(point&&point[0]>0,p)
   await mouse('mouseMoved',point,0)
   await mouse('mousePressed',point,1)
   await mouse('mouseReleased',point,0)
   await wait(150)
 }
 const out=mkdtempSync(resolve('.bench/quality-'))
 const report={}
 console.log(out)
 for(const mode of (process.env.SEDE_FIRST==='balanced'?['balanced','full','low']:['full','balanced','low'])){
   if((await read()).mode!==mode){
     if(!await probe('document.querySelector("#display-panel").matches(":popover-open")'))await click('#display-button')
     await click('#'+mode+'-detail')
     if(await probe('document.querySelector("#display-panel").matches(":popover-open")'))await click('#display-button')
   }
   let state
   for(let i=0;i<200;i++){
     state=await read()
     if(state?.mode===mode&&state?.ms!=null)break
     await wait(100)
   }
   console.log(mode,state)
   assert.equal(state.mode,mode)
   assert.ok(state.ms>0)
   report[mode]=state
   writeFileSync(resolve(out,mode+'.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
   if(mode==='balanced'&&state.count===12){
     await click(state.xy)
     assert.equal((await read()).selected,0)
     await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'})
     await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'})
   }
 }
 if(process.argv.includes('--work')){
   await probe('workCheck(true)');await wait(800)
   const [x,y]=(await read()).xy
   for(const [mod,count] of [[2,4],[10,10]]){
     const step=(await probe('workCheck()'))[2]
     const end=[x+step*2,y-(mod===10?step:0)]
     await mouse('mouseMoved',[x,y],0,mod);await wait(200)
     assert.ok((await probe('workCheck()'))[3])
     await mouse('mousePressed',[x,y],1,mod)
     await mouse('mouseMoved',end,1,mod);await wait(150)
     await mouse('mouseReleased',end,0,mod);await wait(300)
     assert.equal((await probe('workCheck()'))[0],count)
   }
   await probe('workCheck("mirror")')
   const delta=(await probe('workCheck()'))[2]
   await mouse('mouseMoved',[x,y],0,2);await wait(200)
   await mouse('mousePressed',[x,y],1,2)
   await mouse('mouseMoved',[x+delta*2,y],1,2)
   await mouse('mouseReleased',[x+delta*2,y],0,2);await wait(300)
   const cells=await probe('workCheck("cells")')
   assert.equal(cells.length,15)
   for(let i=-2;i<=2;i++)assert.ok(cells.includes(i+',0,3'))
   await call('Input.dispatchKeyEvent',{type:'keyDown',key:'p',code:'KeyP'})
   await wait(200)
   await probe("(()=>{const input=document.querySelector('#paint-hex');input.value='#ff3300';for(const k of ['input','change'])input.dispatchEvent(new Event(k))})()")
   await click([x,y])
   const colors=await probe("workCheck('colors')")
   console.log('Line, plane and paint',colors)
   assert.ok(colors.some(v=>v?.toLowerCase()==='#ff3300'))
 }
 if(process.argv.includes('--paint')){
   for(const open of [true,false]){
     for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key:open?'g':'Escape',code:open?'KeyG':'Escape'})
     await wait(200)
     assert.equal(await probe('document.querySelector("#build-menu").open'),open)
     assert.equal(await probe('Array.from(document.querySelectorAll(".build-bar")).filter(b=>b.checkVisibility({visibilityProperty:true})).length'),1)
   }
   await probe('paintCheck(true)')
   await wait(2400)
   const paint=await probe('paintCheck()')
   console.log(paint)
   writeFileSync(resolve(out,'paint.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
   assert.equal(paint.errors,0)
   assert.equal(paint.data.filter(d=>d==='TubeGeometry').length,2)
 }
 if(process.argv.includes('--surface')){
   const run=async action=>{
     await probe('window.surfaceTest("'+action+'")')
     await wait(450)
     const data=await probe('window.surfaceTest("")')
     console.log(action,data)
     return data
   }
   const toggle=async id=>{
     if(!await probe('document.querySelector("#display-panel").matches(":popover-open")'))await click('#display-button')
     await probe('document.querySelector("#'+id+'").scrollIntoView({block:"nearest"})')
     await click('#'+id)
     assert.equal(await probe('document.querySelector("#'+id+'").matches("[aria-pressed=true],[aria-checked=true]")'),true)
     await click('#display-button')
   }
   await toggle('full-detail')
   await wait(800)
   for(const name of ['shaded','clay','line','textured']){
     await toggle('look-'+name)
     await wait(500)
     writeFileSync(resolve(out,name+'.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
   }
   await toggle('low-detail')
   const start=await run('build')
   const [x,y]=start.xy
   for(const type of ['mouseMoved','mousePressed','mouseReleased']){
     await call('Input.dispatchMouseEvent',{type,x,y,button:type==='mouseMoved'?'none':'right',buttons:type==='mousePressed'?2:0,clickCount:1})
   }
   const del=await run('deleted')
   assert.equal(del.blocks,999)
   assert.equal(del.version,start.version)
   await run('arm')
   await click(start.xy)
   const add=await run('placed')
   assert.equal(add.blocks,1000)
   assert.equal(add.version,start.version)
   await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'})
   await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'})
   assert.equal((await run('exit')).tri,start.tri)
   assert.ok(start.tri<400)
   const diag=await run('diag')
   assert.ok(diag.tri>start.tri&&diag.tri<1204)
   await run('perspective')
   await toggle('show-seams')
   const seams=await run('seams')
   assert.ok(seams.lines>start.lines)
   writeFileSync(resolve(out,'seams.png'),Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
   await toggle('show-wire')
   const wire=await run('wire')
   assert.ok(wire.tri<start.tri)
   await click('#display-button')
   await click('#show-wire')
   await click('#display-button')
   const gap=await run('gap')
   await click('#display-button')
   await probe('document.querySelector("#use-occlusion").scrollIntoView({block:"nearest"})')
   await click('#use-occlusion')
   await click('#display-button')
   const all=await run('off')
   assert.ok(all.tri>=gap.tri*1.9)
 }
 writeFileSync(resolve(out,'stats.json'),JSON.stringify(report,null,2))
 assert.ok(report.balanced.triangles<report.full.triangles)
 assert.ok(report.balanced.calls<report.full.calls)
}finally{browser.kill();await server.close()}





