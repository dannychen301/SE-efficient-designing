import './guide.css'
import {translate} from './i18n.ts'

const sections: [string, string[][]][] = [
  ['视窗与选择',[
    ['世界坐标','SE 原版方向为 −Z 前、+Z 后、+X 右、−X 左、+Y 上、−Y 下。与视线重合的轴标签自动隐藏。'],
    ['模型精度','显示菜单可选低模、LOD 3 至 LOD 0 或自动。数字越小越精细，缺档时回退到可用模型。装甲保留原有优化。'],
    ['中键拖动','旋转视角。按住 Shift 平移，滚轮缩放，双击中键适配全部。'],
    ['导出视窗 PNG','点适配视图旁的相机按钮，按当前画布分辨率保存。只导出三维画面。如需纯模型图，先在显示菜单关闭网格和坐标轴，并取消选择。'],
    ['视角方块','正视时显示白框，左下 ↺、右下 ↻ 分别将画面逆时针、顺时针旋转 90°。仅改变视图。'],
    ['F','优先聚焦指针下的方块，否则聚焦选区或网格。'],
    ['左键','选择方块，拖动框选。Ctrl 点选可增减选区。'],
    ['右键','在视窗按住预览删除，原位松开删除，拖开取消。Ctrl + 右拖线删，Ctrl + Shift + 右拖面删。空格切换轴或平面。装配树中右键管理名称和归属。'],
    ['F8','收起左右面板与时间轴，再按恢复。双击分隔条恢复单个面板尺寸。']
  ]],
  ['剖视与内部建造',[
    ['剖面外观','分别点底色或线色，再点 P 色板中的色格。切换色板时跟随同一格，直接点颜色框可改为自定义色。取消填底可在原材质上叠加斜线，选择无线条即可恢复原貌。仅影响视窗。'],
    ['显示 → 剖视','默认按工作坐标的 X、Y、Z 逐格剖切，0 经过工作原点，步长取主网格格长。点击隐藏方向翻面。选中子网格后点「用局部轴」可沿它自身的坐标剖切。'],
    ['格界','隐藏 +Y 时，格界 3 隐藏从 Y=3 起的整块。跨面设备完整保留，红底或斜线只标记相邻实心装甲间的断面。'],
    ['内部施工','正常使用 G、左键放置、右键删除和 Ctrl 拖建。隐藏侧仍然占格。× 恢复完整显示，不撤销施工。']
  ]],
  ['工作坐标与蓝图',[
    ['拾取原点','按角点、面心或块心吸附，点击一次设置原点，保留方向。也可点整机居中，使用所有网格占格包围盒的中心。'],
    ['指定方向','保持原点，依次指向前方和上方。可点船体外部或空白处。浅色箭头跟随鼠标，实色箭头吸附至主网格轴。蓝色为前 −Z，绿色为上 +Y。Esc 取消。'],
    ['定位原点','只平移相机。双击中键重新适配模型。'],
    ['规范化导出','将当前工作坐标写入新蓝图的网格世界位姿，保留 Min 和子网格关系。普通导出保留原坐标。游戏重新保存后可能移除工作基准标记。']
  ]],
  ['G 方块库与放置',[
    ['G','输入名称或型号，方向键浏览。双击或 Ctrl + Enter 立即建造。'],
    ['Enter → 1–9','选择搜索首项后按数字分配槽位。视窗按 1–9 使用，0 取消放置。'],
    ['跨网格工具栏','大小网格共用槽位，自动切换到配对方块。没有对应尺寸或 DLC 未启用时保留原槽，切回可继续使用。'],
    ['Shift + 滚轮','翻页。悬停槽位滚轮切换变体，放置中 Alt + 滚轮切换变体。'],
    ['左键放置','空网格先放首块，其余对准有效安装面。Ctrl 拖线，Ctrl + Shift 拖面。空格换轴或平面，跳过占用和无法连接的位置。'],
    ['R / Shift + R','旋转 90° / 切换接触面。'],
    ['Home / End','绕 X 轴旋转。PgUp / PgDn 绕 Y 轴，Insert / Delete 绕 Z 轴。'],
    ['Delete','放置时绕 Z 轴反向旋转，选择模式下删除选区。']
  ]],
  ['K 终端与关节',[
    ['K','切换终端。按类型和网格过滤，找不到方块时检查“显示隐藏项”。'],
    ['Ctrl + F','在终端内聚焦搜索，输入名称、类型或网格，Enter 选择首项。'],
    ['机械参数','拖动滑块粗调，输入数值后按 Enter 确认。转角用度，活塞行程用毫米，转子间距用米。'],
    ['姿态与关键帧','在 CAD 运动学中定义关节，再退出终端保存姿态或设为关键帧。']
  ]],
  ['P 涂装',[
    ['色库','基础色只读。输入颜色名称后点收藏当前色。点击收藏取色，再追加到当前色板或覆盖所选色槽。色库只保存颜色，色板可同时保存皮肤。'],
    ['悬停','按住 Ctrl 或 Shift 预览对应范围，两键同时按预览整网格。松键缩回，移开恢复，左键应用。皮肤点击后生效。'],
    ['P','切换涂装。勾选颜色或皮肤，左键应用。保存到色槽仅更新色板。'],
    ['Shift + P','指向方块吸色。涂装中也可 Alt + 左键吸色，采样会启用皮肤。'],
    ['[ / ]','切换上一个或下一个色槽。'],
    ['Ctrl / Shift','配合左键涂装 3×3×3 或 5×5×5 范围。Ctrl + Shift + 左键涂整个命中网格。']
  ]],
  ['对称与变换',[
    ['M','循环选择对称面，左键设置，右键清除，Esc 退出设置。'],
    ['N','切换对称放置和删除，关闭时保留平面。'],
    ['移动、旋转、复制','在变换面板确认数值，Enter 或视窗左键应用，Esc 或右键取消。']
  ]],
  ['显示与检查',[
    ['显示','大工程可用低模或均衡调整结构，再切换高清检查材质。网格、坐标轴和线框可单独开关。'],
    ['碰撞包络','青色表示原版碰撞形状，橙色表示估算。干涉候选需核对姿态与关节。'],
    ['DLC','按实际拥有的扩展包筛选方块。取消勾选只隐藏库中的项目，不会删掉已建方块。'],
    ['太空分析','设置制动初速后重算。结果对应当前姿态下的真空环境，修改工程后需重新计算。'],
    ['性能','查看帧间隔、渲染提交、场景重建的统计。更新后可导出 JSON。']
  ]],
  ['工程与恢复',[
    ['Ctrl + Z / Ctrl + Y','撤销 / 重做。编辑文本时使用输入框自身的撤销。'],
    ['保存工程','保留设计信息用 .sede.json。需要游戏蓝图时导出 .sbc，并检查连接与干涉提示。'],
    ['F5 / Ctrl + R','刷新编辑器会清空撤销记录并断开 MCP，建议先保存工程。'],
    ['Esc','关闭当前菜单或取消当前操作。编辑文字时先退出输入，再用字母快捷键。']
  ]]
]

