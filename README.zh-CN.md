# SE Design Engine · 太空工程师离线设计工作台

[下载 Windows x64 便携版](https://github.com/dannychen301/SE-efficient-designing/releases/download/v0.2.0/SEDE-0.2-Stable-win-x64.zip) · [English](README.md) · [示例工程](examples/kestrel-k27/Kestrel-K27.sede.json)

SEDE 让你在游戏外搭建《太空工程师》一代的舰船和机械装置。可以把一组方块存成可复用的零件，拖动铰链检查舱门开合，再把选好的姿态导出为游戏蓝图。

## AI 照着 AI 生成的概念图，搭出了这架红隼

**红隼 K-27 的参考图由 AI 生成。AI 对照图中的俯视、侧视和后视角，自己选方块、定位置、调朝向和配色，再通过 SEDE 的 MCP 接口搭出整架飞机，共 713 个方块。**

| AI 生成的多视角概念图 | AI 通过 MCP 搭建的模型 · SEDE 视窗截图 |
| --- | --- |
| ![AI 生成的多视角概念图](docs/media/concept.png) | ![AI 通过 MCP 搭建的模型 · SEDE 视窗截图](examples/kestrel-k27/rearIso.jpg) |

看机翼上的橙色箭纹。为了适应半米一格的小网格，AI 用阶梯状色块拼出斜线，还把翼根略向后收，给反推喷口留出空间。整机通过放置预检后，AI 一次性写入全部方块，检查连接、推力和碰撞，再导出可编辑的 SEDE 工程与游戏蓝图。

[查看 MCP 构建脚本](scripts/test-kestrel.mjs) · [Kestrel-K27.sede.json](examples/kestrel-k27/Kestrel-K27.sede.json) · [bp.sbc](examples/kestrel-k27/bp.sbc)

![红隼 K-27 的中文工作区](docs/media/workspace-zh.png)

## 从红隼开始

1. 将 ZIP 完整解压到可写目录，双击 **SEDE 0.2 Stable.exe**。需要支持 WebGL 2 的 Edge 或 Chrome。便携版已内置 Node.js，仅监听本机 5282 端口。顶栏可切换中英文。
2. 展开左下角的**本机 Content 目录**，填写自己安装的 `SpaceEngineers\Content` 绝对路径，点击**连接并重新扫描**。不连接也可启动，完整方块库、模型和贴图需要本机游戏文件。
3. 用**打开工程**载入 `examples/kestrel-k27/Kestrel-K27.sede.json`。中键拖动旋转视角，Shift 加中键平移，双击中键适配全机。按 F1 搜索操作说明。
4. 用**保存工程**下载可继续编辑的 `.sede.json`，保留组件、姿态和关键帧。已有 `.sbc` 用**导入蓝图**打开。要进游戏测试时，另行导出 `.sbc`。

## 搭建和复用

![按 G 浏览方块、分类与变体](docs/media/library.png)

按 G 搜索方块，双击进入建造，对准高亮安装面放置。R 旋转，Shift 加 R 更换接触面，M 设置对称面，N 开关对称建造。用剖视打开船壳内部，隐藏的一侧仍然占格。

设计组件与物理网格分开管理。你可以把一侧机翼存入零件库，或把一排相同模块做成阵列。关联副本可以同步涂装和终端参数。

## 预览关节运动

![用 K 查找功能方块并编辑参数](docs/media/terminal.png)

下载源码中的[四方块转子示例](fixtures/rotor-pair-4block/rotor-pair-4block.sede.json)。按 K 选中机械基座，启用运动关节，调整角度或行程。在不同时间保存两个关键帧后点击预览。闭环驱动冲突时，相关网格回到参考姿态，软件会阻止导出冲突姿态。

## 怎样看待检查结果

![红隼的真空离子推进分析](docs/media/flight.png)

红隼由 713 个方块构成，装有 30 台离子推进器。安装检查会报告 50 对相邻面不兼容，但这些方块还有其他连接路径。[示例说明](examples/kestrel-k27/README.md)列出了具体位置和计算条件。

太空分析只统计基准网格的六向离子推力，按真空和供电充足估算。改动后需要重算。部分碰撞外形使用估算值，机械运动只做运动学预览。请在游戏创造模式复核连接、供电、物流和飞行表现。

## 源码与本机服务

使用 Node.js 24，在仓库目录运行 `npm ci` 和 `npm run dev`，打开终端显示的本机地址。构建与测试命令见[英文说明](README.md#run-from-source)。

底栏 MCP 开关允许本机客户端读写当前设计，只对可信客户端开启。便携版的 `data` 文件夹含浏览器资料与本机路径，分享软件时请使用原始压缩包。

项目代码采用 [MIT 许可证](LICENSE)。游戏资源由用户本机读取，权利归原权利人所有。SEDE 是独立项目，与 Keen Software House 无隶属关系。
