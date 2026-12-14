# 莉莉 · 柯基调酒师 Live2D 角色包（Lily, the corgi bartender）

莉莉（Lily）是 vivianhaydon 的原创角色：一位四十多岁的柯基兽人调酒师，热情开朗，是派对的灵魂人物。本角色包使用 Misakago 的 LangCore Live2D Studio 制作，可通过 `?pkg=` 协议直接载入 Studio。

Lily is an original character by vivianhaydon: a corgi bartender in her mid forties, warm, bubbly and the life of the party. This pack was made with Misakago's LangCore Live2D Studio and loads straight into the studio through the `?pkg=` protocol.

[![Online demo](https://img.shields.io/badge/Online_demo-在线演示-8E5BC8)](https://langcore-live2d-studio.togetherconsider.workers.dev/?pkg=vivianhaydon/lily-live2d)
![?pkg= protocol](https://img.shields.io/badge/%3Fpkg%3D-protocol-8E5BC8)
![38 layers](https://img.shields.io/badge/38_layers-38_层-8E5BC8)
![License](https://img.shields.io/badge/License-授权-8E5BC8)

## 使用方式 · How to load

**中文**

1. 在线打开：<https://langcore-live2d-studio.togetherconsider.workers.dev/?pkg=vivianhaydon/lily-live2d>
2. 或在任意 Studio 的扩展中心输入 `vivianhaydon/lily-live2d` 导入。

**English**

1. Open it online: <https://langcore-live2d-studio.togetherconsider.workers.dev/?pkg=vivianhaydon/lily-live2d>
2. Or, in any copy of the Studio, enter `vivianhaydon/lily-live2d` in the extension center.

## 预览 · Preview

| | |
|---|---|
| ![源图 · The source picture](docs/lily/source.jpg) | ![在 Studio 中 · In the Studio](docs/lily/studio-wink.jpg) |
| **源图：** 一张完整的全身立绘。<br>**The source picture:** one finished full-body image. | **在 Studio 中** 由摄像头面部捕捉驱动（单眼眨眼）。<br>**In the Studio,** driven by webcam face tracking (a wink). |

![全部 38 个图层 · All 38 layers](docs/lily/all-38-layers.png)

全部 38 个图层，按绘制顺序排列。耳朵下方较长的部分是补画的隐藏部分，静止时被头部遮住。
All 38 layers, in draw order. The long bases on the ears are hidden art that sits under the head at rest.

## 角色包亮点 · Highlights

**中文**

- 从一张图自动拆出 38 个图层，全程无需手动切图。
- 眼睛：每只 8 层（眼白、虹膜、高光、星星眼、上下睫毛、眼褶、闭眼）。
- 嘴巴：6 层（闭嘴、口腔、舌头、牙齿、张嘴唇线、嘟嘴），采用适合吻部的小嘴造型。
- 发圈单独成层并跟随头部，马尾从发圈处自然摆动。
- 尾巴完整绘制（包括被腿挡住的部分），以臀部为轴心摆动。
- 耳根下方补画了隐藏部分，大幅转头时耳朵也不会脱离。
- 手臂位于身体图层之后。

**English**

- 38 layers cut from one picture, with no hand cutting.
- Eyes: 8 layers each (white, iris, highlight, starry sparkle, upper and lower lashes, crease, closed).
- Mouth: 6 layers (closed, inside, tongue, teeth, open lips, pout), in a small shape that suits her muzzle.
- The hair tie is its own layer that follows the head, so the ponytail swings from it.
- The whole tail is painted, including the part hidden behind her legs, and it pivots at the hip.
- Hidden ear art below each ear's base, so the ears stay attached on big head turns.
- The arms sit behind the body.

## 制作过程 · How it was made

**中文**

1. 一张全身立绘，使用 MonaDev 的 [Prism v2](https://civitai.com/models/2998702?modelVersionId=3464694)（Krea 2 Turbo 微调模型）生成。
2. Misakago 的 Nano Banana 3 拆件脚本（`batch_split.py`）：调用 4 次，得到 22 张图层。
3. 本仓库的表情脚本：再调用 3 次，生成闭眼、嘴型组和完整尾巴。
4. 本仓库的角色包构建脚本把图层整理成完整的角色包：拆分手臂、耳朵、鼻子和嘴，自动计算所有轴心，并应用测试中发现的修正。
5. 用摄像头面部捕捉测试、修正并重新构建。

整个角色的 API 费用约 2 到 3 美元。表情脚本和角色包构建脚本位于 `tools/` 目录，与 Studio 一样采用 AGPL-3.0 协议，适用于任何用 Studio 拆件脚本拆分的角色。

**English**

1. One full-body picture, made with [Prism v2](https://civitai.com/models/2998702?modelVersionId=3464694) by MonaDev (a Krea 2 Turbo fine-tune).
2. Misakago's Nano Banana 3 splitter (`batch_split.py`): four calls, 22 layer sheets.
3. The expression script in this repo: three more calls, for closed eyes, the mouth set and the complete tail.
4. The pack builder in this repo turns the sheets into a finished pack: it separates the arms, ears, nose and mouth, works out every pivot, and applies the fixes found in testing.
5. Tested with webcam face tracking, fixed, and rebuilt.

The API calls for the whole character came to about US$2 to 3. The expression script and the pack builder are in `tools/` under AGPL-3.0, like the Studio, and work for any character split with the Studio's splitter.

## 仓库结构（官方 `?pkg=` 协议） · Repo layout (the official `?pkg=` protocol)

```
lily-live2d/
├── langcore.json
├── README.md
├── LICENSE
├── characters/
│   └── lily/
│       ├── pack.json
│       ├── rig.json
│       ├── avatar.png
│       └── parts/          (38 PNG layers)
├── docs/
│   └── lily/               (pictures)
└── tools/                  (expression script, pack builder; AGPL-3.0)
```

## 致谢与授权 · Credits and license

- **引擎与拆件工具 · Engine and splitter:** [Misakago/langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio)
- **立绘模型 · Picture model:** MonaDev 的 [Prism v2](https://civitai.com/models/2998702?modelVersionId=3464694)（Civitai）· Prism v2 by MonaDev
- **图层拆分 · Layer splitting:** Nano Banana 3（Google Gemini API）
- **`tools/` 中的工具 · Tools in `tools/`:** AGPL-3.0
- **角色美术 · Character art:** 莉莉（Lily）© vivianhaydon，采用 [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/) 授权（署名 · 非商业 · 禁止演绎），见 `LICENSE`。
  Lily © vivianhaydon, under [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/) (credit, non-commercial, no changed copies); see `LICENSE`.
