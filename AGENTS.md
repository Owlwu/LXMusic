# AI 代理指引

项目开发约定见 [代理开发手册](.ai/AGENT_GUIDE.md)。

## Git 提交署名

- AI 创建 Git 提交时，作者（Author）和提交者（Committer）都必须使用当前 AI 工具或代理的名称（例如 Codex、Claude Code），并使用对应的 AI 邮箱。没有专用邮箱时可使用 `codex@ai.invalid` 这类占位地址。禁止沿用用户的账号名或邮箱。
- 仅为当前提交命令设置 `GIT_AUTHOR_NAME`、`GIT_AUTHOR_EMAIL`、`GIT_COMMITTER_NAME`、`GIT_COMMITTER_EMAIL`，保留用户的 Git 配置。提交后用 `git log -1 --format=fuller` 核对署名。
