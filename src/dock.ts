import {installGuide} from './ui/guide.ts'
import {installLayout} from './ui/layout.ts'
const workspace=document.querySelector<HTMLElement>('.workspace')!
function dock(selector:string,key:string,label:string,vertical:boolean,sign:number,min:number,max:number){
  const panel=document.querySelector<HTMLElement>(selector)!
  const grip=document.createElement('div')
  const toggle=document.createElement('button')
  grip.className='grip '+key
  grip.title='拖动调整'+label+'，双击恢复默认'
  toggle.className='fold'
  grip.append(toggle)
  const host=key==='treeDock'?panel.parentElement!:key==='bottomDock'?document.querySelector<HTMLElement>('.center')!:workspace
  if(key==='treeDock') panel.after(grip)
  else host.append(grip)
  let size=0, folded=false
  const store='sede.layout.'+key
  try{size=Number(localStorage.getItem(store))||0}catch{}
  function update(){
    host.classList.toggle(key+'Closed',folded)
    if(size)host.style.setProperty('--'+key,Math.min(max,Math.max(min,size))+'px')
    else host.style.removeProperty('--'+key)
    toggle.title=(folded?'展开':'收起')+label
    toggle.setAttribute('aria-label',toggle.title)
    toggle.setAttribute('aria-expanded',String(!folded))
    toggle.textContent=vertical?(sign*(folded?-1:1)>0?'▴':'▾'):(sign*(folded?-1:1)>0?'◂':'▸')
  }
  toggle.onclick=()=>{folded=!folded;update()}
  grip.ondblclick=e=>{if(e.target===grip){size=0;folded=false;update();save()}}
  function save(){try{localStorage.setItem(store,String(size))}catch{}}
  grip.onpointerdown=e=>{
    if(e.target!==grip||e.button!==0)return
    e.preventDefault()
    const start=vertical?e.clientY:e.clientX
    const initial=vertical?panel.offsetHeight:panel.offsetWidth
    grip.setPointerCapture(e.pointerId)
    grip.onpointermove=p=>{
      folded=false
      size=Math.min(max,Math.max(min,initial+sign*((vertical?p.clientY:p.clientX)-start)))
      update()
    }
    grip.onlostpointercapture=()=>{grip.onpointermove=null;save()}
  }
  update()
}
dock('.left','leftDock','方块库',false,1,242,740)
dock('.right','rightDock','属性',false,-1,255,600)
dock('.timeline','bottomDock','时间轴',true,-1,105,520)

installLayout()
installGuide()
import './ui/workspace.css'
