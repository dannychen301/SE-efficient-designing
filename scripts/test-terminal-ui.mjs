import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-term',server:{port:5268,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?dock")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))
 const g=project.grids[0]
 g.blocks=[0,1].map(i=>({...createBlock('MotorStator','LargeStator',[i*4,0,0],[1,2,1]),name:'Rotor '+i,showInTerminal:i===0}))
 placementMode=false;renderAll(true)
 window.armorFixture=()=>{
   g.blocks=[0,1].map(i=>({...createBlock('CubeBlock',i?'LargeHeavyBlockArmorBlock':'LargeBlockArmorBlock',[i*4,0,0],[1,1,1]),name:'Armor '+i,showInTerminal:true,enabled:true}))
   selectedBlockId=undefined;renderAll(true)
 }
 window.mouseCheck=()=>{
   const rect=document.querySelector('#viewport').getBoundingClientRect()
   const p=viewport.blocks.get(g.blocks[1].id).localToWorld(new Vector3(0,g.blocks[1].type==='CubeBlock'?0:-1.45,0)).project(viewport.camera)
   return {cam:viewport.camera.quaternion.toArray(),count:g.blocks.length,xy:[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2],idx:g.blocks.findIndex(b=>b.id===selectedBlockId),mark:!!viewport.terminalOutline,selected:termList.querySelector('[aria-pressed=true]')?.firstChild.textContent,station:g.isStatic,group:g.groupEdits?.[0],off:g.blocks.every(b=>b.enabled===false),opacity:slider.value}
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
 await call('Page.navigate',{url:'http://127.0.0.1:5268/?dock'})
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
 const at=async sel=>click(await probe("(()=>{const e=document.querySelector('"+sel+"');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"))
 await click(initial.xy)
 console.log(await read())
 assert.equal((await read()).idx,1)
 const bounds=()=>probe("['.term-side','#viewport','#term-detail','.timeline'].map(s=>{const n=document.querySelector(s),r=n.getBoundingClientRect();return [r.left,r.right,r.height,n.scrollWidth-n.clientWidth]})")
 const original=await bounds()
 await at('#open-terminal')
 const [left,view,right,time]=await bounds()
 console.log({left,view,right,time})
 assert.ok(left[1]<=view[0]+1&&right[0]>=view[1]-1&&time[2]===0)
 assert.ok(view[2]>original[1][2])
 assert.equal((await read()).selected,undefined)
 assert.equal((await read()).mark,false)
 assert.equal(await probe("document.querySelector('#term-hidden').getAttribute('aria-pressed')"),'false')
 await at('#term-hidden')
 console.log(await read())
 assert.equal((await read()).selected,'Rotor 1')
 await at('#term-list button')
 assert.equal((await read()).idx,0)
 assert.equal((await read()).mark,true)
 assert.ok(await probe("!document.querySelector('#catalog')"))
 writeFileSync('.bench/k-workspace.png',Buffer.from((await call('Page.captureScreenshot')).data,'base64'))
 await click((await read()).xy)
 assert.equal((await read()).selected,'Rotor 1')
 const before=(await read()).cam
 const [x,y]=(await read()).xy
 for(const [type,dx] of [['mousePressed',0],['mouseMoved',15],['mouseMoved',50],['mouseReleased',50]])
   await call('Input.dispatchMouseEvent',{type,x:x+dx,y,button:'middle',buttons:type==='mouseReleased'?0:4})
 await wait(600)
 assert.notDeepEqual((await read()).cam,before)
 const key=async code=>{
   for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,code,key:code.slice(-1).toLowerCase()})
   await wait(200)
 }
 await key('KeyG')
 assert.ok(await probe("document.querySelector('#build-menu').open"))
 await at('.build-items button')
 await key('Digit1')
 await at('#build-menu header button[title=关闭]')
 await key('Digit1')
 assert.ok(await probe("document.querySelector('#terminal').open && !!document.querySelector('.center .build-slot[aria-pressed=true]')"))
 await click((await read()).xy)
 console.log('placed',await read())
 assert.ok((await read()).count>2)
 await key('Digit0')
 await at('.menu-alpha input')
 assert.notEqual((await read()).opacity,'82')
 await at('#term-grid + button')
 await at('.term-grid-form input[type=checkbox]')
 await at('.term-grid-form button')
 assert.ok((await read()).station)
 await at('#term-grid + button + button')
 await at('.term-groups > input:first-of-type')
 await call('Input.insertText',{text:'Test group'})
 await at('.term-groups > div:first-of-type > button')
 await at('.term-groups > div:last-of-type > button')
 assert.equal((await read()).group.ids.length,(await read()).count)
 await at('.term-groups > div:nth-last-child(2) > button:last-child')
 assert.ok((await read()).off)
 await at('#term-close')
 assert.deepEqual((await bounds())[1],original[1])
 assert.equal((await read()).mark,false)
 assert.ok(await probe("document.querySelector('.left .panel-heading #add-grid').offsetHeight>0"))
 assert.ok(await probe("!document.querySelector('#catalog')"))
 await probe('window.armorFixture()')
 await wait(600)
 await click((await read()).xy)
 assert.equal((await read()).idx,1)
 await at('#open-terminal')
 assert.equal(await probe("document.querySelectorAll('#term-list button').length"),0)
 assert.equal((await read()).mark,false)
 assert.equal(await probe("document.querySelectorAll('#term-detail input').length"),0)
 console.log('terminal two-way selection including hidden terminal, station, opacity and highlight cleanup passed')
}finally{browser.kill();await server.close()}
