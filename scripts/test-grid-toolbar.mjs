import {createServer} from 'vite'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=await import(pathToFileURL(process.env.SEDE_PLAYWRIGHT||'.bench/node_modules/playwright-core/index.mjs').href)
mkdirSync('.bench',{recursive:true})
process.env.TEMP=process.env.TMP=process.cwd()+'/.bench'
const server=await createServer({server:{host:'127.0.0.1',port:5271,strictPort:true,hmr:false},cacheDir:'node_modules/.vite-toolbar',plugins:[{name:'toolbar-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
 window.toolbarReady=()=>!connectingContent&&catalog.length>500
 window.auditPairs=()=>{
   let paired=0
   for(const b of catalog){
     const other=forGrid(b,b.size==='Large'?'Small':'Large')
     if(!other)continue
     if(other.size===b.size||other.pair!==b.pair||forGrid(other,b.size)!==b)throw Error(b.subtype)
     paired++
   }
   return [paired,catalog.length]
 }
 window.resizeGrid=size=>{currentGrid().size=size;renderAll(false)}
 window.held=()=>placementMode?activeCatalog.subtype:null
`
}}]})
await server.listen()
const browser=await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
try{
 const p=await browser.newPage({viewport:{width:1600,height:950}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{
   const pages=Array(81).fill('')
   ;['CubeBlock/LargeBlockArmorBlock','CubeBlock/LargeBlockArmorSlope','MotorSuspension/Suspension3x3mirrored','MotorStator/LargeStator','Thrust/LargeBlockSmallThrust','CubeBlock/LargeRoundArmor_Slope','MotorAdvancedStator/LargeAdvancedStator'].forEach((s,i)=>pages[i]=s+'/Large')
   pages[7]='CubeBlock/SmallHeavyBlockArmorBlock/Small'
   localStorage.setItem('sede.buildToolbar.1',JSON.stringify({page:0,pages}))
 })
 await p.goto('http://127.0.0.1:5271')
 await p.waitForFunction(()=>window.toolbarReady?.(),null,{timeout:12000})
 console.log('paired entries / total',await p.evaluate(()=>window.auditPairs()))
 const slots=p.locator('.build-bar:visible .build-slot')
 const stored=()=>p.evaluate(()=>localStorage.getItem('sede.buildToolbar.1'))
 const held=()=>p.evaluate(()=>window.held())
 const resize=size=>p.evaluate(size=>window.resizeGrid(size),size)
 const before=await stored()
 await resize('Large')
 await p.keyboard.press('1')
 assert.equal(await held(),'LargeBlockArmorBlock')
 await resize('Small')
 assert.equal(await held(),'SmallBlockArmorBlock')
 for(const [i,name] of ['SmallBlockArmorBlock','SmallBlockArmorSlope','SmallSuspension3x3mirrored','SmallStator','SmallBlockSmallThrust',null,'SmallAdvancedStatorSmall','SmallHeavyBlockArmorBlock'].entries()){
   const slot=slots.nth(i)
   if(!name){
     assert.match(await slot.getAttribute('title'),/没有对应尺寸/)
     continue
   }
   assert.ok((await slot.getAttribute('title')).includes('Small · '+name),name)
   if(i%2)await slot.click()
   else await p.keyboard.press(String(i+1))
   assert.equal(await held(),name)
   assert.equal(await slot.getAttribute('aria-pressed'),'true')
 }
 await resize('Large')
 assert.equal(await held(),'LargeHeavyBlockArmorBlock')
 assert.equal(await stored(),before)
 await p.keyboard.press('6')
 assert.equal(await held(),'LargeRoundArmor_Slope')
 await resize('Small')
 assert.equal(await held(),null)
 await p.keyboard.press('1')
 await slots.first().hover()
 await p.mouse.wheel(0,120)
 await p.waitForFunction(()=>window.held()!=='SmallBlockArmorBlock',null,{timeout:2500})
 const variant=await held()
 await resize('Large')
 await resize('Small')
 assert.equal(await held(),variant)
 await p.keyboard.press('g')
 assert.equal(await p.locator('#build-menu .build-slot[aria-pressed=true]').count(),1)
 assert.deepEqual(errors,[])
 console.log('PASS',variant)
}finally{await browser.close();await server.close()}
