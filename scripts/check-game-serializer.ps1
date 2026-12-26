param([Parameter(Mandatory)][string]$bin)
$ErrorActionPreference='Stop'
$types=foreach($n in 'VRage.Game','SpaceEngineers.ObjectBuilders','Sandbox.Game'){[reflection.assembly]::LoadFrom("$bin/$n.XmlSerializers.dll").GetTypes()}
function Read-SedeNative($name,$fields){
$t=$types|Where-Object Name -eq "MyObjectBuilder_${name}Serializer"|Select-Object -First 1
$reader=[Activator]::CreateInstance($t)
$reader.Deserialize([IO.StringReader]::new("<MyObjectBuilder_$name>$fields</MyObjectBuilder_$name>"))
}
$o=Read-SedeNative CubeGrid ''
foreach($n in 'VRage.Game','Sandbox.Common','SpaceEngineers.ObjectBuilders'){
 [reflection.assembly]::LoadFrom("$bin/$n.dll").GetTypes()|Where-Object {$_.Name -like 'MyObjectBuilder_*' -and !$_.IsAbstract -and !$_.ContainsGenericParameters}|ForEach-Object {try{[VRage.MyXmlSerializerManager]::RegisterSerializer($_)}catch{}}
}

[xml]$xml=Get-Content -LiteralPath '.bench/serializer-check.sbc' -Raw -Encoding UTF8
$r=Read-SedeNative ShipBlueprintDefinition $xml.Definitions.ShipBlueprints.ShipBlueprint.InnerXml
$g=$r.CubeGrids[0]
if($r.CubeGrids.Count -ne 2 -or $g.CubeBlocks.Count -ne 7 -or !$g.IsStatic -or $g.DisplayName -ne 'Static Grid' -or !$g.XMirroxOdd -or [VRage.SerializableVector3I].GetField('X').GetValue($g.XMirroxPlane) -ne -1 -or [VRage.SerializableVector3I].GetField('Z').GetValue($g.ZMirroxPlane) -ne 2){throw 'Grid fields'}
if($g.BlockGroups[0].Name -ne 'Shoulders' -or $g.BlockGroups[0].Blocks.Count -ne 1){throw 'Group'}
$motor=$g.CubeBlocks|Where-Object {$_.GetType().Name -eq 'MyObjectBuilder_MotorStator'}
if($motor.CustomName -ne 'Shoulder 42' -or $motor.TargetVelocity -ne .25 -or $motor.Torque -ne 1500 -or !$motor.ShowOnHUD){throw 'Motor'}
if($g.CubeBlocks[2].ChargeMode -ne 1){throw 'Battery'}
if([Math]::Abs($g.CubeBlocks[3].StrengthNew-.7) -gt .0001 -or $g.CubeBlocks[3].Steering -or $g.CubeBlocks[3].SpeedLimit -ne 125){throw 'Suspension'}
$vector=$g.CubeBlocks[5].TargetAngularVelocity
if([Math]::Abs([VRage.SerializableVector3].GetField('X').GetValue($vector)-.3) -gt .00001 -or [VRage.SerializableVector3].GetField('Z').GetValue($vector) -ne -.25){throw 'Gyro vector'}
$fields=Get-Content '.bench/terminal-schema.json' -Raw | ConvertFrom-Json
$count=0
foreach($entry in $fields.psobject.Properties){
  $obj=Read-SedeNative $entry.Name ''
  foreach($key in $entry.Value){
    if($obj.psobject.Properties.Name -cnotcontains $key){throw "Missing $($entry.Name) $key"}else{$count++}
  }
}
Write-Output "$count matching controls, $(($fields.psobject.Properties.Name).Count) block types"
if($g.CubeBlocks[4].ThrustOverride -ne 500 -or [Math]::Abs($g.CubeBlocks[5].GyroPower-.4) -gt .0001 -or $g.CubeBlocks[6].Delay -ne 5000){throw 'Other fields'}
if($env:SEDE_TEST_SB){
  [xml]$tank=Get-Content '.bench/edited-ship.sbc' -Raw -Encoding UTF8
  $ship=Read-SedeNative ShipBlueprintDefinition $tank.Definitions.ShipBlueprints.ShipBlueprint.InnerXml
  $wheel=$ship.CubeGrids.CubeBlocks|Where-Object CustomName -eq 'SEDE Wheel Test'|Select-Object -First 1
  if(!$wheel -or $wheel.SpeedLimit -ne 88 -or $ship.CubeGrids[0].DisplayName -ne 'SEDE Grid Test'){throw 'Edited real blueprint'}
  Write-Output "Edited real ship: $($ship.CubeGrids.Count) grids, $(($ship.CubeGrids.CubeBlocks|Measure-Object).Count) blocks, wheel speed limit $($wheel.SpeedLimit)"
}
'PASS game ShipBlueprintDefinition serializer: grids, symmetry, terminal names, rotor, battery, suspension, thrust, gyro, timer'

