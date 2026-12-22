# 环县羊羔肉 · 创作助手

双击 start-agent.cmd 启动。窗口标题为“环县羊羔肉 · 创作助手 3.0”。

## 日常使用

1. 进入“服务商”，点击“添加服务商”。
2. 填写 API URL、API Key 和协议，点击“拉取模型”后选择模型。
3. 保存配置，在服务商卡片点击“启用”或“应用并重启”。
4. “画布连接”页填写 https://yyys365.top/huabu/，本地端口默认 3210。
5. 点击“复制 Token”，在网页 Agent 面板使用 http://127.0.0.1:3210 和该 Token 连接。
6. 关闭窗口会收至托盘。完全退出请右键托盘，选择“退出并停止 Agent”。

AutoDL 示例填写 https://www.autodl.art/api/v1，协议选 OpenAI Chat Completions，使用自己的 Key。
模型目录接口不支持时可手动输入模型 ID。具体模型的对话和工具调用需要服务商支持。

## 文件说明

- start-agent.cmd：推荐启动入口。
- CanvasAgent-Manager.exe：主程序。
- CanvasAgent.exe：兼容旧快捷方式的同版本入口。
- runtime、node_modules、src、skills、index.mjs、package.json：运行依赖，复制时一并保留。
- .env：当前启用配置与连接 Token。
- provider-profiles.dat：服务商配置，使用当前 Windows 用户加密。
- provider-draft3.dat：编辑草稿，使用当前 Windows 用户加密。
- data：本地会话数据；logs：运行日志。

## 迁移

当前目录包含这台电脑的配置、Key 和本地会话。更换 Windows 用户时，加密配置需要重新填写。
源码位于上一级 source/agent，日常开发源码位于 D:/项目/tigerowo-canvas-agent。

## 当前验证

通过 16 项新版流程检查，包括模型列表、保存、重命名、草稿恢复、启用、停止和错误恢复。
已检查 125% 屏幕缩放下的 DPI 感知。AutoDL 真实账号对话和工具调用尚未完成端到端验证。
