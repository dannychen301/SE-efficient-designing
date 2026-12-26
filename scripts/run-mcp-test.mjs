import {createServer} from 'vite'
import {spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
mkdirSync('.bench',{recursive:true})
const kestrel=process.argv.includes("--kestrel")
const plane=kestrel||process.argv.includes("--plane"),port=plane?5247:5199
const server=await createServer({cacheDir:'node_modules/.vite-mcp',server:{port,strictPort:true,host:'127.0.0.1',watch:null,hmr:false},plugins:[{name:'isolated-mcp-test',transform(code,id){
 if(id.endsWith('/src/main.ts') && process.argv.includes('--turrets'))return code+`
if(location.search==="?sandbox=test")void (async()=>{
  while(connectingContent)await new Promise(r=>setTimeout(r,100))
  const items=catalog.filter(i=>/turret/i.test(i.type+' '+i.subtype)&&i.modelPath&&!/control|mount/i.test(i.type+' '+i.subtype))
  for(const size of ['Small','Large']){
    const g=project.grids[0]
    g.size=size
    g.blocks=items.filter(i=>i.size===size).map((i,k)=>createBlock(i.type,i.subtype,[k%4*8,0,Math.floor(k/4)*10],i.dimensions))
    renderAll(true)
        for(let count=0;count<100&&g.blocks.some(b=>!viewport.blocks.get(b.id).children.some(o=>o.userData.nativeModel));count++)await new Promise(r=>setTimeout(r,100))
    const result=g.blocks.map(b=>(b.subtype||b.type)+'='+viewport.blocks.get(b.id).children.find(o=>o.userData.nativeModel)?.children.length)
    project.name+=' '+result.join(' ')
    if(!g.blocks.length||result.some(s=>s.endsWith('=1')||s.endsWith('undefined')))project.name='FAIL '+project.name
  }
  if(!project.name.startsWith('FAIL'))project.name='OK '+project.name
  viewport.fit()
  mcpButton.onclick()
})().catch(e=>{project.name=String(e);mcpButton.onclick()})
`
 if(id.endsWith('/src/main.ts') && process.argv.includes('--fit'))return code+`
if(location.search==="?sandbox=test")void (async()=>{
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const tick=()=>new Promise(r=>requestAnimationFrame(r))
  const g=project.grids[0]
  for(let i=0;i<9;i++)g.blocks.push(createBlock('CubeBlock','LargeBlockArmorBlock',[i,0,0],[1,1,1]))
  renderAll(true)
  await tick()
  document.querySelectorAll('.work-frame button').forEach(b=>{if(b.textContent==='整机居中')b.click()})
  check(Math.abs(viewport.ground.position.x)===1.25&&Math.abs(viewport.ground.position.z)===1.25,'phase')
  document.getElementById('display-button').click();await tick()
  check(document.getElementById('display-panel').matches(':popover-open'),'menu')
  const toggle=id=>document.getElementById(id).click()
  toggle('world-axes')
  const first=g.blocks[0]
  viewport.selectExisting(first.id,g.id)
  const axes=viewport.blocks.get(first.id).children.find(n=>n.userData.blockLocalAxes)
  check(axes.visible,'independent axes')
  toggle('local-axes');check(!axes.visible,'hide local')
  toggle('local-axes');check(axes.visible,'restore local')
  toggle('toggle-collision');check(viewport.envelopeVisible,'envelope')
  toggle('toggle-collision')
  toggle('collision-warnings');check(!viewport.showWarnings,'warnings')
  toggle('collision-warnings')
  document.getElementById('display-button').click()
  groundToggle.click();await tick();check(!viewport.ground.visible,'hide')
  groundToggle.click();await tick();check(viewport.ground.visible,'show')
  for(const parallel of [true,false]){
    viewport.setParallelProjection(parallel)
    document.getElementById('fit-view').click()
    await tick()
    check(!viewport.worldAxes.visible && viewport.worldLabels.every(l=>!l.visible),'hide world')
    let span=0
    for(const x of [-11.25,11.25])for(const y of [-1.25,1.25])for(const z of [-1.25,1.25]){
      const pt=new Vector3(x,y,z).project(viewport.camera)
      span=Math.max(span,Math.abs(pt.x),Math.abs(pt.y))
    }
    check(span<=1&&span>0.45,'fit '+parallel+' '+span)
  }
  project=newProject();resetAssemblyView();activeGridId=project.grids[0].id;activeComponentId=project.components[0].id
  renderAll(true);mcpButton.onclick()
})().catch(e=>{project.name=String(e);mcpButton.onclick()})
`
 if(id.endsWith('/src/main.ts') && process.argv.includes('--origin'))return code+`
if(location.search==="?sandbox=test")void (async()=>{
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const click=text=>Array.from(document.querySelectorAll('.work-frame button')).find(b=>b.textContent===text).click()
  const g=project.grids[0]
  for(const x of [113,114])executeMcp('sede_place',{gridId:g.id,part:'armor',min:[x,-42,63]})
  project=importBlueprint(exportBlueprint(project),'offset.sbc',catalog)
  activeGridId=project.grids[0].id;renderAll(true)
  check(viewport.assemblyCenter().length()>100,'offset')
  click('整机居中')
  check(viewport.assemblyCenter().length()<1e-6,'center')
  const canvas=document.querySelector('#viewport'),r=canvas.getBoundingClientRect()
  viewport.camera.updateMatrixWorld()
  const point=viewport.blocks.values().next().value.getWorldPosition(new Vector3()).project(viewport.camera)
  click('拾取原点')
  viewport.pick(new MouseEvent('click',{clientX:r.left+r.width*(1+point.x)/2,clientY:r.top+r.height*(1-point.y)/2,button:0}))
  check(viewport.assemblyCenter().length()>0.1,'pick missed')
  const anchor=new Vector3(...project.workFrame.origin)
  click('指定方向')
  for(const [x,y] of [[.7,.5],[.5,.25]])viewport.pick(new MouseEvent('click',{clientX:r.left+r.width*x,clientY:r.top+r.height*y,button:0}))
  check(viewport.gridNodes.get(activeGridId).localToWorld(anchor).length()<1e-6,'pivot')
  undo();undo();check(viewport.assemblyCenter().length()<1e-6,'undo')
  project=newProject();resetAssemblyView();activeGridId=project.grids[0].id;activeComponentId=project.components[0].id
  renderAll(true);mcpButton.onclick()
})().catch(e=>{project.name=String(e);mcpButton.onclick()})
`
 if(id.endsWith('/src/main.ts') && process.argv.includes('--assembly'))return code+`
if(location.search==="?sandbox=test")void (async()=>{
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const submit=async (values)=>{
    const form=document.querySelector('.form-modal')
    for(const [key,value] of Object.entries(values))form.elements.namedItem(key).value=value
    form.requestSubmit()
    await Promise.resolve()
  }
  const tool=text=>{
    const btn=Array.from(document.querySelectorAll('.part-tools button')).find(b=>b.textContent===text)
    check(btn,'missing tool '+text)
    btn.click()
  }
  const g=currentGrid()
  g.blocks=[0,1,2].map(x=>createBlock('CubeBlock','LargeBlockArmorBlock',[x,0,0],[1,1,1]))
  renderAll(true)
  viewport.onMultiSelect(g.blocks.slice(1).map(b=>b.id),false)
  tool('建组件');await submit({name:'wing'})
  const wing=activeComponentId
  check(members(project,wing).length===2&&project.components[0].blockIds.length===1,'split')
  tool('局部轴');await submit({forward:'Left',up:'Up'})
  tool('移动');await submit({X:'1'})
  check(currentGrid().blocks[1].min.join()==='1,0,-1','local move')
  tool('旋转');await submit({axis:'Y',turn:'90'})
  check(currentGrid().blocks[2].min.join()==='1,0,-2','local rotate')
  tool('对称面');await submit({X:'-0.5'})
  check(viewport.symmetryGuides.length===1,'guide')
  tool('镜像');await submit({axis:'X'})
  check(currentGrid().blocks.length===5&&currentGrid().blocks[3].min[0]===-2,'mirror')
  check(project.components.length===3&&members(project,activeComponentId).length===2,'mirror ownership')
  const saved=decodeProject(JSON.parse(sessionStore.getItem('sede.recovery')))
  check(saved.components[2].frame.origin[0]===-2&&saved.grids[0].symmetry.X===-.5,'frame roundtrip')
  const native=importBlueprint(exportBlueprint(project))
  check(native.grids[0].blocks.length===5&&native.grids[0].symmetry.X===-.5,'native')
  undo();check(currentGrid().blocks.length===3,'undo mirror')
  redo();check(currentGrid().blocks.length===5,'redo mirror')
  project=newProject();resetAssemblyView();activeGridId=project.grids[0].id;activeComponentId=project.components[0].id
  selectedBlockId=undefined;renderAll(true)
  const root=activeComponentId
  document.getElementById('add-component').click()
  await submit({name:'arm'})
  const arm=activeComponentId
  check(root!==arm,'create')
  document.getElementById('add-grid').click()
  await submit({name:'test-grid',size:'Small'})
  const id=activeGridId
  check(owner(id).id===arm,'owner')
  document.getElementById('place-block').click()
  check(currentGrid().blocks.length===1,'place')
  const clickTitle=text=>Array.from(document.querySelectorAll('#tree button')).find(b=>b.title===text).click()
  clickTitle('切换隔离 test-grid')
  check(!viewport.gridNodes.get(project.grids[0].id).visible,'isolate')
  clickTitle('取消隔离并显示所有网格')
  clickTitle('隐藏 test-grid')
  check(!viewport.gridNodes.get(id).visible && viewport.pickTargets().length===0,'hidden')
  clickTitle('显示 test-grid')
  clickTitle('名称与所属装配体 · test-grid')
  await submit({name:'gripper',parent:root})
  check(owner(id).id===root,'move')
  undo();check(owner(id).id===arm,'undo')
  redo();check(decodeProject(JSON.parse(sessionStore.getItem('sede.recovery'))).components[0].gridIds.includes(id),'persist')
  clickTitle('名称与所属装配体 · arm')
  await submit({mode:'dissolve'})
  check(project.components.length===1 && project.grids.length===2,'dissolve')
  clickTitle('按基座和子网格分组')
  check(document.querySelectorAll('#tree .grid').length===2,'mechanical')
  project=newProject();resetAssemblyView();activeGridId=project.grids[0].id;activeComponentId=project.components[0].id
  prepareGridTools('Large');renderAll(true)
  const base=executeMcp('sede_place',{gridId:activeGridId,part:'rotor',min:[0,0,0]})
  const j=project.joints[0]
  check(j&&base.jointId===j.id,'rotor')
  const before=JSON.stringify([project.grids[1].position,project.grids[1].quaternion,j])
  document.getElementById('add-component').click()
  await submit({name:'wrist'})
  const wrist=activeComponentId
  clickTitle('名称与所属装配体 · '+project.grids[1].name)
  await submit({name:'head',parent:wrist})
  check(owner(j.topGridId).id===wrist&&before===JSON.stringify([project.grids[1].position,project.grids[1].quaternion,j]),'joint changed')
  clickTitle('按基座和子网格分组')
  check(document.querySelector('#tree .link-caption').textContent.includes(j.name),'link label')
  executeMcp('sede_move_joint',{jointId:j.id,angle:45})
  check(j.angle===45&&executeMcp('sede_export',{}).links===1,'export')
  project=newProject();resetAssemblyView();activeGridId=project.grids[0].id;activeComponentId=project.components[0].id
  prepareGridTools('Large');renderAll(true);mcpButton.onclick()
})().catch(e=>{project.name=String(e);project.grids[0].blocks=[];mcpButton.onclick()})
`
 if(id.endsWith('/src/main.ts') && process.argv.includes('--refresh'))return code+`
if(location.search==="?sandbox=test"){
  if(!sessionStorage.getItem('testStage')){
    sessionStorage.setItem('testStage','1')
    project.name='refresh-check'
    placementMode=true
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'r',ctrlKey:true,cancelable:true}))
  }else if(project.name==='refresh-check' && sessionStorage.getItem('testStage')==='1'){
    sessionStorage.setItem('testStage','2')
    project.name='button-check'
    refreshButton.click()
  }else if(project.name==='button-check')mcpButton.onclick()
}`
 if(id.endsWith('/src/main.ts') && (process.argv.includes('--small')||plane))return code+`
if(location.search==="?sandbox=test"){
  const created=startNewProject()
  const form=document.querySelector('.form-modal')
  if(${plane}){
    form.elements.namedItem('name').value='${kestrel?'Kestrel K-27':'SEDE Ion Scout 01'}'
    const signature=p=>p.grids.flatMap(g=>g.blocks.map(b=>JSON.stringify([b.type,b.subtype,b.min,b.forward,b.up,b.color?.map(n=>n.toFixed(5))]))).sort().join('|')
    const exportCheck=executeMcp
    executeMcp=(name,input)=>{
      const result=exportCheck(name,input)
      if(name==='sede_export'&&result.format!=='project'&&signature(importBlueprint(result.xml,'bp.sbc',catalog))!==signature(project))throw Error('Plane identity, orientation, paint or cell mismatch')
      return result
    }
  }
  form.elements.namedItem('size').value='Small'
  form.requestSubmit()
  created.then(()=>{
    if(currentGrid().size==='Small' && activeCatalog.subtype==='SmallBlockArmorBlock' && !document.getElementById('lib-size'))mcpButton.onclick()
  })
}`
 if(id.endsWith('/src/main.ts'))return code+'\nif(location.search==="?sandbox=test")mcpButton.onclick()'
}}]})
await server.listen()
const browser=spawn(process.env.SEDE_TEST_BROWSER||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--window-size=1680,1040','--no-first-run','--disable-background-networking','--enable-unsafe-swiftshader','--user-data-dir='+mkdtempSync(resolve('.bench/mcp-')),'http://127.0.0.1:'+port+'/?sandbox=test'],{windowsHide:true,stdio:'ignore'})
try{
 await new Promise(r=>setTimeout(r,process.argv.includes('--turrets')?24000:6000))
 const test=spawn(process.execPath,[kestrel?'scripts/test-kestrel.mjs':plane?'scripts/test-plane.mjs':'scripts/test-mcp.mjs','--empty-test',...process.argv.slice(2)],{env:{...process.env,SEDE_PORT:String(port)},stdio:'inherit'})
 process.exitCode=await new Promise(r=>test.on('exit',r))
}finally{browser.kill();await server.close()}









