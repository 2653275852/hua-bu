# 本地字幕服务（Windows x64）

迁移时复制整个 `qingyang项目` 目录，双击根目录的 `启动无限画布.cmd`。不要只复制本目录的 Python 脚本。

本目录自带 Python 3.11、CPU 版 PyTorch、WhisperX、faster-whisper、离线中文模型及 Windows 运行库，不需要另外安装 Python 或 CUDA。首次处理音频需要将模型加载到内存；CPU 运行速度取决于电脑性能。

## 运行

单独启动时双击 `start-whisperx.cmd`。脚本通过自身目录定位运行环境和模型，通过相邻 API 目录定位 FFmpeg。服务监听 `127.0.0.1:7064`。

- `GET /health`、`GET /healthz`：进程健康状态。
- `POST /v1/align`：上传 `audio`、`text` 和可选 `language=zh`，按给定中文对白对齐时间。
- `POST /v1/transcribe`：上传 `audio` 和可选 `language=zh`，识别对白并返回字幕时间。

健康接口仅表示服务已启动；实际模型加载和推理另有音频验收记录。

## 目录

- `runtime/python/`：便携运行环境及依赖，必须整体保留。
- `models/faster-whisper-small/`：Systran/faster-whisper-small 转写模型。
- `models/wav2vec2-chinese/`：jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn 中文对齐模型。
- `models/nltk_data/`：离线分句资源。
- `requirements-portable.txt`：服务直接依赖版本。
- `requirements-portable.lock.txt`：已验证环境的完整包版本清单。

此部署只使用 WhisperX 的中文对齐功能和 faster-whisper 的转写功能，不包含说话人分离相关的可选依赖。模型路径默认指向本地，启动时启用离线模式。

前端、API、Agent、ComfyUI Bridge 同样在迁移目录中运行；远程 ComfyUI、IndexTTS2、模型 API 及对象存储仍使用原配置，需要目标电脑可访问这些服务。
