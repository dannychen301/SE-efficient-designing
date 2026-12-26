import {createServer} from 'vite'
import {pathToFileURL} from 'node:url'
import {mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=await import(pathToFileURL(process.env.SEDE_PLAYWRIGHT||'.bench/node_modules/playwright-core/index.mjs').href)
mkdirSync('.bench',{recursive:true})
process.env.TEMP=process.env.TMP=process.cwd()+'/.bench'
const server=await createServer({server:{host:'127.0.0.1',port:5271,strictPort:true,hmr:false},cacheDir:'node_modules/.vite-section',plugins:[{name:'section-test',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+`
 window.sample=async(turret=false)=>{
   while(connectingContent)await new Promise(r=>setTimeout(r,120))
   project=newProject();resetAssemblyView()
   const g=project.grids[0]
   activeGridId=g.id;activeComponentId=project.components[0].id
   const cube=catalog.find(i=>i.subtype==='LargeBlockArmorBlock')
   if(turret){
     const t=catalog.find(i=>i.subtype==='LargeInteriorTurret')
     g.blocks.push(createBlock(t.type,t.subtype,[0,0,0],t.dimensions))
     placementMode=false;viewport.setPlacementMode(false)
   }else{
     for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++)for(let y=0;y<5;y++)
       if(!y||y===4||Math.abs(x)===3||Math.abs(z)===3)g.blocks.push(createBlock(cube.type,cube.subtype,[x,y,z],[1,1,1]))
     g.blocks.push(createBlock('Reactor','LargeBlockLargeGenerator',[4,1,-1],[3,3,3]))
     chooseBuildItem(cube)
   }
   reconcileParts(project);renderAll(true)
   viewport.setParallelProjection(true)
   viewport.setView(new Vector3(...(turret?[1,.15,.2]:[0,1,0])))
   viewport.fit()
 }
 window.paintIds=()=>[[...viewport.paintTargets].sort(),project.grids[0].blocks.filter(b=>b.colorHex==='#123456').map(b=>b.id).sort()]
 window.paintState=()=>[viewport.paintTargets.size,viewport.brush.getHexString(),JSON.stringify(project)]
 window.finish=()=>{
   const u=viewport.sectionColors
   return [u.sectionBase.value.getHexString(),u.sectionInk.value.getHexString(),u.sectionFill.value,u.sectionPattern.value]
 }
 window.rotateCut=()=>{
   project.workFrame={gridId:project.grids[0].id,origin:[1.25,6.25,1.25],rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]}
   renderAll(false)
 }
 window.verifyCut=(axis,sign,edge)=>{
   const errors=[]
   for(const g of project.grids){
     const root=viewport.gridNodes.get(g.id)
     for(const b of g.blocks){
       const d=blockExtents(b)
       const corners=Array.from({length:8},(_,j)=>root.localToWorld(new Vector3(...b.min.map((x,i)=>(x+((j>>i)&1)*d[i])*2.5))))
       const hidden=corners.every(v=>sign*(v.getComponent(axis)-edge*2.5)>=-1e-6)
       if(hidden!==viewport.cut.hidden.has(b.id)||viewport.cut.hides(g.id,b)!==hidden)errors.push(b.min)
     }
   }
   return errors
 }
 window.statusCut=()=>{
   const g=project.grids[0],v=viewport
   const rect=v.canvas.getBoundingClientRect()
   const p=v.gridNodes.get(g.id).localToWorld(new Vector3(1.25,2.5,1.25)).project(v.camera)
   const hidden=v.cut?.hidden??new Set()
   return {count:g.blocks.length,hidden:hidden.size,faces:v.cut?.faces.get(g.id)?.length,active:!!v.cut,
     roof:g.blocks.some(b=>b.min.join()==='0,4,0'),inside:g.blocks.some(b=>b.min.join()==='0,1,0'),
     reactor:g.blocks.some(b=>b.type==='Reactor'&&!hidden.has(b.id)),
     pos:[rect.left+(1+p.x)*rect.width/2,rect.top+(1-p.y)*rect.height/2],msg:$('toast').textContent}
 }
 window.checkGun=()=>{
   const group=viewport.blocks.get(project.grids[0].blocks[0].id)
   let max=-Infinity,minZ=Infinity
   group.traverse(o=>{
     if(!o.userData.nativeModel||!o.geometry)return
     const attr=o.geometry.attributes.position
     for(let i=0;i<attr.count;i++){
       const a=group.worldToLocal(o.localToWorld(new Vector3().fromBufferAttribute(attr,i)))
       max=Math.max(max,a.y);minZ=Math.min(minZ,a.z)
     }
   })
   return [max,minZ]
 }
`
}}]})
await server.listen()
const browser=await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
try{
 const p=await browser.newPage({viewport:{width:1600,height:950}})
 p.setDefaultTimeout(8000)
 const errors=[]
 p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,250))})
 await p.goto('http://127.0.0.1:5271')
 await p.waitForFunction(()=>window.sample!==undefined)
 await p.evaluate(()=>window.sample())
 const read=()=>p.evaluate(()=>window.statusCut())
 const menu=async id=>{await p.click('#display-button');await p.click('#'+id);await p.keyboard.press('Escape')}
 await menu('low-detail')
 await p.evaluate(()=>window.sample())
 await p.click('#display-button');await p.click('#section-toggle')
 const a=await read()
 console.log(a)
 assert.ok(a.reactor&&a.hidden===73&&a.faces===24)
 await p.evaluate(()=>document.querySelector('#toast').classList.remove('show'))
 await p.screenshot({path:'.bench/section.png'})
 const finish=()=>p.evaluate(()=>window.finish())
 const slots=p.locator('#section-panel .section-slots button')
 assert.equal(await slots.count(),14)
 await slots.nth(4).click()
 await p.click('#section-panel [data-channel]:last-of-type')
 await slots.nth(6).click()
 await p.selectOption('#section-panel [aria-label="断面材质"]','cross')
 assert.deepEqual(await finish(),['385eab','deb647',true,2])
 await p.locator('#section-panel').screenshot({path:'.bench/finish.png'})
 await p.click('#section-panel [data-fill]')
 assert.deepEqual(await finish(),['385eab','deb647',false,2])
 const multi=await p.evaluate(async()=>{
   const {cutProject}=await import('/src/section.ts')
   const {newProject}=await import('/src/types.ts')
   const p=newProject(),g=p.grids[0]
   const child={...g,id:'child',size:'Small',position:[2,0,0],quaternion:[0,0,Math.SQRT1_2,Math.SQRT1_2],blocks:[0,1,2].map(i=>({id:String(i),min:[i,0,0],dimensions:[1,1,1],type:'Reactor'}))}
   child.blocks.push({id:'span',min:[0,2,0],type:'Reactor',dimensions:[3,1,1]})
   p.grids.push(child)
   child.position[1]=2
   return [1,-1].map(sign=>[...cutProject(p,{grid:g.id,axis:1,sign,edge:1},b=>b.dimensions).hidden])
 })
 assert.deepEqual(multi,[['1','2'],['0']])
 const build=async button=>{
   const [x,y]=(await read()).pos
   await p.mouse.move(x,y)
   await p.waitForTimeout(120)
   await p.mouse.click(x,y,{button})
   await p.waitForTimeout(200)
 }
 await build('left')
 console.log(await read())
 assert.ok((await read()).inside)
 await build('right')
 assert.equal((await read()).count,a.count)
 await p.keyboard.press('Control+z')
 assert.ok((await read()).inside)
 // The hidden roof must still reserve its cell.
 await build('left')
 await build('left')
 assert.equal((await read()).count,a.count+3)
 await build('left')
 assert.equal((await read()).count,a.count+3)
 await p.keyboard.press('Control+z')
 await p.keyboard.press('Control+z')
 assert.equal((await read()).count,a.count+1)
 await p.evaluate(()=>document.activeElement.blur())
 await p.keyboard.press('p')
 await p.click('#swatches button:nth-child(5)',{timeout:3000})
 await p.fill('#paint-hex','#123456')
 await p.click('#save-swatch')
 await p.fill('#swatch-name','船体蓝')
 await p.click('#collect-color')
 await p.click('#base-colors button:first-child')
 assert.equal(await p.inputValue('#paint-hex'),'#929699')
 await p.click('#saved-colors button')
 assert.equal(await p.inputValue('#paint-hex'),'#123456')
 await p.click('#add-slot')
 assert.equal(await slots.count(),15)
 await p.click('#remove-slot')
 assert.equal(await slots.count(),14)
 assert.equal(await p.locator('#base-colors button').count(),14)
 await p.click('#saved-colors button')
 const paintState=()=>p.evaluate(()=>window.paintState())
 const before=await paintState()
 await p.mouse.move(...(await read()).pos)
 await p.waitForTimeout(180)
 const hovered=await paintState()
 assert.ok(hovered[0]&&hovered[1]==='123456')
 assert.equal(hovered[2],before[2])
 const range=async (key,down,expected)=>{
   if(down)await p.keyboard.down(key)
   else await p.keyboard.up(key)
   await p.waitForFunction(n=>window.paintState()[0]===n,expected,{timeout:2500})
   assert.equal((await paintState())[2],before[2])
 }
 assert.equal(hovered[0],1)
 await range('Control',true,10)
 await range('Shift',true,a.count+1)
 await range('Control',false,26)
 await range('Shift',false,1)
 await range('Alt',true,0)
 await range('Alt',false,1)
 await p.locator('#paint-panel').screenshot({path:'.bench/color-bank.png'})
 await p.mouse.move(1,1)
 assert.ok(!(await paintState())[0])
 assert.equal((await paintState())[2],before[2])
 await p.mouse.move(...(await read()).pos)
 await range('Control',true,10)
 const [ids]=await p.evaluate(()=>window.paintIds())
 await p.mouse.click(...(await read()).pos)
 await p.keyboard.up('Control')
 assert.deepEqual((await p.evaluate(()=>window.paintIds()))[1],ids)
 await p.keyboard.press('Control+z')
 assert.deepEqual((await p.evaluate(()=>window.paintIds()))[1],[])
 await p.click('#paint-close')
 await p.click('#section-panel [data-fill]')
 assert.deepEqual(await finish(),['123456','deb647',true,2])
 await p.selectOption('#section-panel [aria-label="断面材质"]','hatch')
 await p.click('#section-panel [data-minus]')
 assert.equal((await read()).hidden,a.hidden+24)
 await p.selectOption('#section-panel select:last-child','solid')
 await p.click('#section-panel [data-flip]')
 assert.ok((await read()).reactor)
 await p.evaluate(()=>window.rotateCut())
 const verify=async(axis,sign,edge)=>assert.deepEqual(await p.evaluate(args=>window.verifyCut(...args),[axis,sign,edge]),[])
 const number=p.locator('#section-panel [type=number]')
 await number.fill('0')
 await number.press('Enter')
 await verify(1,-1,0)
 await p.click('#section-panel [data-flip]')
 await verify(1,1,0)
 await p.click('#section-panel [data-plus]')
 await verify(1,1,1)
 await p.click('#section-panel [data-ref]')
 assert.equal((await read()).hidden,a.hidden)
 await p.click('#section-panel [data-ref]')
 await verify(1,1,Number(await number.inputValue()))
 await p.selectOption('#section-panel select:first-child','Z')
 await verify(2,1,Number(await number.inputValue()))
 await p.selectOption('#section-panel select:first-child','X')
 await verify(0,1,Number(await number.inputValue()))
 await p.click('#section-panel [data-close]')
 const end=await read()
 assert.ok(end.inside&&end.roof&&!end.active&&end.count===a.count+1)
 await p.evaluate(()=>window.sample(true))
 for(const mode of ['lod3','balanced','lod1','full','auto']){
   await menu(mode+'-detail')
   await p.waitForFunction(()=>Number.isFinite(window.checkGun()[0]))
   const [max,min]=await p.evaluate(()=>window.checkGun())
   console.log(mode,max,min)
   assert.ok(max>.39&&max<.55&&min<-.62)
   if(mode==='full')await p.screenshot({path:'.bench/interior.png'})
 }
 await p.click('#open-paint')
 await p.click('#saved-colors button')
 await p.click('#single-palette')
 assert.equal(await p.locator('#swatches button').count(),1)
 await p.reload()
 await p.waitForFunction(()=>window.sample!==undefined)
 await p.click('#open-paint')
 assert.equal(await p.locator('#swatches button').count(),1)
 assert.equal(await p.locator('#base-colors button').count(),14)
 assert.equal(await p.locator('#saved-colors button').first().getAttribute('title'),'船体蓝 #123456')
 await p.selectOption('#paint-panel select','0')
 assert.equal(await p.locator('#swatches button').count(),14)
 assert.deepEqual(errors,[])
 console.log('PASS')
}finally{await browser.close();await server.close()}
