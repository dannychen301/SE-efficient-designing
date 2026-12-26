import {createServer} from 'vite'
import {pathToFileURL} from 'node:url'
import {readFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const {chromium}=await import(pathToFileURL(process.env.SEDE_PLAYWRIGHT||'.bench/node_modules/playwright-core/index.mjs').href)
mkdirSync('.bench',{recursive:true})
process.env.TEMP=process.env.TMP=process.cwd()+'/.bench'
const server=await createServer({server:{host:'127.0.0.1',port:5267,strictPort:true,hmr:false},cacheDir:'node_modules/.vite-frame',plugins:[{name:'frame-fixture',transform(code,id){
 if(id.endsWith('/src/main.ts'))return code+'\nwindow.frameState=()=>({project,viewport,exportBlueprint,importBlueprint})'
}}]})
await server.listen()
const browser=await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
try{
 const p=await browser.newPage({viewport:{width:1600,height:950}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 p.setDefaultTimeout(6000)
 await p.route('**/api/se-content/catalog',r=>r.fulfill({json:{assets:[],documents:[],root:'fixture',categoryXml:'',labelsXml:''}}))
 await p.route('**/favicon.ico',r=>r.fulfill({status:204}))
 await p.goto('http://127.0.0.1:5267')
 await p.setInputFiles('#file-project','examples/assembly/01-rail.sede.json')
 await p.waitForFunction(()=>window.frameState().project.grids[0].blocks.length===19)
 await p.locator('.work-frame').screenshot({path:'.bench/frame-after.png'})
 await p.getByText('整机居中',{exact:true}).click()
 const centered=await p.evaluate(()=>window.frameState().project.workFrame)
 await p.click('#pick-direction')
 await p.locator('.work-frame').screenshot({path:'.bench/frame-during.png'})
 const rect=await p.locator('#viewport').boundingBox()
 await p.mouse.click(rect.x+rect.width*.65,rect.y+rect.height*.5)
 await p.mouse.click(rect.x+rect.width*.5,rect.y+rect.height*.25)
 const work=()=>p.evaluate(()=>window.frameState().project.workFrame)
 assert.ok((await work()).origin.every((v,i)=>Math.abs(v-[2.5,.75,.25][i])<1e-6))
 assert.deepEqual((await work()).origin,centered.origin)
 const output=await p.evaluate(async()=>{
   const {project,exportBlueprint,importBlueprint}=window.frameState()
   const {solvePose,workspaceFromWorld}=await import('/src/kinematics/pose.ts')
   const q=structuredClone(project),g=q.grids[0]
   g.position=[100000,-47000,600000]
   g.quaternion=[0,.6,0,.8]
   const other=structuredClone(g)
   other.id=other.entityId='802'
   other.position[0]-=8
   other.quaternion=[.6,0,0,.8]
   other.size='Large'
   other.blocks=other.blocks.slice(0,1)
   other.blocks[0].id='893'
   q.grids.push(other)
   const xml=exportBlueprint(q).replace('</CubeGrid>','<LinearVelocity x="8" y="0" z="0"/><Unrelated>keep</Unrelated></CubeGrid>')
   const a=importBlueprint(xml)
   a.workFrame={...q.workFrame,gridId:a.grids[0].id}
   const raw=exportBlueprint(a)
   const pose=solvePose(a),frame=workspaceFromWorld(a,pose)
   const baked=exportBlueprint(a,'workspace')
   const back=importBlueprint(baked)
   const again=importBlueprint(exportBlueprint(back,'workspace'))
   const diff=(u,v)=>Math.max(...u.elements.map((x,i)=>Math.abs(x-v.elements[i])))
   const errors=[]
   for(const b of [back,again]){
     const t=solvePose(b)
     for(const [id,m] of pose.world)errors.push(diff(frame.clone().multiply(m),t.world.get(id)))
   }
   return [Math.max(...errors),raw.includes('LinearVelocity'),!baked.includes('LinearVelocity'),baked.includes('Unrelated'),raw===exportBlueprint(a),back.grids[0].blocks.length]
 })
 console.log('bake',output)
 assert.ok(output[0]<1e-7)
 assert.deepEqual(output.slice(1),[true,true,true,true,19])
 await p.click('#export-workspace')
 const pending=p.waitForEvent('download')
 await p.click('.form-modal .primary')
 const file=await pending
 assert.match(readFileSync(await file.path(),'utf8'),/SEDE datum v1/)
 assert.deepEqual(await p.locator('.work-frame select option').allTextContents(),['角点','面心','块心'])
 for(const mode of ['角点','面心','块心']){
   await p.selectOption('.work-frame select',mode)
   await p.click('#pick-origin')
   const [x,y]=await p.evaluate(()=>{
     const {viewport:v,project:g}=window.frameState()
     const r=v.canvas.getBoundingClientRect()
     const point=v.gridNodes.get(g.grids[0].id).localToWorld(v.camera.position.clone().set(.22,1.2,.22)).project(v.camera)
     return [r.left+(1+point.x)*r.width/2,r.top+(1-point.y)*r.height/2]
   })
   await p.mouse.move(x,y)
   const target=await p.evaluate(()=>{
     const {viewport:v,project:g}=window.frameState()
     if(v.datumView.marker.visible)return v.workFrameAt(g.grids[0].id,v.datumView.marker.position).origin
   })
   assert.ok(target,mode)
   await p.mouse.click(x,y)
   assert.equal(await p.evaluate(()=>window.frameState().viewport.hasOriginPick()),false)
   const origin=(await work()).origin
   assert.ok(origin.every((v,i)=>Math.abs(v-target[i])<1e-6))
   assert.equal(origin.filter(v=>Math.abs(v*2-Math.round(v*2))<1e-6).length,{'角点':3,'面心':1,'块心':0}[mode])
   console.log(mode,origin)
 }
 // The direction hint need not be perpendicular or even hit a block.
 const oldFrame=await work()
 await p.evaluate(async()=>{
   const {inferAxis}=await import('/src/datum-preview.ts')
   const v=window.frameState().viewport
   const q=v.camera.quaternion.clone()
   const vec=(x,y,z)=>v.camera.position.clone().set(x,y,z).applyQuaternion(q)
   for(const d of [vec(0,0,-1),vec(1,0,0),vec(0,1,0)]){
     const front=inferAxis(d,q)
     for(const hint of [d,d.clone().negate(),vec(0,0,0),vec(5,2,1)]){
       const up=inferAxis(hint,q,front)
       if(Math.abs(up.dot(front))>1e-7||Math.abs(up.length()-1)>1e-7)throw Error('invalid axis')
     }
   }
 })
 const facePoint=async axis=>{
   await p.evaluate(axis=>{
     const {viewport:v,project:g}=window.frameState()
     const root=v.gridNodes.get(g.grids[0].id)
     v.setView(v.camera.position.clone().set(0,0,0).setComponent(axis,1).transformDirection(root.matrixWorld))
   },axis)
   await p.waitForTimeout(350)
   return p.evaluate(()=>{
     const {viewport:v,project:g}=window.frameState()
     const r=v.canvas.getBoundingClientRect()
     const c=v.gridNodes.get(g.grids[0].id).localToWorld(v.camera.position.clone().set(.25,1.25,.25)).project(v.camera)
     return [r.left+(1+c.x)*r.width/2,r.top+(1-c.y)*r.height/2]
   })
 }
 await p.selectOption('.work-frame select','块心')
 await p.click('#pick-origin')
 let front=await facePoint(2)
 await p.mouse.move(...front)
 const box=await p.evaluate(()=>{
   const {viewport:v,project:g}=window.frameState()
   const mesh=v.datumView.box
   return [mesh.visible,mesh.scale.toArray(),v.workFrameAt(g.grids[0].id,mesh.position).origin]
 })
 assert.ok(box[0]&&box[1].every(x=>Math.abs(x-.5)<1e-6))
 assert.ok(box[2].every((x,i)=>Math.abs(x-[.25,1.25,.25][i])<1e-6))
 await p.mouse.click(...front)
 const picked=await work()
 await p.click('#pick-direction')
 front=await facePoint(2)
 const aim=()=>p.evaluate(()=>{
   const {viewport:v}=window.frameState(),d=v.datumView
   return [d.cursor.visible,d.arrow.visible,d.front.visible,d.cursor.position.distanceTo(d.marker.position),
     d.cursor.quaternion.toArray(),d.arrow.quaternion.toArray()]
 })
 await p.mouse.move(front[0]+70,front[1]-95)
 await p.waitForFunction(()=>window.frameState().viewport.datumView.forwardTag.visible)
 const first=await aim()
 assert.deepEqual(first.slice(0,4),[true,true,false,0])
 await p.mouse.move(front[0]+85,front[1]-95)
 assert.notDeepEqual((await aim())[4],first[4])
 await p.mouse.click(...front)
 assert.deepEqual(await work(),picked)
 assert.ok(await p.evaluate(()=>window.frameState().viewport.hasOriginPick()))
 const up=await facePoint(1)
 await p.mouse.move(up[0]+3,up[1]+2)
 assert.deepEqual((await aim()).slice(0,4),[true,true,true,0])
 await p.waitForFunction(()=>window.frameState().viewport.datumView.upTag.visible)
 const tags=await p.evaluate(()=>{
   const v=window.frameState().viewport,d=v.datumView
   return [d.forwardTag,d.upTag].map(t=>[t.name,...t.position.clone().project(v.camera).toArray()])
 })
 assert.deepEqual(tags.map(t=>t[0]),['前 −Z','上 +Y'])
 assert.ok(tags.every(t=>t.slice(1).every(x=>Math.abs(x)<1)))
 await p.screenshot({path:'.bench/axis-tags.png',clip:{x:up[0]-135,y:up[1]-95,width:270,height:190}})
 await p.mouse.click(up[0]+3,up[1]+2)
 const aligned=await p.evaluate(()=>{
   const {viewport:v,project:g}=window.frameState()
   const root=v.gridNodes.get(g.grids[0].id)
   return [root.localToWorld(v.camera.position.clone().set(.25,1.25,.25)).length(),
     ...[2,1].map(i=>v.camera.position.clone().set(0,0,0).setComponent(i,1).transformDirection(root.matrixWorld).getComponent(i))]
 })
 console.log('aligned',aligned)
 assert.ok(aligned[0]<1e-6&&aligned[1]<-.99999&&aligned[2]>.99999)
 await p.keyboard.press('Control+z')
 assert.deepEqual(await work(),picked)
 await p.keyboard.press('Control+z')
 assert.deepEqual(await work(),oldFrame)
 await p.click('#pick-direction')
 const anchor=await facePoint(2)
 const empty=[anchor[0]+75,anchor[1]-95]
 assert.ok(await p.evaluate(([clientX,clientY])=>!window.frameState().viewport.hitId({clientX,clientY}),empty))
 await p.mouse.click(...empty)
 await p.mouse.click(empty[0]+40,empty[1]+12)
 assert.ok(!(await p.evaluate(()=>window.frameState().viewport.hasOriginPick())))
 await p.keyboard.press('Control+z')
 assert.deepEqual(await work(),oldFrame)
 await p.click('#pick-direction')
 await p.mouse.click(...await facePoint(2))
 await p.keyboard.press('Escape')
 assert.deepEqual(await work(),oldFrame)
 assert.equal(await p.evaluate(()=>window.frameState().viewport.hasOriginPick()),false)
 await p.evaluate(()=>{
   const {viewport:v}=window.frameState()
   v.setView(v.camera.position.clone().set(1,1,-1).normalize())
   v.setParallelProjection(true)
   v.camera.zoom=.005
   v.camera.updateProjectionMatrix()
   v.dirty=true
 })
 await p.waitForTimeout(400)
 const previous=await work()
 await p.getByText('定位原点',{exact:true}).click()
 assert.deepEqual(previous,await work())
 assert.ok(await p.evaluate(()=>window.frameState().viewport.controls.target.length()<1e-6))
 await p.screenshot({path:'.bench/frame-far.png'})
 assert.ok(await p.evaluate(()=>{
   const {viewport:v}=window.frameState()
   return v.worldLabels.every(l=>l.visible&&Math.abs(l.position.clone().project(v.camera).z)<1)
 }))
 assert.deepEqual(await p.evaluate(()=>{
   const v=window.frameState().viewport
   v.setView(v.camera.position.clone().set(1,0,0))
   return v.worldLabels.map(l=>l.name)
 }),['+X 右','+Y 上','+Z 后','−X 左','−Y 下','−Z 前'])
 await p.waitForFunction(()=>window.frameState().viewport.worldLabels.filter(l=>l.visible).length===4)
 // Enclosed 7×3×3 hull with an empty, inaccessible center.
 const hull=JSON.parse(readFileSync('examples/assembly/01-rail.sede.json','utf8'))
 const grid=hull.grids[0],template=grid.blocks[0]
 grid.blocks=[]
 for(let x=0;x<7;x++)for(let y=0;y<3;y++)for(let z=0;z<3;z++){
   if(x&&x<6&&y===1&&z===1)continue
   grid.blocks.push({...template,id:String(8000+grid.blocks.length),min:[x+10,y,z]})
 }
 hull.components.length=1
 hull.components[0].blockIds=grid.blocks.map(b=>b.id)
 await p.setInputFiles('#file-project',{name:'hull.sede.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(hull))})
 await p.waitForFunction(()=>window.frameState().project.grids[0].blocks.length===58)
 await p.getByText('整机居中',{exact:true}).click()
 const center=await work()
 assert.deepEqual(center.origin,[6.75,.75,.75])
 await p.click('#pick-direction')
 for(const axis of [0,1]){
   const xy=await p.evaluate(i=>{
     const {viewport:v,project:g}=window.frameState()
     const root=v.gridNodes.get(g.grids[0].id)
     v.setView(v.camera.position.clone().set(0,0,0).setComponent(i,1).transformDirection(root.matrixWorld))
     const r=v.canvas.getBoundingClientRect()
     return [r.left+r.width/2,r.top+r.height/2]
   },axis)
   await p.waitForTimeout(350)
   await p.mouse.click(...xy)
 }
 assert.deepEqual((await work()).origin,center.origin)
 assert.notDeepEqual((await work()).rotation,center.rotation)
 await p.keyboard.press('Control+z')
 assert.deepEqual(await work(),center)
 console.log('Enclosed hull OK')
 assert.deepEqual(errors,[])
 console.log('PASS')
}finally{await browser.close();await server.close()}
