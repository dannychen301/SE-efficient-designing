param([Parameter(Mandatory)][string]$Content,[string]$Batch)
$Content=(Resolve-Path $Content).Path
$d=Join-Path (Split-Path $Content) Bin64
$output=Join-Path $PSScriptRoot '../.sede-collision.json'
$rows=@{}
if(!$Batch){
$paths=@{}
foreach($def in Get-ChildItem "$Content/Data/CubeBlocks" -Filter '*.sbc' -Recurse){
 foreach($m in [regex]::Matches([IO.File]::ReadAllText($def.FullName),'(?i)<Model>\s*(Models[\\/][^<>]+?\.mwm)\s*</Model>')){
  $relative=$m.Groups[1].Value.Replace('/','\')
  if(!$relative.Contains('..') -and $relative -like 'Models\Cubes\*' -and $relative -notmatch 'Debug'){$paths[$relative]=$true}
 }
}
$files=foreach($relative in $paths.Keys){Get-Item -LiteralPath (Join-Path $Content $relative) -ErrorAction SilentlyContinue}

 $dir=New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot ('../.bench/hk-'+[guid]::NewGuid()))
 $jobs=for($i=0;$i -lt $files.Count;$i+=16){
   $list=Join-Path $dir "$i.list"
   $files[$i..([Math]::Min($files.Count-1,$i+15))].FullName|Set-Content $list
   $list
 }
 $script=$PSCommandPath
 $jobs|ForEach-Object -Parallel {
   & pwsh -NoProfile -File $using:script -Content $using:Content -Batch $_ *> "$_.log"
 } -ThrottleLimit 4
 foreach($list in $jobs){
  $data=Get-Content "$list.json" -Raw -ErrorAction Stop|ConvertFrom-Json -AsHashtable
  foreach($key in $data.Keys){$rows[$key]=$data[$key]}
 }
 if(!$rows.Count){throw 'No shapes extracted'}
 $rows|ConvertTo-Json -Depth 10 -Compress|Set-Content "$output.tmp" -Encoding utf8NoBOM
 [IO.File]::Move("$output.tmp",$output,$true)
 "Extracted $($rows.Count) / $($files.Count)"
 return
}
$output="$Batch.json"

function xyz($v){@($v.X,$v.Y,$v.Z)}
function Read-ShapePart($shape) {
 $kind=$shape.get_ShapeType().ToString()
 $part=@{kind=$kind;radius=$shape.get_ConvexRadius()}
 switch($kind){
  ConvexTransform {
   $t=[Havok.HkConvexTransformShape]$shape
   $part=Read-ShapePart ([Havok.HkShape]$t.get_ChildShape())
   $m=$t.get_Transform()
   $part.matrix=@($m.M11,$m.M12,$m.M13,0,$m.M21,$m.M22,$m.M23,0,$m.M31,$m.M32,$m.M33,0,$m.M41,$m.M42,$m.M43,1)
  }
  ConvexTranslate {
   $t=[Havok.HkConvexTranslateShape]$shape
   $part=Read-ShapePart ([Havok.HkShape]$t.get_ChildShape())
   $part.offset=xyz $t.get_Translation()
  }
  Sphere {$part.r=$part.radius;$part.radius=0}
  Box {$part.half=xyz ([Havok.HkBoxShape]$shape).get_HalfExtents()}
  Capsule {
   $c=[Havok.HkCapsuleShape]$shape
   $part.a=xyz $c.get_VertexA()
   $part.b=xyz $c.get_VertexB()
   $part.r=$c.get_Radius()
   $part.radius=0
  }
  Cylinder {
   $c=[Havok.HkCylinderShape]$shape
   $part.a=xyz $c.get_VertexA()
   $part.b=xyz $c.get_VertexB()
   $part.r=$c.get_Radius()
  }
  ConvexVertices {
   $v=$null
   ([Havok.HkConvexVerticesShape]$shape).GetVertices([ref]$v)
   $part.points=@(foreach($point in $v){xyz $point})
  }
  default {throw "Unsupported $kind"}
 }
 return $part
}
$ErrorActionPreference='Stop'
Set-Location $d
[Environment]::CurrentDirectory=$d
$a=[Reflection.Assembly]::LoadFrom("$d/HavokWrapper.dll")
$null=[Reflection.Assembly]::LoadFrom("$d/System.Memory.dll");$null=[Reflection.Assembly]::LoadFrom("$d/VRage.Library.dll")
Add-Type -ReferencedAssemblies "$d/VRage.Library.dll","System.Threading","netstandard" -TypeDefinition "
using VRage.Library.Threading;
using System.Threading;
public class LocalLock:ISharedCriticalSection{public void Dispose(){}
 public SharedCriticalSection_UniqueLock EnterUnique(){Monitor.Enter(this);return new SharedCriticalSection_UniqueLock(this);}
 public SharedCriticalSection_SharedLock EnterShared(){Monitor.Enter(this);return new SharedCriticalSection_SharedLock(this);}
 public void LeaveUnique_Internal(){Monitor.Exit(this);}
 public void LeaveShared_Internal(){Monitor.Exit(this);}
}"
[Havok.HkBaseSystem]::Init($null,$false,[LocalLock]::new())
try{
$files=Get-Content -LiteralPath $Batch | ForEach-Object {Get-Item -LiteralPath $_}
foreach($file in ($files|Sort-Object FullName)){Write-Output $file.Name
$b=[IO.File]::ReadAllBytes($file.FullName)
$i=[Text.Encoding]::ASCII.GetString($b).LastIndexOf('HavokCollisionGeometry',[StringComparison]::Ordinal)+22
if($i -lt 22 -or $i+4 -gt $b.Length){continue}
$n=[BitConverter]::ToInt32($b,$i)
if($n -lt 32 -or $n -gt $b.Length-$i-4 -or $b[$i+4] -ne 30){continue}
$buf=New-Object byte[] $n
[Array]::Copy($b,$i+4,$buf,0,$n)
$l=New-Object 'System.Collections.Generic.List[Havok.HkShape]'
$x=$false;$y=$false
try{
 if([Havok.HkShapeLoader]::LoadShapesListFromBuffer($buf,$l,[ref]$x,[ref]$y) -and $l.Count){
  $parts=@(foreach($shape in $l){Read-ShapePart $shape})
  $key=$file.FullName.Substring($Content.Length+1).Replace('\','/').ToLowerInvariant()
  $rows[$key]=@{hash=(Get-FileHash $file.FullName).Hash;parts=$parts}
 }
}catch{Write-Warning "$file $_"}
}
$rows|ConvertTo-Json -Depth 10 -Compress|Set-Content "$output.tmp" -Encoding utf8NoBOM
[IO.File]::Move("$output.tmp",$output,$true)
"Extracted $($rows.Count)"
}finally{try{[Havok.HkBaseSystem]::Quit()}catch{}}
