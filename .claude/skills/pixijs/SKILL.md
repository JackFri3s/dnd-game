---
name: pixijs
description: "PixiJS v8 reference for the map drawing in client/src/board/ (engine, overlay, tiles). Use before writing or changing PixiJS code there: sprites, textures, text, Graphics, meshes, layers, masks, blend modes, filters, particles, animation, render loop, graphics memory and drawing speed."
license: MIT
---
# PixiJS for the map

Trimmed copy of the official PixiJS skill (github.com/pixijs/pixijs-skills, commit 85b33ab, MIT, see LICENSE).
Left out: 3D, asset loading, pointer events, porting from v7, project setup. The map is 2D: don't suggest 3D.

## How this project uses PixiJS (this wins over the pages below)
- `engine.ts` draws only when something changed: `request()`, never a ticker callback. `app.ticker` is not started and
  `Ticker.system` is stopped, so anything that relies on them (`AnimatedSprite`, `ticker.add`) does not run by itself.
  The loop calls `Ticker.system.update()` every few seconds, which is what lets PixiJS clear unused graphics memory: keep it.
- Taps and drags are the map's own (`MapBoard.tsx`), not PixiJS events: `eventMode` stays `'none'`.
- Pictures are loaded by our own code, not `Assets`; make textures with `new Texture({ source: new ImageSource(...) })` and destroy the ones you make.
- WebGL only, `antialias: false`.
- After any change here, measure taps with `scripts/tap-speed.mjs` (see CLAUDE.md).

Read the pages below that match what you are changing, before writing the code.

## Pitfalls that fail silently

Each line is the fix; its link owns the rule and the code. These run without errors and draw the wrong thing; `npm run typecheck` catches wrong option names.

