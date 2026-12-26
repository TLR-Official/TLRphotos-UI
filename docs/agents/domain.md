# 领域文档

本仓库的域文档布局：**multi-context**（多上下文）。

工程技能在探查代码库时应当如何使用这个仓库的领域文档。

## 布局（初始化时已与用户确认）

- 本仓库采用 **multi-context** 布局：每个子项目（上下文）各自维护一份 `GLOSSARY.md`（可选的 `docs/adr/` 也放在各上下文内），仓库根目录放一份 `GLOSSARY-MAP.md` 指向它们。
- 本次初始化**不创建** `GLOSSARY-MAP.md` 与各子项目的 `GLOSSARY.md`：留到第一次真正写下词条时再建；届时由仓库根目录的 `GLOSSARY-MAP.md` 指向各子项目的 `GLOSSARY.md`。

## 探查之前，先读这些

- 仓库根目录的 **`GLOSSARY-MAP.md`**（如果存在）：它指向每个上下文各一份 `GLOSSARY.md`。把与当前主题相关的每一份都读一遍。
- **`docs/adr/`**：读与你要动的那块区域相关的 ADR。在多上下文仓库里，还要检查各上下文自己的 `docs/adr/`（例如 `src/<context>/docs/adr/`），那里放的是只在本上下文范围内生效的决定。

如果这些文件里有缺失的，就**直接继续，不必声张**。不要指出它们缺失，也不要建议预先创建。`/domain-modeling` 技能（经由 `/grill-with-docs` 和 `/improve-codebase-architecture` 到达）会在术语或决定真正确定下来时按需创建它们。

## 文件结构

多上下文仓库（本仓库采用的布局，根目录存在 `GLOSSARY-MAP.md`）：

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← 系统层面的决定
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← 本上下文内的决定
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 使用词汇表里的词

当你的产出需要命名一个领域概念时（在议题标题、重构提案、假设、测试名称里），使用 `GLOSSARY.md` 里定义的那个词。不要改用词汇表明确回避的同义词。

如果你需要的概念还不在词汇表里，那是一个信号：要么你在造一套这个项目不用的说法（重新考虑），要么这里确实有空白（记下来，交给 `/domain-modeling`）。

## 标出与 ADR 的冲突

如果你的产出与已有的 ADR 矛盾，明确说出来，而不是悄悄覆盖：

> _与 ADR-0007（事件溯源的订单）矛盾，但值得重新讨论，因为……_
