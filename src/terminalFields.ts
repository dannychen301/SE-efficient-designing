import type {Block} from './types.ts'

// Scale converts the serialized scalar into terminal display units.
// No guessed defaults are written for fields omitted by the game.
type Field={key:string,label:string,min?:number,max?:number,scale?:number,options?:Record<string,string>}
function num(key:string,label:string,min=0,max=3.40282346e38,scale=1):Field{return {key,label,min,max,scale}}
const flag=(key:string,label:string):Field=>({key,label,options:{true:'开启',false:'关闭'}})
const percent=(key:string,label:string,min=0)=>num(key,label+' (%)',min,100,100)
const inertia=flag('ShareInertiaTensor','共享惯性张量')
const parking=flag('IsParkingEnabled','用于驻车')
const motor=[num('Torque','扭矩 (N·m)',0,1e9),num('BrakingTorque','制动扭矩 (N·m)',0,1e9),percent('TargetVelocity','目标转速 / 上限',-100),inertia]
const piston=[num('Velocity','速度 (m/s)',-5,5),num('MaxImpulseAxis','轴向最大冲量 (N·s)'),num('MaxImpulseNonAxis','非轴向最大冲量 (N·s)'),inertia]
const light=[num('Intensity','亮度'),num('Falloff','衰减'),num('BlinkIntervalSeconds','闪烁周期 (s)'),num('BlinkLenght','亮起时长 (%)',0,100),num('BlinkOffset','闪烁偏移 (%)',0,100)]
const control=[flag('ControlGyros','控制陀螺仪'),flag('ControlThrusters','控制推进器'),flag('ControlWheels','控制车轮'),flag('IsTargetLockingEnabled','目标锁定')]
const radius=num('BroadcastRadius','广播半径 (m)')
const conveyor=flag('UseConveyorSystem','使用传送系统')
const turret=[num('Range','射程 (m)'),flag('EnableIdleRotation','空闲转动'),
  flag('TargetMeteors','陨石'),flag('TargetMissiles','导弹'),flag('TargetCharacters','角色'),
  flag('TargetSmallGrids','小网格'),flag('TargetLargeGrids','大网格'),flag('TargetStations','空间站'),
  flag('TargetNeutrals','中立目标')]
