export type Mode='select'|'place'|'plane'|'transform'|'origin'
type Actions={
 mode:()=>Mode
 click:(e:PointerEvent)=>void
 box:(x:number,y:number,e:PointerEvent)=>void
 hit:(e:MouseEvent)=>string|undefined
 remove:(id:string)=>void
 warn:(id?:string)=>void
 tool:(e:PointerEvent,mode:Mode)=>void
 fit:()=>void
}

// Bind the command at press time. Crossing the threshold permanently disarms a click.
export function bindInput(canvas:HTMLCanvasElement,a:Actions){
 let press:{x:number,y:number,id:number,button:number,mode:Mode,target?:string,drag:boolean,box?:HTMLDivElement}|undefined
 let middle:{x:number,y:number,time:number}|undefined
 function reset(){
   press?.box?.remove()
   if(press?.target)a.warn()
   press=undefined
 }
 canvas.addEventListener('contextmenu',e=>e.preventDefault())
 canvas.addEventListener('auxclick',e=>e.preventDefault())
 canvas.addEventListener('pointerdown',e=>{
   if(e.pointerType==='touch')return
   reset()
   if(e.button>2||e.buttons!==[1,4,2][e.button])return
   const mode=a.mode()
   press={x:e.clientX,y:e.clientY,id:e.pointerId,button:e.button,mode,drag:false}
   if(e.button===1){e.preventDefault();return}
   middle=undefined
   e.stopImmediatePropagation()
   canvas.setPointerCapture(e.pointerId)
   if(e.button===2&&(mode==='place'||mode==='select')){
     press.target=a.hit(e)
     if(press.target)a.warn(press.target)
   }
 },true)
 function move(e:PointerEvent){
   const p=press
   if(!p||p.id!==e.pointerId)return
   if(Math.hypot(e.clientX-p.x,e.clientY-p.y)<5&&!p.drag)return
   if(!p.drag&&p.target)a.warn()
   p.drag=true
   if(p.button!==0||!(p.mode==='select'||p.mode==='place'&&e.shiftKey))return
   if(!p.box){
     p.box=document.createElement('div')
     p.box.style.cssText='position:fixed;pointer-events:none;z-index:9999;border:1px solid #6bddf5;background:#6bddf525'
     document.body.append(p.box)
   }
   Object.assign(p.box.style,{left:Math.min(p.x,e.clientX)+'px',top:Math.min(p.y,e.clientY)+'px',width:Math.abs(e.clientX-p.x)+'px',height:Math.abs(e.clientY-p.y)+'px'})
 }
 canvas.addEventListener('pointermove',move,true)
 canvas.addEventListener('pointerup',e=>{
   const p=press
   if(!p||p.id!==e.pointerId)return
   move(e);reset()
   if(e.button!==p.button||a.mode()!==p.mode)return
   if(p.drag){middle=undefined;if(p.box)a.box(p.x,p.y,e);return}
   if(e.button===1){
     if(middle&&e.timeStamp-middle.time<400&&Math.hypot(p.x-middle.x,p.y-middle.y)<6){middle=undefined;a.fit()}
     else middle={x:p.x,y:p.y,time:e.timeStamp}
     return
   }
   if(p.mode==='plane'||p.mode==='transform'||p.mode==='origin'&&e.button===2)return a.tool(e,p.mode)
   if(e.button===0)a.click(e)
   else if(p.target&&a.hit(e)===p.target)a.remove(p.target)
 },true)
 canvas.addEventListener('lostpointercapture',reset)
 canvas.addEventListener('pointercancel',reset)
 window.addEventListener('blur',reset)
 window.addEventListener('keydown',e=>{if(press&&e.key==='Escape')reset()},true)
 return reset
}
