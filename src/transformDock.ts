import type {DesignViewport} from './viewport.ts'
import type {Component,Vec3} from './types.ts'
type Axis='X'|'Y'|'Z'
const axes:Axis[]=['X','Y','Z']
let close:(()=>void)|undefined
export function cancelTransform(){close?.()}
export function openTransform(view:DesignViewport,ids:string[],frame:NonNullable<Component['frame']>,kind:'move'|'copy'|'rotate',apply:(offset:Vec3,axis:Axis,turn:number)=>void){
  cancelTransform()
  const rotate=kind==='rotate'
  const panel=document.createElement('form')
  panel.className='transform-dock form-modal'
  panel.innerHTML=`<header><strong>${rotate?'旋转':kind==='move'?'移动':'复制'}</strong> · ${ids.length} 块 <button type="button" aria-label="取消变换">×</button></header>
    <p>${rotate?'拖动模型上的圆环，按 90° 吸附':'拖动模型上的箭头，按整格吸附'}</p>
    <div class="transform-values">${rotate?
      '<label>局部轴<select name="axis"><option>X</option><option selected>Y</option><option>Z</option></select></label><label>角度<select name="turn">'+[0,90,-90,180,-180,270,-270].map(a=>'<option value="'+a+'">'+a+'°</option>').join('')+'</select></label>':
      axes.map(a=>'<label>'+a+'<input name="'+a+'" type="number" step="1" required value="0"></label>').join('')}</div>
    <output role="status"></output><footer><button type="button" class="btn quiet">取消</button><button type="submit" class="btn primary">应用</button></footer>`
  document.querySelector('.center')!.append(panel)
  const field=(a:string)=>panel.elements.namedItem(a) as HTMLInputElement
  const msg=panel.querySelector('output')!
  function read():[Vec3,Axis,number]{
    return rotate?[[0,0,0],field('axis').value as Axis,+field('turn').value/90]:[axes.map(a=>+field(a).value) as Vec3,'Y',0]
  }
  function finish(){
    close=undefined
    window.removeEventListener('keydown',key,true)
    panel.remove()
    view.endTransform()
  }
  function key(e:KeyboardEvent){
    if(e.key==='Escape'||e.key==='Enter'){
      e.preventDefault();e.stopImmediatePropagation()
      if(e.key==='Escape')finish();else panel.requestSubmit()
    }else if(!panel.contains(e.target as Node)&&!e.ctrlKey&&!e.metaKey)e.stopImmediatePropagation()
  }
  close=finish
  window.addEventListener('keydown',key,true)
  panel.querySelectorAll('button[type=button]').forEach(b=>b.addEventListener('click',finish))
  panel.oninput=()=>{
    msg.textContent=''
    if(panel.checkValidity())view.previewTransform(...read())
  }
  panel.onsubmit=e=>{
    e.preventDefault()
    const [offset,axis,turn]=read()
    if(!offset.some(Boolean)&&!turn){msg.textContent='请先拖动手柄或输入数值';return}
    try{apply(offset,axis,turn)}catch(err){msg.textContent=err instanceof Error?err.message:String(err)}
  }
  view.beginTransform(ids,frame,kind,(offset,axis,turn)=>{
    msg.textContent=''
    if(rotate){
      field('axis').value=axis
      field('turn').value=String(turn%4*90)
    }else axes.forEach((a,i)=>field(a).value=String(offset[i]))
  })
}
