import {createServer} from 'vite'
import {pathToFileURL} from 'node:url'
import {mkdirSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=await import(pathToFileURL(process.env.SEDE_PLAYWRIGHT||'.bench/node_modules/playwright-core/index.mjs').href)
mkdirSync('.bench',{recursive:true})
process.env.TEMP=process.env.TMP=process.cwd()+'/.bench'
const server=await createServer({server:{host:'127.0.0.1',port:5267,strictPort:true,hmr:false},cacheDir:'node_modules/.vite-roll',plugins:[{name:'roll-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+'\nwindow.rollState=()=>({v:viewport,project})'
}}]})
await server.listen()
const browser=await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
try{
 const p=await browser.newPage({viewport:{width:1600,height:950}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(4000)
 await p.route('**/api/se-content/catalog',r=>r.fulfill({json:{assets:[],documents:[],root:'fixture',categoryXml:'',labelsXml:''}}))
 await p.goto('http://127.0.0.1:5267')
 await p.setInputFiles('#file-project','examples/assembly/01-rail.sede.json')
 await p.waitForFunction(()=>window.rollState().project.grids[0].blocks.length===19)
 const cube=p.locator('#view-cube')
 const top=cube.locator('[aria-label="上视图"]')
 await top.focus()
 await cube.screenshot({path:'.bench/cube-focus.png'})
 await top.click()
 await cube.screenshot({path:'.bench/cube-normal.png'})
 assert.equal(await top.evaluate(el=>getComputedStyle(el).outlineStyle),'none')
 const turns=cube.locator('.cube-roll:visible')
 const state=()=>p.evaluate(async()=>{await new Promise(requestAnimationFrame);
   const {v}=window.rollState(),m=v.camera.matrixWorld.elements
   return [m.slice(0,3),m.slice(4,7),m.slice(8,11),v.camera.position.toArray(),v.controls.target.toArray(),[v.camera.zoom]]
 })
 const same=(a,b)=>assert.ok(a.flat().every((v,i)=>Math.abs(v-b.flat()[i])<1e-6),JSON.stringify([a,b]))
 const project=await p.evaluate(()=>JSON.stringify(window.rollState().project))
 for(const parallel of [false,true]){
   await p.evaluate(x=>window.rollState().v.setParallelProjection(x),parallel)
   for(let i=0;i<6;i++){
     await p.evaluate(i=>{
       const {v}=window.rollState()
       v.setView(v.camera.position.clone().set(0,0,0).setComponent(i>>1,i%2?-1:1))
     },i)
     await turns.last().waitFor()
     const [x,y,...rest]=await state()
     assert.ok(await cube.locator('.cube-normal-frame').isVisible())
     await turns.last().click()
     same(await state(),[y,x.map(n=>-n),...rest])
     await turns.first().click()
     same(await state(),[x,y,...rest])
   }
 }
 await cube.locator('[aria-label="等轴测"]').click()
 await p.waitForFunction(()=>!document.querySelector('#view-cube .cube-roll:not([hidden])'))
 assert.ok(await cube.locator('.cube-normal-frame').isHidden())
 assert.equal(await p.evaluate(()=>JSON.stringify(window.rollState().project)),project)
 const download=p.waitForEvent('download')
 await p.click('#export-view')
 const file=await download
 assert.match(file.suggestedFilename(),/-视窗\.png$/)
 const png=readFileSync(await file.path())
 assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
 const size=await p.locator('#viewport').evaluate(c=>[c.width,c.height])
 assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],size)
 const colors=await p.evaluate(async src=>{
   const image=new Image()
   image.src='data:image/png;base64,'+src
   await image.decode()
   const c=document.createElement('canvas')
   c.width=120;c.height=80
   const ctx=c.getContext('2d')
   ctx.drawImage(image,0,0,120,80)
   return new Set(new Uint32Array(ctx.getImageData(0,0,120,80).data.buffer)).size
 },png.toString('base64'))
 assert.ok(colors>10)
 console.log('PNG',size,colors,'colors')
 assert.equal(await p.evaluate(()=>JSON.stringify(window.rollState().project)),project)
 assert.deepEqual(errors,[])
 console.log('PASS: 6 faces, both projections, clockwise and inverse, project unchanged')
}finally{await browser.close();await server.close()}
