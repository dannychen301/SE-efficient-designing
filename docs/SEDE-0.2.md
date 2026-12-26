# SEDE 0.2.0 · 统一姿态内核
沿用工程格式 v1。src/core/document.ts 负责工程读取校验，src/kinematics/pose.ts 用 Three 的数学类型进行无界面求解，不需要 WebGL。视窗和 SBC 导出对同一输入运行同一函数，工作坐标仅用于显示。动画仍沿用原有通道。所有网格为独立场景节点，碰撞与拾取读取求解后的节点变换。
并联和闭环按给定驱动检查刚体矩阵一致性。冲突时受影响连通分量退回参考姿态，状态栏显示提示，阻止导出冲突姿态。不会反解被动关节。可保存工程以继续调整。
执行 npm run test:pose、test:placement、test:collision、test:native-assets 和 build。启动沿用 launcher/Start-SEDE.ps1。设计路线见 architecture-2026-12-16.md。事务、全量编辑增量化、定义实例库尚未迁移。
