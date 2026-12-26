# UI 背景素材

2026-10-09，使用内置 Image Gen 生成，WebP 编码质量 86。游戏标题、按钮、卡牌状态、规则和图标均由代码渲染，背景图不含 UI 文字。

- `assets/ui/menu-altar-v1.webp`：172,836 字节，主菜单卡牌祭坛背景。
- `assets/ui/arena-stone-v1.webp`：221,040 字节，低对比度石质符文战场。

原始 PNG 与概念图保留在本次会话的 `.codex/generated_images/01a1205e-bc00-79a2-8ed8-f733bdedbb72` 目录，运行时只引用项目内 WebP。现有六类卡牌图集继续复用，未用概念图中的示例规则替换实际规则。

## 最终素材提示词（原文）

### 主菜单背景

Extract the production background art from this approved menu concept. Remove ALL typography, game title, ALL buttons, icons and interface lines from the left and bottom. Keep the right-side three floating illustrated cards, rune stone altar, stone architecture, warm lights and smoke exactly matching. Fill left 45% with original quiet near-black navy background seamless with right, no typography or UI whatsoever. Full landscape image same aspect ratio. Must be pure game background art asset with no labels, no words, no symbols resembling text, no watermarks. Preserve composition right and dark left safe area.

### 战场背景

Extract ONLY production battlefield background texture from this approved game UI concept. Remove ALL UI, text, cards, avatars, icons, borders, panels, hand and buttons. Extend the navy-black rough stone battlefield to fill entire image. One large faint antique gold circular rune etched into slate centered at x=50%, y=50%, occupying 65% height, thin weathered lines, low contrast so foreground cards stay legible. Subdued cinematic overhead illumination, edges dark. Wide landscape. No text, lettering, words, card silhouettes, people, furniture, interface. Pure game background asset, same stone material and palette as reference.

## 1.5.0 交锋材质图集

2026-10-10，使用内置 Image Gen 生成真实材质透明图集；运行资产 `assets/ui/combat-materials-v1.webp`，1774×887，RGBA，633,114 字节。转换为质量 88、Alpha 质量 100 的 WebP，保留透明通道。原始 PNG 留在 `.codex/generated_images/01a1205e-bc00-79a2-8ed8-f733bdedbb72/exec-920d3ca3-9a0a-4e31-8a48-556a96e24cb3.png`。

4×2 等分图集，从左到右、从上到下为钢剑、碰撞火花、金属盾、镜面、能量火焰、烟尘、材质碎片、弧形刀光。`arena.css` 按图集坐标取样，页面预加载同一 WebP；代码负责运动、碰撞停顿、反射方向、分裂与碎片下落，不将文字或规则烘焙进素材。未增加图片处理运行时依赖。

### 图集最终提示词（原文）

Use case: stylized-concept. Asset type: production VFX sprite atlas for a dark cinematic fantasy card battle game. Create ONE landscape 2048x1024 RGBA image, a perfectly regular grid of 4 columns by 2 rows, eight equal 512x512 cells. Background genuinely transparent throughout, no checkerboard, no black rectangles, no grid lines. Every cell contains ONE isolated richly textured photorealistic game VFX object with at least 40px transparent padding inside the cell. All assets centered exactly in their own cell, no overlap between cells. Top row left to right: (1) a battle-worn realistic steel longsword, horizontal, leather wrapped hilt at LEFT, silver blade and sharp tip pointing RIGHT, edge light, clearly recognizable metal weapon rather than symbol; (2) explosive hot collision flash with realistic orange sparks, white molten center and tiny dark metallic debris, irregular tendrils, NOT circular; (3) a large realistic medieval convex heater shield viewed front-on with scuffed dark steel, rivets, worn brass edging and subtle blue reflections, no emblem, no typography; (4) a real antique oval silver hand mirror without a handle, polished reflective glass surface with wispy cyan energy, tarnished metal frame, painterly realistic reflections, NOT outlined icon. Bottom row left to right: (5) an irregular turbulent golden plasma flame, intricate wisps and dense glowing core, NOT a ring or geometric shape; (6) soft organic grey-brown smoke and stone dust plume, realistic translucent volumetric detail and feathered alpha edges, no rectangle; (7) a spray of sharp splintered steel and glass shards, individual irregular material fragments reflecting blue and gold light with varied sizes, not triangles or simple polygons; (8) a dynamic curved diagonal sword slash trail, luminous ivory edge and orange ember wisps, textured tapering streak fading into transparency, NOT simple straight line. Style: high fidelity physically shaded dark fantasy game art, tactile worn metal, complex natural shapes, organic light scattering. Do not include text, numbers, labels, UI, borders, icons, rune circles, flat vector art, actors or environment. Strict equal 4x2 cell layout for CSS atlas usage. Keep each asset large, centered, separated, and contained.

生成结果为 1774×887，仍保持严格 2:1 比例，运行时按百分比等分。个别火花与刀光接近格边，已在实际缩放、旋转与窄屏渲染中检查，无相邻素材混入；不将提示词中的期望尺寸误写成实际输出尺寸。
