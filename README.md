# LogCat

跨平台桌面日志查看器，支持 SSH 远程服务器日志和 Kubernetes Pod 日志的实时查看、搜索与导出。

## 功能

- **SSH 模式** — 连接远程服务器，通过 `tail -n` / `tail -f` 拉取和实时追踪日志文件
- **Kubernetes 模式** — 调用 `kubectl` 列出命名空间和 Pod，获取和实时流式查看容器日志
- **搜索** — 关键字搜索，支持大小写敏感、上下文行展示
- **过滤** — 按日志级别（ERROR / WARN / INFO）过滤
- **导出** — 将当前日志缓冲区导出为本地文件
- **多服务器管理** — 服务器连接配置加密持久化存储，支持 Pageant / OpenSSH Agent

## 技术栈

| 层 | 技术 |
|---|---|
| 框架 | [Wails v2](https://wails.io/) (Go 1.23) |
| 前端 | Vanilla JS + Vite |
| SSH | `golang.org/x/crypto/ssh` |
| K8s | `kubectl` CLI |

## 开发

```bash
# 安装 Wails CLI
go install github.com/wailsapp/wails/v2/cmd/wails@latest

# 实时开发模式
wails dev

# 构建
wails build
```

## 项目结构

```
├── main.go              # Wails 入口，窗口配置
├── app.go               # 核心逻辑：连接管理、日志缓冲、搜索/过滤/导出
├── ssh/                 # SSH 客户端、配置加密存储、tail 操作
│   ├── client.go        # ClientManager 连接池，认证链
│   ├── config.go        # AES-GCM 加密的服务器配置持久化
│   ├── tail.go          # tail -n / tail -f 远程执行
│   └── agent_windows.go # Windows Pageant Agent 支持
├── k8s/
│   └── client.go        # kubectl 封装：命名空间/Pod 列表、日志获取与流式追踪
└── frontend/
    ├── index.html        # 单页 UI（SSH / K8s 模式切换）
    ├── src/main.js       # 前端逻辑
    └── src/style.css     # 深色主题样式
```