**App setup and the frame loop**
- `const app = new Application(); await app.init({ ... })`. Constructor options are ignored; until `init` resolves `app.renderer` is `undefined` and `app.canvas`/`app.screen` throw. [application](references/application.md#lifecycle-construct-init-render-destroy)
- With `resizeTo`, lay out in `app.renderer.on('resize', (w, h) => ...)`; your own `window` resize listener reads the old `app.screen`. An element target also needs `new ResizeObserver(() => app.queueResize())`. [application](references/application.md#resizeplugin)
- Ticker callbacks receive the `Ticker`: `app.ticker.add((t) => (s.x += 2 * t.deltaTime))`. `deltaTime` is ~1 per 60 fps frame, `deltaMS` is milliseconds. [ticker](references/ticker.md#time-units)
- `app.ticker.update()` already renders, even with `autoStart: false`; skip the extra `app.render()`. [ticker](references/ticker.md#app-lifecycle-and-manual-rendering)
- Per-object frame logic: `obj.onRender = () => { ... }` (replaces v7 `updateTransform` overrides); it also runs while the object is invisible. Name subclass methods anything but `_onRender`. [ticker](references/ticker.md#per-object-onrender-hook)
- Read canvas pixels from a listener at `UPDATE_PRIORITY.UTILITY`, which runs after the render. [ticker](references/ticker.md#frame-order)

**Sprites and animation**
- `AnimatedSprite`: `animationSpeed` is frames per 60 fps tick (12 fps is `0.2`), and it needs `autoPlay: true` or `play()`. It runs on `Ticker.shared`, so `app.ticker.stop()` doesn't pause it. [animated-sprite](references/scene-sprite/animated-sprite.md#options)
- Call `play()` after each `anim.textures = ...` swap; replay a finished one-shot with `gotoAndPlay(0)`. [animated-sprite](references/scene-sprite/animated-sprite.md#switching-animations)
- Rotate or scale about a point with `origin`; `pivot` also moves the object, and `anchor` (0-1) shifts only the texture. [scene-sprite](references/scene-sprite.md#anchor-vs-pivot)

**Graphics**
- Shape first, then style: `new Graphics().rect(0, 0, 100, 50).fill(0xff0000).stroke({ width: 2, color: 0x000000 })`. `beginFill`, `drawRect` and `lineStyle` are v7. [scene-graphics](references/scene-graphics.md#shape-then-style)
- `FillGradient`: options object, every colour stop set before the first draw, `textureSpace: 'global'` for pixel coordinates (the default `'local'` is 0-1 across the shape). [scene-graphics](references/scene-graphics.md#gradients-and-patterns)
- Draw-time transforms apply in call order, the reverse of Canvas 2D: `rotateTransform(a).translateTransform(x, y)`. [scene-graphics](references/scene-graphics.md#draw-time-transforms)
- Stroke `alignment` is `1` inside, `0` outside (inverted from v7). [scene-graphics](references/scene-graphics.md#strokes)
- Animate a stable `Graphics` by its transform; `clear()` and redraw every frame re-tessellates. [scene-graphics](references/scene-graphics.md#keep-geometry-stable)

**Drawing into textures (paint, eraser, scratch-off, fog of war, baking)**
- The render root's own `blendMode` is ignored: put an `'erase'` brush inside a plain `Container` and pass the wrapper to `renderer.render({ container: wrapper, target, clear: false })`. `clear: false` keeps earlier strokes. [blend-modes](references/blend-modes.md#inheritance-and-render-roots)
- `'erase'` clears everything under it in the same target, background included; give the erasable layer its own `RenderTexture` and erase into that. [blend-modes](references/blend-modes.md#erase-and-paint-out-layers)
- Brush coordinates are texture pixels: `sprite.toLocal(e.global)` plus the anchor offset. [blend-modes](references/blend-modes.md#erase-and-paint-out-layers)
- `generateTexture({ target, frame: new Rectangle(...) })`: `frame` is a real `Rectangle` (a plain object throws `copyTo is not a function`), and the capture ignores the target's own position, scale and rotation. [renderers](references/core-concepts/renderers.md#generating-a-texture-from-a-container)
- A `cacheAsTexture(true)` container shows changes to its children only after `updateCacheTexture()`. [performance](references/performance.md#cacheastexture-for-performance)

**Particles**
- Fill a `ParticleContainer` with `addParticle(...particles)`; the `particles` option draws nothing until `update()`. Type it `new ParticleContainer<Particle>(...)` to reach `tint` and `alpha`. [scene-particle-container](references/scene-particle-container.md#the-particles-option-draws-nothing-on-its-own)
- Mark every property you change per frame in `dynamicProperties`: `position`, `rotation`, `vertex` (scale, anchor), `color` (tint, alpha), `uvs` (texture). A static one changes only after `update()`, and v7's `tint`/`scale` keys are ignored. [scene-particle-container](references/scene-particle-container.md#dynamicproperties-and-update)
- All particles share one texture source (frames of one atlas). Give the container `boundsArea` (its bounds are empty, so culling and filters skip it) and `hitArea` plus `eventMode` for pointer events. [scene-particle-container](references/scene-particle-container.md#bounds-and-hit-testing)

**Filters and blend modes**
- Assign a new array to change filters: `c.filters = [...(c.filters ?? []), blur]`. [filters](references/filters.md)
- Custom GLSL: `Filter.from({ gl: { vertex: defaultFilterVert, fragment }, resources })`. In the fragment sample `uTexture`, get 0-1 coordinates from `vTextureCoord * uInputSize.xy / uOutputFrame.zw` (both `highp`), and keep colour premultiplied (invert with `vec4(c.a - c.rgb, c.a)`). [filters](references/filters.md#custom-filter)
- On the WebGPU renderer (`preference: 'webgpu'`) every filter needs a `gpu` program too, or all filters on that container are skipped. The Canvas renderer skips filters. [filters](references/filters.md#webgpu-needs-a-wgsl-program-too)
- Effects that reach past the shape (glow, wave, outline) need `padding`; a full-screen stage filter needs `app.stage.filterArea = app.screen`; use `resolution: 'inherit'` on a high-DPI renderer. [filters](references/filters.md#filter-options)
- `DisplacementFilter` takes a `Sprite` that is on the stage; animate the distortion by moving that sprite (map texture `addressMode = 'repeat'`). A `TilingSprite`'s `tilePosition` is never read. [filters](references/filters.md#built-in-filters)
- A filtered container composites with its last filter's `blendMode`: `new BlurFilter({ strength: 8, blendMode: 'add' })`. [blend-modes](references/blend-modes.md#filtered-containers)
- Modes beyond `normal`/`add`/`multiply`/`screen`/`erase`/`min`/`max` need `import 'pixi.js/advanced-blend-modes'` and, on WebGL, `app.init({ useBackBuffer: true })`. [blend-modes](references/blend-modes.md#advanced-blend-modes)

**Text**
- `new Text({ text, style: { fill: 0xffffff } })`: the default fill is black, invisible on the default black background. [scene-text](references/scene-text.md)
- Strings that change every frame (score, timer, FPS) go in `BitmapText`; each `Text` change redraws a canvas and re-uploads it. [scene-text](references/scene-text.md#update-cost-comparison)
- Raise `style.padding` when a stroke or drop shadow is clipped. [text](references/scene-text/text.md#textstyle)

**Scene order, coordinates and masks**
- `zIndex` orders siblings only and sorts at the next render; call `parent.sortChildren()` before reading `children`. [scene-container](references/scene-container.md#zindex-and-sortablechildren)
- Depth-sort across parents with `new RenderLayer({ sortableChildren: true })` and `layer.attach(obj)`; attach again after reparenting, and hide or move the objects themselves (the layer's own `visible`, `alpha` and position do nothing). [layers](references/scene-core-concepts/layers.md)
- Add a mask as a child of the masked `Container`; a `Sprite` mask reads the red channel unless `setMask({ mask, channel: 'alpha' })`. [masking](references/scene-core-concepts/masking.md)
- Map pointers into rotated or scaled containers with `container.toLocal(e.global)`; `getBounds()` returns `Bounds`, so hit-test with `getBounds().rectangle.contains(x, y)`. [scene-container](references/scene-container.md#bounds-and-coordinate-conversion)

**Teardown**
- Destroy a subtree with `destroy({ children: true })` and free loaded files with `Assets.unload(key)`. `destroy(true)` also destroys shared textures, atlases and `GraphicsContext`s, and every later render of another user throws. [scene-container](references/scene-container.md#destroy)
- Call `app.destroy()` after `init` resolves (in React effects, chain it on the init promise); pass `releaseGlobalResources: true` when re-creating an app in the same tab. [application](references/application.md#lifecycle-construct-init-render-destroy)
- Destroy textures you create (`generateTexture`, canvases) with `texture.destroy(true)`; defer a destroy from inside `onRender` with `app.ticker.addOnce(() => obj.destroy())`. [performance](references/performance.md#teardown-and-memory), [scene-container](references/scene-container.md#destroy)

## Pages

| Page | Read when your code touches... |
|---|---|
| [application](references/application.md) | `Application`, `app.init()` options and defaults, `app.stage`/`renderer`/`canvas`/`screen`, `resizeTo`, `queueResize`, layout on resize, `resolution`/`autoDensity`/HiDPI (also after init), `autoStart`, `sharedTicker`, `app.start()`/`stop()`, `CullerPlugin`, Application plugins, `app.destroy()` and React StrictMode cleanup. |
| [core-concepts](references/core-concepts.md) | Choosing WebGL/WebGPU/Canvas, `autoDetectRenderer`, checking the backend, `renderer.render()` options (`clear`, `transform`, `target`), `RenderTexture`/`RenderTarget`, `generateTexture`, systems and pipes, renderer loaders, sharing the GPU context with another library (`resetState`), context and device loss. |
| [ticker](references/ticker.md) | Per-frame logic: `app.ticker.add`, `deltaTime` vs `deltaMS`, `UPDATE_PRIORITY` and frame order, `maxFPS`/`minFPS`, `speed`, `onRender` (v7 `updateTransform`), `Ticker.shared`, a manual loop with `ticker.update()`, pausing. |
| [scene-core-concepts](references/scene-core-concepts.md) | The scene graph as a whole: containers vs leaves, render order, which class to use; sub-pages for coordinate spaces and `worldTransform`, render groups (`isRenderGroup`, panning a world), constructor options, `RenderLayer` (depth sort across parents), and masks (`mask`, `setMask`, inverse, sprite-mask channel). |
| [scene-container](references/scene-container.md) | `Container`: `addChild`/`removeChildren`/`reparentChild`, `pivot` vs `origin`, hiding (`visible`/`renderable`/`alpha`), `zIndex` and `sortChildren()`, `getBounds`, `toGlobal`/`toLocal`, `setSize`, container events, `onRender`, `destroy` options. |
| [scene-sprite](references/scene-sprite.md) | `Sprite`, `Texture` vs `TextureSource`, `Sprite.from`/`Texture.from`, sub-textures and `frame`, dynamic and canvas textures, shared-texture destroy; `AnimatedSprite` (speed, swapping or replaying animations, `onComplete`), `NineSliceSprite` (panels, borders), `TilingSprite` (`tilePosition`, scrolling backgrounds). |
| [scene-graphics](references/scene-graphics.md) | `Graphics` beyond a colour-filled shape: paths, holes (`cut`), strokes, `FillGradient`, `FillPattern`, texture fills, draw-time transforms, `GraphicsContext` sharing, SVG import and export (`svg()`, `graphicsContextToSvg`), hit testing, smooth edges without MSAA (`SmoothGraphics`), dashed lines (`DashLineShader`), v7 `beginFill`/`lineStyle` ports. |
| [scene-text](references/scene-text.md) | `Text`, `TextStyle`, `BitmapText` (`BitmapFont.install`, `.fnt`, MSDF), `HTMLText` (fonts, tag styles), `SplitText`/`SplitBitmapText`, per-frame text cost, shaped scripts. |
| [scene-mesh](references/scene-mesh.md) | `Mesh`, `MeshGeometry` (positions, uvs, indices, topology), `MeshSimple`, `MeshPlane`, `MeshRope` (trails), `PerspectiveMesh`, UVs and `addressMode`, mesh hit testing. |
| [scene-particle-container](references/scene-particle-container.md) | `ParticleContainer`, `Particle`, `dynamicProperties`, `update()`, emitters and particle pools, fading or tinting particles, pointer events on particles. |
| [blend-modes](references/blend-modes.md) | Any `blendMode` (`add`, `multiply`, `screen`, `erase`), an eraser, scratch-off or fog of war, painting into a `RenderTexture`, blend mode of the render root or of a filtered container, `overlay` and other advanced modes. |
| [filters](references/filters.md) | `BlurFilter`, `ColorMatrixFilter`, `DisplacementFilter`, `NoiseFilter`, `AlphaFilter`, custom `Filter.from` (GLSL, WGSL), filter uniforms, `padding`, `filterArea`, `resolution`, `blendRequired`, `pixi-filters`, multi-pass filters (bloom). |
| [performance](references/performance.md) | FPS, draw calls, memory leaks, first-frame hitches: teardown (`destroy`, `Assets.unload`), `GCSystem`, `PrepareSystem`, render groups, `cacheAsTexture`, batching order, culling (`cullable`), pooling, filter and mask cost. |
