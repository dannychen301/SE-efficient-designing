$d='D:/SteamLibrary/steamapps/common/SpaceEngineers/Bin64'
$c=[reflection.assembly]::LoadFrom("$d/Sandbox.Game.dll").GetType("Sandbox.Definitions.MyCubeGridDefinitions")
$tab=$c.GetField("m_tileTable",56).GetValue($null)
$enum=$c.GetMethod("GetTopologyInfo").GetParameters()[0].ParameterType
$out=[ordered]@{}
foreach($v in [enum]::GetValues($enum)){
 $out[$v.ToString()]=@(foreach($tile in $tab[[int]$v].Tiles){
 $m=$tile.LocalMatrix
 $r=@($m.M11,$m.M12,$m.M13,$m.M21,$m.M22,$m.M23,$m.M31,$m.M32,$m.M33)
 if($m.M41 -or $m.M42 -or $m.M43){throw 'translation'}
 ($r -join ',')
 })
}
$out|ConvertTo-Json -Depth 5|Set-Content src/tiles.json -Encoding ascii