export function installGuide(){
  const button=document.createElement('button')
  button.className='view-btn'
  button.id='open-guide'
  button.textContent='操作说明 F1'
  button.setAttribute('aria-keyshortcuts','F1')
  document.querySelector('#selection-status')!.after(button)
  const dialog=document.createElement('dialog')
  dialog.id='operation-guide'
  dialog.setAttribute('aria-labelledby','guide-heading')
  dialog.innerHTML=`<header><strong id="guide-heading">操作说明</strong>
    <input type="search" aria-label="搜索操作或按键" placeholder="搜索操作或按键，例如吸色、旋转、Ctrl">
    <button class="btn quiet">关闭 Esc</button></header><div class="guide-body"></div>
    <p role="status" hidden>没有匹配的操作，请换个关键词。</p>`
  document.body.append(dialog)
  const search=dialog.querySelector('input')!
  const container=dialog.querySelector<HTMLElement>('.guide-body')!
  const empty=dialog.querySelector('p')!
  const normalize=(s:string)=>s.toLowerCase().replace(/\s/g,'')
  const groups=sections.map(([title,entries])=>{
    const group=document.createElement('section')
    const heading=document.createElement('h3')
    heading.textContent=title
    group.append(heading)
    const rows=entries.map(([action,desc])=>{
      const row=document.createElement('div')
      const label=document.createElement('kbd')
      label.textContent=action
      row.append(label,desc)
      group.append(row)
      return {row,keywords:normalize(title+action+desc+translate(title)+translate(action)+translate(desc))}
    })
    return {group,rows}
  })
  function filter(){
    const query=normalize(search.value)
    for(const {group,rows} of groups){
      for(const {row,keywords} of rows)row.hidden=!keywords.includes(query)
      group.hidden=rows.every(({row})=>row.hidden)
    }
    empty.hidden=groups.some(({group})=>!group.hidden)
    container.scrollTop=0
  }
  search.oninput=filter
  function open(){
    if(dialog.open){dialog.close();return}
    const context=document.querySelector('#build-menu[open]')?'G ':
      document.querySelector('#terminal[open]')?'K ':
      document.querySelector('#paint-panel:not([hidden])')?'P ':
      document.querySelector('.transform-dock')?'对称':
      document.querySelector('.perf-panel[open],#dlc-dialog[open],#display-panel:popover-open')?'显示':
      document.querySelector('.view-toolbar.placing')?'G ':'视窗'
    const preferred=groups.find(({group})=>group.firstElementChild?.textContent?.startsWith(context))
    container.append(...groups.map(({group})=>group))
    if(preferred)container.prepend(preferred.group)
    search.value=''
    filter()
    dialog.showModal()
    search.focus()
    container.scrollTop=0
  }
  dialog.onclose=()=>{if(!dialog.open)container.replaceChildren()}
  button.onclick=open
  dialog.querySelector('button')!.onclick=()=>dialog.close()
  window.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(e.key==='F1'&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
      e.preventDefault()
      e.stopImmediatePropagation()
      if(!e.repeat)open()
    }else if(dialog.open){
      e.stopImmediatePropagation()
      if(e.key==='Escape'){e.preventDefault();dialog.close()}
    }
  },true)
}
