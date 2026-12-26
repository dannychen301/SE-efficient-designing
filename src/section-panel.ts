import type {Palette} from './paint-panel.ts'
import {cutProject,type Finish,type Slice,type Cut} from './section.ts'
import type {Block,Grid,Project,Vec3} from './types.ts'
import './section.css'

export function sectionPanel(menu:HTMLElement,getGrid:()=>Grid,workGrid:()=>Grid,size:(b:Block)=>Vec3,refresh:()=>void,apply:(finish:Finish)=>void){
  const toggle=document.createElement('button')
  toggle.className='projection-switch'
  toggle.id='section-toggle'
  toggle.setAttribute('role','switch')
  toggle.setAttribute('aria-checked','false')
  toggle.innerHTML='<span>剖视 · 内部建造</span><i></i>'
  menu.append(toggle)
  const panel=document.createElement('div')
  panel.id='section-panel'
  panel.hidden=true
  panel.innerHTML=`
    <div><strong>剖视</strong><span class="section-grid"></span>
      <button title="折叠或展开" data-fold>−</button><button title="切换工作坐标与当前物理网格坐标" data-ref>用局部轴</button>
      <button title="关闭剖视" data-close>×</button></div>
    <div><select aria-label="剖切轴"><option>X</option><option>Y</option><option>Z</option></select>
      <button data-flip title="切换隐藏侧"></button>
      <select aria-label="断面材质"><option value="solid">无线条</option><option value="hatch" selected>平行斜线</option><option value="cross">交叉斜线</option></select></div>
    <div><button data-minus title="减一格">−</button><input type="range" step="1" aria-label="剖面位置">
      <button data-plus title="加一格">+</button><input type="number" aria-label="格界" step="1"></div>
    <div class="section-colors">
      <label><input type="checkbox" checked data-fill>填底</label>
      <button data-channel>底色</button><input type="color" aria-label="自定义底色" value="#c94839">
      <button data-channel>线色</button><input type="color" aria-label="自定义线色" value="#ffc18f">
    </div>
    <div><span data-palette></span><small data-target></small></div>
    <div class="section-slots"></div>
    <small data-count></small>`
  document.querySelector('#viewport')!.after(panel)
  const [axis,style]=panel.querySelectorAll('select')
  const [slider,number]=panel.querySelectorAll('input')
  const [fold,reference,close,flip,minus,plus]=panel.querySelectorAll('button')
  let state:Slice|undefined,cut:Cut|undefined,timer=0
  let center=false
  axis.selectedIndex=1
  fold.onclick=()=>{fold.textContent=panel.classList.toggle('folded')?'+':'−'}
  function reset(){
    panel.classList.remove('folded')
    fold.textContent='−'
    clearTimeout(timer)
    state=cut=undefined
    panel.hidden=true
    toggle.setAttribute('aria-checked','false')
  }
  function sync(grid:Grid){
    const s=state!
    slider.min=String(cut!.min)
    slider.max=String(cut!.max)
    s.edge=cut!.edge
    reference.textContent=s.local?'用工作轴':'用局部轴'
    number.value=slider.value=String(s.edge)
    flip.textContent='隐藏 '+(s.sign===1?'+':'−')+'XYZ'[s.axis]
    const label=panel.querySelector('span')!
    label.textContent=label.title=s.local?'局部 · '+grid.name:'工作坐标'
    panel.querySelector('[data-count]')!.textContent='每格 '+(grid.size==='Small'?'0.5':'2.5')+' m · 跨面整块保留 · 隐藏 '+cut!.hidden.size+' 块'
  }
  function start(grid:Grid,local=false){
    clearTimeout(timer)
    center=true
    state={grid:grid.id,axis:axis.selectedIndex,sign:state?.sign??1,edge:0,local}
    toggle.setAttribute('aria-checked','true')
    panel.hidden=false
    refresh()
  }
  function step(value:number){
    clearTimeout(timer)
    if(!state)return
    const next=Math.min(+slider.max,Math.max(+slider.min,Math.round(value)))
    if(Number.isFinite(next))state.edge=next
    refresh()
  }
  slider.oninput=()=>{
    number.value=slider.value
    clearTimeout(timer)
    timer=window.setTimeout(()=>step(+slider.value),85)
  }
  slider.onchange=()=>step(+slider.value)
  number.onchange=()=>step(number.valueAsNumber)
  minus.onclick=()=>step(+slider.value-1)
  plus.onclick=()=>step(+slider.value+1)
  reference.onclick=()=>state?.local?start(workGrid()):start(getGrid(),true)
  let source:Grid|undefined
  axis.onchange=()=>start(source??workGrid(),state?.local)
  flip.onclick=()=>{state!.sign*=-1;refresh()}
  const fill=panel.querySelector<HTMLInputElement>('[data-fill]')!
  const colors=panel.querySelectorAll<HTMLInputElement>('[type=color]')
  const channels=panel.querySelectorAll<HTMLButtonElement>('[data-channel]')
  const slots=panel.querySelector<HTMLElement>('.section-slots')!
  const links=[-1,-1]
  let active=0
  function drawFinish(){
    channels.forEach((button,i)=>{
      button.setAttribute('aria-pressed',String(i===active))
      button.title=links[i]<0?'自定义颜色':'跟随 P 色板第 '+(links[i]+1)+' 格'
    })
    panel.querySelector('[data-target]')!.textContent='选格关联'+channels[active].textContent
    Array.from(slots.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(i===links[active])))
    apply({base:fill.checked?colors[0].value:null,ink:colors[1].value,pattern:style.value})
  }
  function palette(p:Readonly<Palette>,removed?:number){
    links.forEach((link,i)=>{
      if(removed!==undefined&&link>=removed)links[i]=link===removed?-1:link-1
      if(!p.slots[links[i]])links[i]=-1
    })
    panel.querySelector('[data-palette]')!.textContent='P · '+p.name
    slots.replaceChildren(...p.slots.map((swatch,i)=>{
      const b=document.createElement('button')
      b.style.background=swatch.hex
      b.title=swatch.name+' '+swatch.hex
      b.setAttribute('aria-label',b.title)
      b.onclick=()=>{
        links[active]=i
        colors[active].value=swatch.hex
        drawFinish()
      }
      return b
    }))
    links.forEach((slot,i)=>{if(p.slots[slot])colors[i].value=p.slots[slot].hex})
    drawFinish()
  }
  channels.forEach((button,i)=>{
    button.onclick=()=>{active=i;drawFinish()}
    colors[i].oninput=()=>{active=i;links[i]=-1;drawFinish()}
  })
  fill.onchange=style.onchange=drawFinish
  close.onclick=()=>{reset();refresh()}
  toggle.onclick=()=>{
    if(menu.matches(':popover-open'))menu.hidePopover()
    if(state)close.click()
    else start(workGrid())
  }
  return {
    reset,palette,
    get current(){return cut},
    update(p:Project){
      if(!state)return
      if(!state.local)state.grid=workGrid().id
      source=p.grids.find(g=>g.id===state!.grid)
      if(!source)return reset()
      cut=cutProject(p,state,size,center)
      center=false
      sync(source)
    }
  }
}
