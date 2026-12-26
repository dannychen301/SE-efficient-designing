SEDE 0.2 Stable   |   Windows x64 便携版

English quick start
Extract the entire ZIP into a writable folder. Run SEDE 0.2 Stable.exe.
Use Edge or Chrome with WebGL 2. Click English in the top bar.
Expand Local Content folder, enter your SpaceEngineers\Content path and
click Connect and rescan. Open examples\kestrel-k27\Kestrel-K27.sede.json.
Use Save for editable projects. Export .sbc for testing in the game.
Keep data private. It contains the local browser profile and game path.
Only enable MCP for trusted clients. The server listens on 127.0.0.1:5282
and exits shortly after you close the last window.

启动
完整解压到可写文件夹，双击 SEDE 0.2 Stable.exe。无需安装 Node.js、npm 或 Git。
窗口使用 Windows 上的 Microsoft Edge，也支持 Google Chrome。请使用支持 WebGL 2 的浏览器。
关闭最后一个窗口约 12 秒后，本地服务自动退出。移动文件夹前请保存工程并等待退出。
本地服务仅监听 127.0.0.1 的 5282 端口，可与 5187 开发版同时使用。
如启动出错，检查 data\startup-error.txt。两个便携副本不能同时占用该端口。

初次使用
没有游戏文件也可启动。要加载原版方块库、模型与贴图，展开左下角「本机 Content 目录」，
输入 SpaceEngineers\Content 的绝对路径，点击「连接并重新扫描」。
在「打开工程」中选择 examples\kestrel-k27\Kestrel-K27.sede.json 即可查看红隼。
同目录的 bp.sbc 供「导入蓝图」使用。游戏资源、个人项目与已有开发版设置均未打包。

保存和迁移
请用「保存工程」保存 .sede.json 文件，保存位置由浏览器的下载设置决定。
data 文件夹保存本机资源路径和独立浏览器资料。请勿将使用过的 data 文件夹分享给他人。
换电脑时建议用原始 ZIP 重新解压，带上已保存的工程文件，再连接新电脑的 Content。

可选 MCP
在编辑器底部点击 MCP 启用读写。客户端的 stdio 命令指向本目录下 runtime\node.exe，
参数为 runtime\mcp.mjs 的绝对路径。请使用两个文件的完整路径，不依赖工作目录。
此客户端仅连接便携版，导出写入本目录下 mcp-exports。仅向可信客户端开放。
