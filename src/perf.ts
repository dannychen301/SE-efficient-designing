import type { WebGLRenderer } from 'three'

// Inclusive main-thread spans. Never synchronise with the GPU to time a frame.
type Sample = { at: number; ms: number }
const series = new Map<string, Sample[]>()
const actions: { name:string; at:number; ms:number; stages:Record<string,number> }[]=[]
let active:typeof actions[number]|undefined
let last=0, since=0, frames=0, draws=0
let rates={ rafHz:0, drawsPerSecond:0 }
const round=(n:number)=>Math.round(n*100)/100
function record(name:string,at:number,ms:number){
  let samples=series.get(name)
  if(!samples)series.set(name,samples=[])
  if(samples.length===300)samples.shift()
  samples.push({at:round(at),ms:round(ms)})
}
export function timed<T>(name:string,fn:()=>T):T {
  const at=performance.now()
  const root=!active && name!=='hover'
  if(root)active={name,at:round(at),ms:0,stages:{}}
  try{return fn()}finally{
    const ms=performance.now()-at
    record(name,at,ms)
    if(active && root){
      active.ms=round(ms)
      actions.push(active)
      if(actions.length>100)actions.shift()
      active=undefined
    }else if(active)active.stages[name]=round((active.stages[name]??0)+ms)
  }
}
function resetFrame(){last=since=frames=draws=0;rates={rafHz:0,drawsPerSecond:0}}
document.addEventListener('visibilitychange',resetFrame)
export function tick(now:number){
  if(document.hidden)return
  if(last)record('frameInterval',last,now-last)
  last=now
  if(!since){since=now;return}
  frames++
  const seconds=(now-since)/1000
  if(seconds>=1){
    rates={rafHz:round(frames/seconds),drawsPerSecond:round(draws/seconds)}
    since=now;frames=draws=0
  }
}
export function submitted(start:number){
  draws++
  record('renderSubmit',start,performance.now()-start)
}
export function installPerf(renderer:WebGLRenderer, scene:()=>object, save:(json:string)=>void){
  const gl=renderer.getContext()
  const ext=gl.getExtension('WEBGL_debug_renderer_info')
  const gpu=gl.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER)
  const supported=typeof PerformanceObserver!=='undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')
  let cleared=0
  if(supported)new PerformanceObserver(list=>{
    for(const e of list.getEntries())if(e.startTime>=cleared)record('longTask',e.startTime,e.duration)
  }).observe({type:'longtask'})
  function snapshot(){
    const summary=Object.fromEntries(Array.from(series,([name,rows])=>{
      const a=rows.map(r=>r.ms).sort((x,y)=>x-y)
      return [name,{count:a.length,last:rows.at(-1)!.ms,p50:a[Math.ceil(a.length*.5)-1],p95:a[Math.ceil(a.length*.95)-1],max:a.at(-1)}]
    }))
    const {calls,triangles}=renderer.info.render
    return {version:1, timeOrigin:performance.timeOrigin,at:performance.now(),gpu,scene:scene(),...rates,
      lastDraw:{calls,triangles,...renderer.info.memory},longTaskSupported:supported,summary,
      actions:structuredClone(actions),samples:structuredClone(Object.fromEntries(series))}
  }
  function reset(){cleared=performance.now();actions.length=0;series.clear();resetFrame()}
  const download=()=>save(JSON.stringify(snapshot(),null,2))
  Object.assign(window,{sedePerf:{snapshot,reset,download}})
  const button=document.createElement('button')
  button.className='view-btn'
  button.textContent='性能'
  button.title='查看后台性能记录（仅本次会话）'
  const panel=document.createElement('dialog')
  panel.className='perf-panel'
  panel.innerHTML='<strong>性能记录 · 最近 300 次采样</strong><pre></pre><button>更新</button> <button>导出 JSON</button> <button>清空</button> <button>关闭</button>'
  function show(){
    const s=snapshot()
    const labels:Record<string,string>={frameInterval:'帧间隔',renderSubmit:'渲染提交',click:'视窗点击',hover:'悬停拾取',place:'放置请求',append:'场景增量',rebuild:'场景重建',audit:'安装检查',history:'历史记录',recovery:'恢复存档',edit:'编辑',parts:'组件整理',ui:'面板',refresh:'刷新场景',resolve:'吸附',longTask:'主线程长任务',mutation:'数据修改'}
    panel.querySelector('pre')!.textContent=[s.gpu,JSON.stringify(s.scene),
      '帧回调 '+s.rafHz+' Hz    实绘 '+s.drawsPerSecond+' 帧/秒    绘制调用 '+s.lastDraw.calls+'    三角形 '+s.lastDraw.triangles,
      '','毫秒（含子项）      次数    最近     P50     P95    最大',
      ...Object.entries(s.summary).map(([k,v])=>(labels[k]??k)+' '.repeat(Math.max(0,16-2*(labels[k]??k).length))+Object.values(v).map(n=>String(n).padStart(8)).join('')),
      '','渲染提交仅计 CPU 时间。导出含显卡信息与操作耗时，不含蓝图。'].join('\n')
  }
  const [update,exportBtn,clear,close]=panel.querySelectorAll('button')
  update.onclick=show;exportBtn.onclick=download;clear.onclick=()=>{reset();show()};close.onclick=()=>panel.close()
  button.onclick=()=>{show();panel.showModal()}
  document.body.append(panel)
  document.querySelector('.statusbar')!.prepend(button)
}
