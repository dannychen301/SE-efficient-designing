import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
mkdirSync('.bench',{recursive:true})
const server=await createServer({cacheDir:'node_modules/.vite-kits',server:{port:5246,strictPort:true,host:'127.0.0.1',watch:null},plugins:[{name:'isolated-mouse-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
if(location.search==="?selection")void (async()=>{
 while(connectingContent)await new Promise(r=>setTimeout(r,100))

 const g=project.grids[0]
 g.blocks=[createBlock('CubeBlock','LargeBlockArmorBlock',[0,0,0],[1,1,1])]
 reconcileParts(project);renderAll(true)
 viewport.setParallelProjection(true);viewport.setView(new Vector3(0,0,1));viewport.fit()
 viewport.camera.zoom*=.38;viewport.camera.updateProjectionMatrix()
 window.mouseCheck=()=>{
   const grid=project.grids[0],rect=document.querySelector('#viewport').getBoundingClientRect()
   const p=viewport.blocks.get(grid.blocks[0].id).getWorldPosition(new Vector3()).project(viewport.camera)
   return {xy:[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2],n:grid.blocks.length,grids:project.grids.length,links:grid.blocks.map(b=>b.link),msg:document.querySelector('#toast').textContent,hint:document.querySelector('.kit-hint')?.textContent}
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
 await call('Page.navigate',{url:'http://127.0.0.1:5246/?selection'})
 const read=async()=> (await call('Runtime.evaluate',{expression:'window.mouseCheck?.()',returnByValue:true})).result.value
 let initial
 for(let i=0;i<150&&!initial;i++){await wait(150);initial=await read()}
 assert.ok(initial,'fixture not ready')

 const evaluate=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result.value
 const mouse=(type,[x,y],buttons)=>call('Input.dispatchMouseEvent',{type,x,y,buttons,button:'left',clickCount:1})
 async function click(label){
   const pt=Array.isArray(label)?label:await evaluate('(()=>{const el=[...document.querySelectorAll("button")].filter(b=>b.offsetWidth&&b.textContent==='+JSON.stringify(label)+').at(-1);if(!el)return;el.scrollIntoView({block:"nearest"});const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()')
   assert.ok(pt,label+JSON.stringify(await read()))
   await mouse('mouseMoved',pt,0);await mouse('mousePressed',pt,1);await mouse('mouseReleased',pt,0)
   await wait(320)
 }
 await wait(600)
 await click((await read()).xy)
 await click('建组件');await click('创建组件')
 await click('存入库');await click('保存')
 await click('阵列')
 await evaluate('document.querySelector(".form-modal select[name=link]").selectedIndex=1')
 await click('生成阵列')
 const array=await read();console.log(array);assert.equal(array.n,3);assert.ok(array.links[0]&&new Set(array.links).size===1)
 await click('零件库');await click('吸附安装');await click('开始吸附')
 const xy=(await read()).xy
 const key=async(key,code)=>{for(const type of ['keyDown','keyUp'])await call('Input.dispatchKeyEvent',{type,key,code});await wait(120)}
 await key('r','KeyR')
 assert.match((await read()).hint,/90°/)
 await mouse('mouseMoved',xy,0);await wait(200)
 console.log(await read())
 await click(xy)
 const done=await read();console.log(done);assert.equal(done.grids,1);assert.equal(done.n,4)
 await click('吸附复制');await click(done.xy);await click(done.xy)
 const copy=await read();console.log(copy);assert.equal(copy.n,5)
 await click('↶');assert.equal((await read()).n,4)
 await click('↷');assert.equal((await read()).n,5)
 await click((await read()).xy);await click('吸附复制')
 await key('Escape','Escape')
 assert.equal((await read()).hint,undefined)
 assert.equal((await read()).n,5)
 console.log('Rotate preview, single-step undo/redo, Escape passed')
}finally{browser.kill();await server.close()}