const hatch=[flag('Open','开启门')]
const tank=[flag('IsStockpiling','储存模式'),flag('AutoRefill','自动充装')]
export const fields:Record<string,Field[]>={
  LargeGatlingTurret:[...turret,conveyor],LargeMissileTurret:[...turret,conveyor],InteriorTurret:turret,
  AdvancedDoor:hatch,AirtightSlideDoor:hatch,AirtightHangarDoor:hatch,
  GasTank:tank,OxygenTank:tank,AirVent:[flag('IsDepressurizing','减压')],
  OxygenGenerator:[conveyor,flag('AutoRefill','自动充装')],
  Reactor:[conveyor],Refinery:[conveyor],Collector:[conveyor],ShipGrinder:[conveyor],ShipWelder:[conveyor],
  Drill:[conveyor,flag('TerrainClearingMode','清除地形模式')],
  SmallGatlingGun:[conveyor],ConveyorSorter:[flag('DrainAll','排出全部')],
  Assembler:[conveyor,flag('DisassembleEnabled','拆解模式'),flag('SlaveEnabled','协作模式'),
    flag('RepeatAssembleEnabled','重复组装'),flag('RepeatDisassembleEnabled','重复拆解')],
  OreDetector:[num('DetectionRadius','探测半径 (m)'),flag('BroadcastUsingAntennas','通过天线广播')],
  Parachute:[flag('AutoDeploy','自动开伞'),num('DeployHeight','开伞高度 (m)')],
  Projector:[flag('KeepProjection','保留投影'),flag('MarkUnfinishedBlocks','标记未完成方块'),flag('MarkMissingBlocks','标记缺失方块')],
  SoundBlock:[num('Range','范围 (m)'),percent('Volume','音量')],
  CameraBlock:[flag('EnablePanning','允许转动')],
  SensorBlock:[flag('PlaySound','播放声音'),flag('DetectPlayers','玩家'),flag('DetectFloatingObjects','漂浮物'),
    flag('DetectSmallShips','小网格'),flag('DetectLargeShips','大网格'),flag('DetectStations','空间站'),
    flag('DetectSubgrids','子网格'),flag('DetectAsteroids','小行星'),flag('DetectOwner','拥有者'),
    flag('DetectFriendly','友方'),flag('DetectNeutral','中立'),flag('DetectEnemy','敌方')],
  MotorStator:motor, MotorAdvancedStator:motor, PistonBase:piston, ExtendedPistonBase:piston,
  MotorSuspension:[
    flag('Steering','转向'),flag('InvertSteer','反向转向'),num('MaxSteerAngle','最大转向角 (°)',0,90,180/Math.PI),
    flag('Propulsion','驱动'),flag('InvertPropulsion','反向驱动'),percent('PowerNew','动力'),
    num('SpeedLimit','限速 (km/h)',0,360.001),percent('FrictionNew','摩擦力'),percent('StrengthNew','强度'),
    num('Height','悬架高度 (m)',-10,10),flag('AirShockEnabled','空气减震'),flag('BrakingEnabled','刹车'),parking,
    percent('SteeringOverride','转向覆盖',-100),percent('PropulsionOverride','驱动覆盖',-100),inertia
  ],
  BatteryBlock:[{key:'ChargeMode',label:'充放电模式',options:{0:'自动',1:'仅充电',2:'仅放电'}}],
  Thrust:[num('ThrustOverride','推力覆盖 (N)')],
  Gyro:[percent('GyroPower','功率'),flag('GyroOverride','陀螺仪覆盖'),...['x','y','z'].map(axis=>num('TargetAngularVelocity.'+axis,'局部 '+axis.toUpperCase()+' (rad/s)',-100,100))],
  InteriorLight:[num('Radius','半径 (m)'),...light],ReflectorLight:[num('ReflectorRadius','范围 (m)'),...light],
  Beacon:[radius], RadioAntenna:[radius,flag('EnableBroadcasting','广播'),flag('ShowShipName','显示舰名')],
  LandingGear:[flag('AutoLock','自动锁定'),parking],
  TimerBlock:[num('Delay','触发延时 (s)',1,3600,.001),flag('Silent','静音')],
  ShipConnector:[flag('ThrowOut','抛出'),flag('TradingEnabled','交易模式'),flag('CollectAll','收集全部'),parking],
  Cockpit:[...control,flag('IsMainCockpit','主驾驶舱'),flag('HorizonIndicatorEnabled','地平线指示器')],
  RemoteControl:[...control,num('AutopilotSpeedLimit','自动驾驶限速 (m/s)',0,100),flag('IsMainRemoteControl','主遥控器'),flag('DockingModeEnabled','对接模式'),flag('CollisionAvoidance','避障')],
  JumpDrive:[flag('Recharging','充能'),percent('JumpRatio','跳跃距离')],
}
export function acceptsSetting(type:string,key:string,v:string){
  const f=Object.hasOwn(fields,type)&&fields[type].find(field=>field.key===key)
  if(!f||typeof v!=='string')return false
  if(f.options)return Object.hasOwn(f.options,v)
  if(key==='Delay'&&!Number.isInteger(+v))return false
  const n=Number(v)*(f.scale??1)
  return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(v)&&Number.isFinite(n)&&n>=f.min!-1e-6&&n<=f.max!+1e-6
}
export function terminalFields(pane:HTMLElement,b:Block & {settings?:Record<string,string>},edit:(fn:()=>void)=>void,fixed=false,hasHeightSlider=false){
  const list=Object.hasOwn(fields,b.type)?fields[b.type]:[]
  if(!list.length)return
  const source=b.nativeXml?new DOMParser().parseFromString(b.nativeXml,'application/xml').documentElement:null
  const group=document.createElement('section')
  group.style.cssText='display:grid;gap:6px;margin:12px 0;font-size:12px'
  const heading=document.createElement('strong')
  heading.textContent='蓝图参数 · 留空沿用原值或游戏默认值'
  group.append(heading)
  for(const f of list){
    const {key,options,scale=1}=f
    if(hasHeightSlider && key==='Height')continue
    const [tag,axis]=key.split('.')
    const node=source&&Array.from(source.children).find(n=>n.localName===tag)
    const original=axis?node?.getAttribute(axis):node?.textContent?.trim()
    const row=document.createElement('div')
    row.style.cssText='display:grid;grid-template-columns:minmax(0,1fr) minmax(75px,37%) 38px;align-items:center;gap:5px'
    const label=document.createElement('label')
    label.textContent=f.label
    const control=document.createElement(options?'select':'input')
    control.style.cssText='min-width:0;width:100%;padding:5px;border:1px solid #4e666f;background:rgb(23 36 44 / var(--menu-alpha,.82));color:#e4f3f5;border-radius:3px'
    control.id='terminal-'+key
    label.htmlFor=control.id
    control.title=key
    const reset=document.createElement('button')
    reset.className='btn quiet'
    reset.style.padding='2px'
    reset.textContent='还原'
    reset.title='撤销本字段覆盖'
    const locked=fixed&&(key==='TargetVelocity'||key==='Velocity')
    if(control instanceof HTMLSelectElement){
      control.add(new Option('默认',''))
      for(const [v,text] of Object.entries(options!))control.add(new Option(text,v))
    }else{
      control.type='number';control.step=key==='Delay'?'0.001':'any';control.placeholder='默认'
      control.min=String(f.min);control.max=String(f.max)
    }
    function sync(){
      const raw=locked?'0':b.settings?.[key]??original??''
      const val=options&&key==='ChargeMode'?({Auto:'0',Recharge:'1',Discharge:'2'} as Record<string,string>)[raw]??raw:raw
      control.value=options?val:val&&Number.isFinite(+val)?String(Number((Number(val)*scale).toPrecision(8))):''
      control.disabled=locked
      reset.disabled=locked||b.settings?.[key]===undefined
      if(locked)control.title='固定关节目标速度为零'
    }
    function write(v:string){
      edit(()=>{
        if(v===''){
          if(b.settings)delete b.settings[key]
        }else (b.settings??={})[key]=v
      })
      sync()
    }
    control.onchange=()=>{
      if(locked)return
      if(!control.reportValidity()){sync();return}
      const v=control.value
      write(v&&!options?String(key==='Delay'?Math.round(+v/scale):+v/scale):v)
    }
    reset.onclick=()=>write('')
    sync()
    row.append(label,control,reset);group.append(row)
  }
  pane.append(group)
}
