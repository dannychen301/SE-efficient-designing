const button=document.createElement('button')
button.id='collision-notice'
button.className='view-btn'
button.hidden=true
button.setAttribute('aria-haspopup','dialog')
document.getElementById('selection-status')!.after(button)
const dialog=document.createElement('dialog')
dialog.id='collision-info'
dialog.setAttribute('aria-label','干涉检查')
dialog.innerHTML=`<strong>干涉检查</strong><p></p>
  <p>在「显示」中打开碰撞包络，检查重叠位置。青色为原版形状，橙色为估算。相邻关节和估算结果需要复核。</p>
  <button class="btn quiet">关闭 Esc</button>`
document.body.append(dialog)
button.onclick=()=>dialog.showModal()
dialog.querySelector('button')!.onclick=()=>dialog.close()

export function updateCollisionNotice(count:number,message:string){
  if(!count&&!dialog.open&&button.hidden)return
  button.hidden=!count
  button.textContent='干涉候选 '+count+' 对'
  button.title=message
  dialog.querySelector('p')!.textContent=message
}
