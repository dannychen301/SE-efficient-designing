export function installLayout(){
  const toolbar=document.getElementById('viewport-toolbar')!
  const center=toolbar.parentElement!
  new ResizeObserver(()=>{
    center.style.setProperty('--toolbar-height',toolbar.offsetHeight+'px')
  }).observe(toolbar)
  const focus=document.createElement('button')
  focus.className='btn quiet'
  focus.id='focus-layout'
  focus.title='暂时收起左右面板和时间轴，再次按 F8 恢复'
  focus.setAttribute('aria-keyshortcuts','F8')
  const reset=document.createElement('button')
  reset.className='btn quiet'
  reset.textContent='重置布局'
  reset.title='展开所有面板并恢复默认尺寸'
  document.querySelector('.top-actions')!.before(focus,reset)
  let restore:boolean[]|undefined
  const folds=Array.from(document.querySelectorAll<HTMLButtonElement>('.workspace > .grip .fold,.bottomDock .fold'))
  const expanded=(button:HTMLButtonElement)=>button.getAttribute('aria-expanded')==='true'
  function display(){
    focus.textContent=restore?'恢复布局 F8':'专注 F8'
    focus.setAttribute('aria-pressed',String(!!restore))
  }
  focus.onclick=()=>{
    const previous=restore
    restore=previous?undefined:folds.map(expanded)
    folds.forEach((b,i)=>{if(expanded(b)!==(previous?.[i]??false))b.click()})
    display()
  }
  reset.onclick=()=>{
    restore=undefined
    document.querySelectorAll('.workspace .grip').forEach(g=>g.dispatchEvent(new MouseEvent('dblclick')))
    display()
  }
  window.addEventListener('keydown',e=>{
    if(e.key!=='F8'||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.isComposing)return
    if(document.querySelector('dialog[open],.modal-backdrop,.transform-dock')||
       e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable=true]'))return
    e.preventDefault()
    if(!e.repeat)focus.click()
  })
  display()
}
