# 贡献指南

## 提交规范

本仓库所有提交信息**一律使用中文**，并遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/) 格式：

```
<type>(<scope>): <中文描述>

[可选正文：说明动机、影响与取舍]

[可选脚注：BREAKING CHANGE / 关联 issue]
```

### type

| type | 用途 |
| --- | --- |
| `feat` | 新增功能 |
| `fix` | 修复缺陷 |
| `refactor` | 重构，不改变外部行为 |
| `perf` | 性能优化 |
| `style` | 样式 / 格式调整，不影响逻辑 |
| `docs` | 文档变更 |
| `chore` | 杂项：依赖、构建、脚本、清理 |
| `test` | 测试相关 |
| `build` | 构建系统或依赖变更 |
| `ci` | CI / 部署配置 |

### scope（可选）

取改动所在的模块或主题，小写英文：`gesture`、`scene`、`gallery`、`brand`、`photo`、`assets`、`perf`、`deps`、`docs`。

### 书写要求

- 描述用中文，动词开头，简短具体，不加句号，建议 30 字以内。
- 一个提交只做一件事；格式化、重命名、功能改动不要混在同一个提交。
- 正文说明「为什么」而不是复述 diff；影响验收的行为请写清楚。
- 破坏性变更：type 后加 `!`（如 `feat(gesture)!:`），并在脚注写 `BREAKING CHANGE: 具体影响`。

### 示例

```
feat(gesture): 捏合判定替换为五指姿态
fix(gesture): 瞄准 NDC 按前置摄像头水平镜像，修正指右打左
perf(scene): 粒子聚散改到顶点着色器，每帧只更新三个 uniform
docs: 重写 README 并补充提交规范
chore(assets): 手势资源改同源自托管，去掉境外 CDN 兜底为主路径
```

不推荐：

```
update code                # 缺少 type，信息量为零
fix bug                    # 没说明修了什么
feat: 修改了一些东西，优化体验  # 过于空泛，无法从标题判断改动范围
```

## 分支与合并

- 分支名：`feat/<主题>`、`fix/<主题>`、`docs/<主题>`，如 `feat/aim-frontmost-pick`。
- 合并前确保 `npm run typecheck` 与 `npm run build` 通过。
- 改动功能代码时同步更新 [docs/TECHNICAL.md](docs/TECHNICAL.md) 中受影响的说明。
