---
layout: guide
current: modding-guide
title: Modding Guide
description: Understanding stock Campaign assets vs. mods, the Level 1-3 Snapmap+ mod hierarchy, building simple prop and world-tile mods, and publishing to the Workshop.
---

# Making Mods for Snapmap+

A Snapmap+ mod is a plain folder inside `%LOCALAPPDATA%\snapmap-plus\mods\` containing a short `mod.json` descriptor and subfolders named after the content you add. You write readable text declarations, drop in converted models or sounds, and click **Refresh** in Snapmap+ Studio to hot-reload your changes straight into DOOM's running SnapMap editor. Snapmap+ handles binary identity salts, Vulkan and OpenGL shader binding, dependency slicing, and map isolation automatically underneath.

The authoring surface scales across three clear levels so you only learn what your project actually needs. You can ship a pack of custom props, lights, water volumes, or Campaign level cutouts with zero scripting, then move up to converted 3D assets, custom weapons, player skins, and Lua AI demons whenever you are ready. Beginners never touch C++, memory addresses, or raw engine internals at any tier. If you just want to play modded community maps or subscribe to existing packs, start with the [Player Guide](/guides/player) and the [Mod Workshop](/workshop).

## The 3-Level Mod Hierarchy

Every Snapmap+ mod uses the same folder layout and Workshop pipeline, regardless of how simple or ambitious it is. Pick the level that matches what you want to build today, and add higher-level files to the same mod folder later as your ideas grow.

<div class="guide-cards">
  <div class="guide-card">
    <span class="guide-level-pill is-lvl1">Level 1</span>
    <h4>Zero-Lua World Tiles, Cutouts &amp; Editor Tweaks</h4>
    <p>Build placeable props, dynamic lights, doors, hazards, triggers, water and gravity volumes, FX emitters, pickups, Blocking Volume skyboxes, <strong>3D World Explorer</strong> level cutouts (<strong>Create Toybox entry</strong>), and custom Toybox tabs or Inspector sheets. Zero Lua required.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">Level 2</span>
    <h4>Custom Assets, Modules, Weapons, Skins, HUDs &amp; Graphics</h4>
    <p>Import external 3D models, PBR materials, animations, Toybox icons, and audio via <code>snapmap-converters</code>; build custom Blueprint rooms and Campaign/Multiplayer map worlds with <code>type module</code>; or declare <code>type weapon</code> families, <code>"player_skins"</code>, <code>"player_huds"</code>, <code>"crosshairs"</code>, and <code>"fonts"</code> (<code>.ttf</code>, <code>.otf</code>, or bitmap <code>.json</code>) in <code>mod.json</code>, multi-pin <code>type logic_node</code> bricks, baked <code>type speech</code> lines, and Graphics SDK materials. Continue on <a href="/guides/modding/weapons-and-skins">Weapons, Skins &amp; HUDs</a>, <a href="/guides/modding/modules-and-worlds">Custom Modules &amp; Worlds</a>, and <a href="/guides/modding/converters-and-graphics">Converters &amp; Graphics</a>.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl3">Level 3</span>
    <h4>Lua Gameplay, HUD Themes, Demons &amp; Interactive Worlds</h4>
    <p>Write map-isolated Lua 5.4 scripts (<code>api = 1</code>) over <strong>783 Engine API calls across 13 modules</strong> and <strong>15 embedded Domain Kits</strong> to drive custom weapon reloads, <code>weapon.tractor_beam</code>, full HUD themes (<code>hud.register_theme</code>), universal weapon telemetry (<code>hud.publish_weapon</code>), <code>type enemy</code> combat parents with shootable gore and glory kills, per-room <code>world.register_module</code> movers, doors, lifts, jump pads, and teleporters, and 4-player co-op networking. Continue on <a href="/guides/modding/demons">Custom Demons &amp; AI</a>, <a href="/guides/modding/modules-and-worlds">Custom Modules &amp; Worlds</a>, and <a href="/guides/modding/api">Lua Engine API &amp; Kits</a>.</p>
  </div>
</div>

| Level | Files You Write | What You Can Build | Where to Learn It |
|---|---|---|---|
| <span class="guide-level-pill is-lvl1">Level 1</span> | `mod.json`, `entities/*.decl` (`type prop` through `type hazard`), `editor/toybox.json`, `editor/strings.json`, and **3D World Explorer** cutouts | Placeable props, colored shadow-casting lights, locked doors, toggleable hazards, triggers, swimmable water and low-gravity volumes, FX emitters, item spawners, Blocking Volume skyboxes, Campaign geometry cutouts, and Toybox tabs or property sheets | Right here ([Level 1 Walkthrough](#level-1-walkthrough-building-a-simple-props-mod)) |
| <span class="guide-level-pill is-lvl2">Level 2</span> | Converted `meshes/`, `collision/`, `animations/`, `materials/`, `images/`, `sounds/`, `audio/`, and `fonts/`; `map-modules/*.decl` (`type module`); `type weapon` and `type logic_node` decls; `"player_skins"`, `"player_huds"`, `"crosshairs"`, and `"fonts"` (`.ttf`, `.otf`, or bitmap `.json`) in `mod.json`; `type speech` decls; Graphics SDK `type layered`, `type particle`, `type sky`, `type effect`, `type environment`, and `type wound` decls | Custom Blender/OBJ/GLB props and skeletal rigs, custom Blueprint room modules and zero-copy Campaign/Multiplayer map worlds (`type module`), declarative `type weapon` families and pickups, first- and third-person `"player_skins"` outfits for **`*Custom` > `Player Skin`**, mod-supplied HUD themes, crosshairs, and compiled fonts for **`*Custom` > `Player HUD`**, custom SnapMap logic nodes with typed **Properties** editors, baked voice lines, PBR multilayer materials, custom skyboxes, particles, effects, and level environments | [Weapons, Skins & HUDs](/guides/modding/weapons-and-skins), [Custom Modules & Worlds](/guides/modding/modules-and-worlds), and [Converters & Graphics](/guides/modding/converters-and-graphics) |
| <span class="guide-level-pill is-lvl3">Level 3</span> | `scripts/*.lua` and `scripts/lib/*.lua` (`api = 1`), `entities/*.decl` (`type enemy`), plus any Level 1 or Level 2 files | Scripted map mechanics over **783 Engine API calls across 13 modules** and **15 embedded Domain Kits**: custom weapons and gravity-gun capture (`require("weapon")`, `weapon.tractor_beam`), full HUD themes (`hud.register_theme`), universal weapon telemetry (`hud.publish_weapon`), custom ability cells (`hud.register_ability`), spatial/reticle overlays (`hud.register_overlay`), and scoped `hud.weapon_hud` cards (`require("hud")`), `type enemy` combat parents with melee, hitscan bullets, and ballistic arcs alongside shootable gore, glory kills, and boss phases (`require("enemy")`), orientation-aware placed-room mechanisms, doors, elevators, jump pads, and teleporters (`require("world")`), third-person actions (`require("player")`), spatial sweeps (`require("combat")`), and 4-player co-op (`server` / `client` / `shared` realms + `net.*`) | [Custom Demons & AI](/guides/modding/demons), [Custom Modules & Worlds](/guides/modding/modules-and-worlds), [Weapons, Skins & HUDs](/guides/modding/weapons-and-skins), and [Lua Engine API & Kits](/guides/modding/api) |

---

## Stock Campaign Assets vs. Making a Mod

Before creating a mod folder, check whether the content you want already ships inside DOOM (2016)'s single-player archives. DOOM Campaign content can enter SnapMap in three distinct ways, and one of the most common workflows needs no mod folder at all.

| Workflow | Needs a Local Mod Folder? | Uploads Files When Map Publishes? | Best For |
|---|---|---|---|
| **1. Direct Campaign Assets** (`"uses": ["stock-content"]`) | **No** | **No** (0 MB uploaded; publishes SHA-256 archive pointers) | Placing or applying existing Campaign models, materials, sounds, FX, environments, or `Entity defs` inside one map |
| **2. Slicing Campaign Levels** (`3D World Explorer`) | **Yes** (`Extracted Assets` or a chosen mod) | **Yes** (uploads only the new static `.bmodel` and `.bcm` cutout) | Cutting out a catwalk, rock arch, doorway, or prop cluster baked into a Campaign `_world.bmodel` level |
| **3. Standalone Mod Package** (`mods\<your-mod>\`) | **Yes** | **Yes** (uploads sliced mod units, or a full Workshop pack) | Reusable Toybox tabs/icons, Blender 3D models and PBR textures, custom Inspector properties, weapons, skins, demons, and Lua scripts |

### 1. Direct Campaign Assets in a Map (No Mod Folder Needed)

Open Studio's **Assets** tab (or toggle `sh_target_any` in DOOM's <kbd>~</kbd> console) and apply or place any `Campaign`-badged model, material, sound, FX, environment, or **Gameplay & Logic > Entity defs** entry directly into your open map. You do not need to create a mod folder or extract anything from DOOM's archives to use stock Campaign assets in a level.

When you save or publish that map, Snapmap+ walks the full campaign dependency closure automatically, including materials, collision hulls, particle meshes, and skipped `_sp` Wwise sound banks, and records `"uses": ["stock-content"]` on the map. Publishing writes lightweight SHA-256 pointers to each player's own DOOM installation, so zero asset bytes upload to the mod store. Players still need Snapmap+ on PC to play the map, because Snapmap+ disables DOOM's SnapMap archive filters (`g_useResourceBlackList` and `g_useImageBlackList`) and serves the campaign containers at load time.

<figure class="guide-shot">
  <img src="/images/assets-browser-overview-dark.png" alt="Snapmap+ Studio Assets tab browsing DOOM's 45 archive categories with live 3D Workbench preview and Inspector actions" loading="lazy">
  <figcaption>Browsing <code>Campaign</code>-badged resources in Studio's <strong>Assets</strong> tab and placing them directly into a map with zero mod files to maintain.</figcaption>
</figure>

### 2. Slicing Geometry Out of Campaign Levels (3D World Explorer)

Many memorable structures in DOOM's campaign, such as Lazarus Labs catwalks, Argent D'Nur stone arches, and Foundry pipe clusters, live baked inside whole-level geometry rather than standalone prop files. Open **Assets > Brush models**, pick any Campaign `*/_world.bmodel` level, and click **Explore** on the 3D toolbar to fly through the level and cut out exact pieces. Use <kbd>1</kbd> (**Object**), <kbd>2</kbd> (**Surface**), or <kbd>3</kbd> (**Triangle**) to pick geometry, press <kbd>I</kbd> (**Isolate**) to adjust pivot, rotation, scale, and collision (**Box**, **Convex hull**, **Exact mesh**, or **None**), and check **Destination** in the **Inspect** drawer.

Because your cutout forms a brand-new static `.bmodel` mesh (plus an optional `.bcm` collision hull under `collision/`), DOOM's stock archives do not hold that geometry on other players' PCs. Studio therefore writes the generated mesh into a local mod folder: **`Extracted Assets`** by default, or any local mod you select under **Destination** before choosing one of the five output actions.

<figure class="guide-shot">
  <img src="/images/assets-world-explorer-dark.png" alt="3D World Explorer inside Snapmap+ Studio selecting geometry from a DOOM Campaign level with the Inspect drawer open" loading="lazy">
  <figcaption>Selecting Campaign world geometry in <strong>3D World Explorer</strong> and routing the cutout to a local mod via the <strong>Inspect</strong> footer.</figcaption>
</figure>

| Explorer Output Action | What Studio Writes and Does |
|---|---|
| **Place in map** | Saves (or reuses) the `.bmodel` and any `.bcm` hull in the selected **Destination** mod, loads the mod automatically, and puts the prop on your 3D cursor in Object Mode. |
| **Save to mod** | Writes the static mesh into `meshes/` inside the selected local mod without starting placement. Click **Refresh** in **Mods** whenever you want to load it. |
| **Create Toybox entry** | Writes the mesh, generates its `entities/*.decl` definition, Toybox tile, and `editor/strings.json` labels (using an installed icon path or the default crate icon). Click **Refresh** in **Mods** to load the new tile. |
| **Export BMODEL** | Writes the cooked `.bmodel` file into any external folder you pick on disk. |
| **Export OBJ or GLB** | Exports the cutout into a new folder as standard `.obj` (game units, with `.mtl` and PNG textures) or `.glb` (real-world meter scale, `0.01905` m/unit, for direct editing in Blender). Keep companion texture folders beside the exported model. |

<div class="guide-callout is-tip">
  <p><strong>Golden rule when reusing stock materials:</strong> Never copy stock DOOM material declarations or textures into your mod folder when a cutout or custom mesh references a stock material name like <code>models/mapobjects/prop/arcademachine</code>. Snapmap+ resolves and borrows DOOM's stock materials automatically from each player's installation, and flags duplicate retail files during the build.</p>
</div>

### 3. Standalone Reusable Mod Packages

Create a dedicated mod folder under `%LOCALAPPDATA%\snapmap-plus\mods\<your-mod>\` whenever you want reusable content across multiple maps or a pack you can share on the [Mod Workshop](/workshop). Standalone mods let you organize custom Toybox tabs with authored icons and descriptions, import original 3D models and PBR textures from Blender, expose custom left/right switches in DOOM's Object Properties, and package custom weapons, player skins, AI demons, or Lua gameplay scripts.

---

## Anatomy of a Mod Folder & How Slicing Works

Every mod starts as a folder inside `%LOCALAPPDATA%\snapmap-plus\mods\` with a UTF-8 `mod.json` file at its root and only the subfolders your mod actually uses. You name files according to the subfolder they sit in, and reference them by those exact relative paths across declarations and scripts.

```tree
%LOCALAPPDATA%\snapmap-plus\mods\uac-cargo-props\
  mod.json
  editor\
    toybox.json
    strings.json
  entities\
    glowing_crate.decl
    panel.decl
  meshes\
    panel.bmodel
  materials\
    panel.decl
    icons\
      panel.decl
  images\
    panel.bimage
    icons\
      panel.bimage
  .build\
    manifest.json        (generated automatically on Refresh)
```

Your authored `mod.json` stays short and human-readable, carrying `"name"`, `"description"`, and `"author"` (plus optional `"player_skins"`, `"player_huds"`, `"crosshairs"`, `"fonts"`, or `"requirements"` blocks when a mod needs them). You can keep a folder name on disk like `uac-cargo-props` independent of the display title shown in Studio and on the Workshop:

```json
{
  "name": "UAC Cargo Props",
  "description": "Industrial crates, wall panels, and hazard fixtures.",
  "author": "Your Name"
}
```

<div class="guide-callout is-warn">
  <p><strong>Never write a manual version number or salt ID in <code>mod.json</code>:</strong> The first time Snapmap+ scans your folder, it stamps <code>"snapmap-plus": { "format": 2, "salt": "..." }</code> into <code>mod.json</code> and generates <code>.build/manifest.json</code> automatically. Leave the <code>"snapmap-plus"</code> block intact so future updates keep the same permanent identity, and omit <code>.build/</code> from Git commits and shared <code>.zip</code> archives.</p>
</div>

### Top-Level Mod Folders

Place every asset inside the top-level folder reserved for its kind. Loose documentation files beside `mod.json` (such as `README.md`) and folders starting with `.` (`.build/`, `.git/`, `.archived-meshes/`) are ignored safely. Any file placed inside an unrecognized top-level folder such as `assets/` or `game/` stops the build immediately with an exact one-sentence fix telling you where to move or delete it.

| Folder | What Goes Inside | Engine Type |
|---|---|---|
| `entities/` | Entity definitions (`.decl`), including Level 1-3 archetypes (`type prop`..`type hazard`, `type weapon`, `type logic_node`, `type enemy`) | `entityDef` |
| `meshes/` | Static meshes (`.bmodel`), rigged models (`<name>.md6.decl`, `.bmd6model`, `.bmd6skl`), breakables (`.dmodel`), and particle meshes (`.pmodel`) | `md6Def`, `model` |
| `collision/` | Collision hulls (`.bcm` and companion `.bmodel`) for articulated figures and extracted world cutouts | `model` |
| `animations/` | Skeletal animation clips (`.bmd6anim`) | `anim` |
| `materials/` | Material declarations (`.decl`), including unlit stages and Graphics SDK `type layered`, `type particle`, and `type sky` materials | `material` |
| `images/` | Cooked texture maps and Toybox icon images (`.bimage`) | `image` |
| `virtual-textures/` | Private virtual-texture page families (`.mega2`) baked for tiled or multilayer PBR materials | Virtual texture |
| `atlases/` | Converter-built atlas textures under `atlases/decals/`, `atlases/lights/`, and `atlases/transparency/` | Atlas image |
| `effects/` | Compound visual and sound effects (`.decl`), including Graphics SDK `type effect` definitions | `fx` |
| `particles/` | Particle systems (`.decl`), including Graphics SDK `type particle` definitions | `particle` |
| `environments/` | Level fog, bloom, color grading, and view post-processing (`.decl`), including Graphics SDK `type environment` | `env` |
| `sounds/` | Sound declarations (`.decl`), Wwise banks (`.bnk` placed directly in `sounds/`), and plain `.wav` cues | `sound` |
| `audio/` | Plain `.wav` files played by Lua scripts and `type speech` text-to-speech declarations baked to `.wav` on **Refresh** | Script audio |
| `fonts/` | Custom HUD fonts: TrueType (`.ttf`) and OpenType (`.otf`) faces compiled into glyph atlases automatically on **Refresh**, plus pre-baked `.json` bitmap atlases | HUD font |
| `scripts/` | Entry Lua 5.4 scripts (`scripts/*.lua`) and reusable modules (`scripts/lib/*.lua` loaded via `require`) | Lua runtime |
| `movies/` | Cooked Flash/Scaleform UI movies (`.bswf`) and companion atlases | `swf` |
| `map-modules/` | Custom SnapMap Blueprint modules and standalone worlds (`type module` sources or raw `snapModule` declarations, plus generated `.build/` collision, sound BSP, monster AAS navmeshes, and ambient lighting) | `snapModule` |
| `editor/` | Toybox tabs and tiles (`toybox.json`), property sheets, editor/map settings, and localized text (`strings.json`) | SnapMap editor |
| `decls/<kind>/` | Other engine declarations grouped by kind, such as `decls/damage/`, `decls/projectile/`, `decls/breakable/`, or `decls/propitem/` | Any `<kind>` decl |
| `native/` | Modified copies of DOOM's own files stored at DOOM's exact path (such as `native/generated/decls/entitydef/player/coop.decl`) | Stock override |

### The One Naming Rule

Every path across your entire mod follows one rule: **any name that begins with one of your mod's top-level folders belongs to your mod, and every other name belongs to DOOM.** You never type your mod's salt ID into declarations, JSON files, or Lua scripts, because Snapmap+ namespaces your mod's paths automatically at build time.

- **Declarations and JSON:** Omit `.decl` when referencing declarations (`entities/panel`, `materials/panel`, `effects/crate_sparks`, `decls/damage/shock`), keep `.bmodel` on static meshes (`meshes/panel.bmodel`), and write `.tga` when referencing a cooked `images/*.bimage` file inside a material (`images/panel.tga`). Stock DOOM paths like `models/monsters/imp/imp_skin` or `textures/snapmaps/hotspots/ind_panels_steel` resolve straight from the game.
- **Disambiguating stock `effects/` and `particles/`:** Stock DOOM contains 452 `effects/` declarations and 1 `particles/` declaration that start with the same word as a mod folder. Prefix those stock names with `native:` in declarations (`native:effects/explosion`), or wrap stock asset paths with `native("...")` in Lua scripts (where mod-owned calls take short folderless names like `render.play_effect("crate_sparks", pos)`).
- **Strings and labels (`#str_<key>`):** Store human-readable display text in `editor/strings.json` (for example `{"crate_name": "Glowing Crate"}`), and reference keys as `#str_<key>` inside engine declarations or plain `<key>` inside `editor/toybox.json`. Snapmap+ isolates your string keys under your mod's salt automatically, while referencing a stock DOOM language key (such as `#swf_guis_bfgmarq3`) edits that caption only in maps using your mod.

### How Maps Slice Your Mod Automatically

Placing a single prop or demon from a large Workshop pack never forces players to download the entire pack. When a mapper saves, exports, or publishes a map, Snapmap+ walks the exact dependency graph of what the map uses and slices out minimal, content-addressed units.

| What Your Mod Offers | How a Mapper Uses It | What Travels with the Published Map |
|---|---|---|
| **Toybox tiles, room modules, or encounter demons** | Place an item from the Toybox, drop a room in Blueprint, or assign a mod asset in **Entity State**. | Only the placed objects or assets, every file they depend on (models, materials, virtual-texture squares, sound banks, bound scripts), and the mod's shared support. Removing the last placed item removes the mod from the map automatically. |
| **Player skins (`"player_skins"` in `mod.json`)** | Choose the skin on a **`*Custom` > `Player Skin`** node, or call `ply:set_skin("<id>")` in Lua. | Only the chosen skin's first- and third-person models and their dependencies, without needing **Use in this map**. |
| **Player HUD themes, crosshairs, and fonts (`"player_huds"`, `"crosshairs"`, `"fonts"` in `mod.json`)** | Choose a theme, crosshair, or font on a **`*Custom` > `Player HUD`** node. | Only that theme script, crosshair material, or compiled font atlas (and its dependencies), without needing **Use in this map**. |
| **Whole-map gameplay mods (nothing to place)** | Click **Use in this map** on the mod's **Overview** pane (or run `sh_mods map add "<folder>"`). | All whole-map gameplay changes, scripts, CVars, and `native/` rule edits until **Remove from map** is clicked. |
| **Editor-only tweaks (`editor/` palette or sheet changes)** | Leave the mod installed on your PC. | **Nothing.** The **Mods** tab labels it **Not used by maps**, and saved maps stay 100% vanilla. |

Lua scripts and `native/` overrides follow the same per-map isolation rules. Keep two slicing principles in mind when adding code or stock declaration edits to a mod:

- **Script ownership (`owns` and `uses`):** Snapmap+ automatically scans string literals and binding calls (such as `enemy.bind`) in `scripts/*.lua`. Add `owns("entities/crate")` or `owns("map-modules/arena")` at the top of an entry script so it travels only when a map places that object or Blueprint room (unowned scripts with map-wide hooks like `on.map_start` travel in shared support). If your script builds asset paths dynamically at runtime (for example `"effects/spark_" .. tier`), declare the prefix once with `uses("effects/spark_")` so every file under that prefix is sliced into the map.
- **Support vs. Rule edits in `native/`:** When you place a modified DOOM declaration under `native/`, the builder diffs your file field-by-field against DOOM's stock file. Appending entries under your own mod's namespace (such as adding a custom demon's encounter row to `snapmap_default.decl`) acts as **Support** and travels automatically with placed objects, whereas modifying or deleting stock DOOM fields (such as changing `player/coop.decl` starting inventory) acts as a gameplay **Rule** that requires explicit **Use in this map** opt-in on whole-map mods. Always copy the **entire** stock `.decl` file into `native/` (via **Copy > Copy mod override** in **Assets**) and edit only your target fields; any field omitted from a partial copy is deleted from DOOM's declaration in maps using your mod!

---

## Level 1 Walkthrough: Building a Simple Props Mod

Level 1 mods turn concise declarations and converted meshes into ready-to-place Toybox tiles without writing Lua. You can build your folder by hand in File Explorer, or press <kbd>~</kbd> in DOOM and run `sh_mods new "spark-crate"` to scaffold a working starter mod under `%LOCALAPPDATA%\snapmap-plus\mods\` complete with an example crate and an `on.damage` spark script.

### Recipe A: Zero-Binary Prop, Light, or Water Volume

Snapmap+'s Level 1 Archetype Compiler lets you write a 7-to-10-line file in `entities/*.decl` that compiles into both a validated DOOM `entityDef` and a native SnapMap Toybox tile on **Refresh**. Because these examples reuse DOOM's shipped meshes, materials, and liquid physics, your mod needs zero binary files and zero `editor/toybox.json` boilerplate.

1. Create `%LOCALAPPDATA%\snapmap-plus\mods\outpost-kit\mod.json`:

```json
{
  "name": "Outpost Kit",
  "description": "Zero-binary props, dynamic lights, and swimmable hazard pools.",
  "author": "Your Name"
}
```

2. Add a reskinned, ember-emitting crate at `entities/glowing_crate.decl`:

```decl entities/glowing_crate.decl
{
    type prop
    name "Glowing Crate"
    description "Reinforced supply crate with steel panelling and ambient embers."
    model "models/snapmaps/props/new/crate01.lwo"
    material "textures/snapmaps/hotspots/ind_panels_steel"
    scale { 1.25, 1.25, 1.25 }
    collision yes
    fx "fx/snapmaps/fx/ambient_embers_fire"
}
```

3. Add a shadow-casting dynamic point light at `entities/torch_light.decl`:

```decl entities/torch_light.decl
{
    type light
    name "Torch Light"
    description "Warm shadow-casting dynamic point light."
    color { 1, 0.55, 0.2 }
    intensity 3.5
    radius 320
    cast_shadows yes
}
```

4. Add a swimmable low-gravity liquid pool at `entities/acid_pool.decl`:

```decl entities/acid_pool.decl
{
    type volume
    name "Acid Pool"
    description "Swimmable low-gravity liquid volume."
    bounds { 512, 512, 160 }
    gravity 0.4
    water yes
}
```

5. Switch to Studio's **Mods** tab and click **Refresh**. Open DOOM's Object Mode **Create** menu to place **Glowing Crate**, **Torch Light**, and **Acid Pool** straight from the Toybox with live 3D previews.

All nine Level 1 archetypes share optional Toybox metadata fields (`name` or `label`, `description`, `category`, `icon`, and `toybox yes` or `toybox no`). You can also include an optional `edit { ... }` block inside any archetype file to deep-merge raw DOOM `entityDef` properties on top of the compiled fields:

| Archetype (`entities/*.decl`) | Compiled DOOM Class | Key Fields |
|---|---|---|
| `type prop` | `idProp_Coop` | `model`, `material`, `scale`, `collision` (`yes`/`no`), `physics` (`CLIPMODEL_AUTO`, `CLIPMODEL_BOX`), `health`, `fx`, `sound` |
| `type light` | `idSnapMapGameEntity_Light` | `color` (`{ r, g, b }`), `intensity`, `radius`, `cast_shadows`, `material` (light cookie), `light_type`, `start_on` |
| `type trigger` | `idVolume_Trigger_Editable` | `bounds` (`{ x, y, z }`), `filter`, `visible`, `message`, `model`, `material`, `sync` |
| `type volume` | `idVolume_Blocking` | `bounds` (`{ x, y, z }`), `water` (`yes` enables swimmable `surfaceonly/liquid`), `gravity`, `material`, `visible`, `solid`, `navmesh` |
| `type pickup` | `idSnapMapGameEntity_Spawner` | `item`, `drop_item`, `model`, `spawn_on_start`, `respawn_time`, `fx`, `sound` |
| `type fx_emitter` | `idEntityFx` | `fx`, `start_on`, `color`, `scale`, `sound` |
| `type door` | `idInteractable_Obstacle_SnapDoor` | `model`, `animweb`, `initial_state`, `locked`, `sound`, `scale` |
| `type hazard` | `idVolume_ToggleableDamageOverTime` | `bounds` (`{ x, y, z }`), `damage`, `damage_scale`, `interval` (ms), `fx`, `sound`, `start_on` |
| `type entity` | Inherits `prop/static` (`toybox no` by default) | `base`, `model`, `material`, `health`, `fx`, `sound`, `scale` (set `toybox yes` to emit a Toybox row) |

### Recipe B: Custom 3D Prop from Blender/OBJ with Custom Texture & Toybox Icon

When you want to bring your own UV-mapped `.obj` mesh, texture, and custom Toybox tab icon from Blender into SnapMap, cook the raw files into your mod folder with `snapmap-converters` (covered in full on [Converters & Graphics](/guides/modding/converters-and-graphics)). Keep your `.obj`, `.png` artwork, and converter scripts in a separate working folder outside `mods\`.

1. Create `%LOCALAPPDATA%\snapmap-plus\mods\wall-panel\mod.json`, then open Studio's **Mods** tab and click **Refresh** once. That initial **Refresh** writes `snapmap-plus.salt` into `mod.json` so the binary converters can embed your mod's permanent namespace inside `.bmodel` files:

```json
{
  "name": "Wall Panel Props",
  "description": "Custom architectural wall panels from Blender.",
  "author": "Your Name"
}
```

2. From your working folder in PowerShell, point `$mod` at your mod directory and run `texture.py`, `bmodel.py`, and `icon.py` (for a lit PBR static prop with a normal map, substitute `py material.py panel.png $mod --normal panel_n.png` in place of `texture.py`):

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\wall-panel"

py texture.py panel.png $mod --material
py bmodel.py panel.obj $mod --material materials/panel
py icon.py panel_icon.png $mod --name panel
```

3. Create `entities/panel.decl` pointing to `meshes/panel.bmodel` with automatic collision:

```decl entities/panel.decl
{
    class = "idProp_Coop";
    edit = {
        renderModelInfo = {
            model = "meshes/panel.bmodel";
        }
        clipModelInfo = {
            type = "CLIPMODEL_AUTO";
        }
    }
}
```

4. Save `editor/toybox.json` to place **Wall Panel** inside its own custom **My Props** Toybox tab with your cooked `materials/icons/panel` thumbnail:

```json
{
  "tabs": {
    "panel_props": { "title": "panel_tab" }
  },
  "tiles": {
    "wall_panel": {
      "entity": "entities/panel",
      "base": "prop/prop_base",
      "title": "panel_name",
      "description": "panel_description",
      "icon": "materials/icons/panel",
      "tab": "panel_props"
    }
  }
}
```

5. Save `editor/strings.json` with the matching display text keys referenced by `editor/toybox.json`:

```json
{
  "panel_tab": "My Props",
  "panel_name": "Wall Panel",
  "panel_description": "Custom decorative wall panel with automatic collision."
}
```

6. Check that your folder holds `mod.json`, `editor/`, `entities/`, `meshes/`, `materials/`, and `images/`, then click **Refresh** in Studio's **Mods** tab. Open DOOM's Toybox, pick **My Props > Wall Panel**, and test scale, lighting, and collision in Object Mode and Play.

<div class="guide-callout is-note">
  <p><strong>Adding Blocking Volume skyboxes or custom Inspector switches:</strong> Your <code>editor/toybox.json</code> file can declare <code>"blocking_materials"</code> to add custom materials or Graphics SDK <code>type sky</code> openings to DOOM's native Blocking Volume picker. You can also add <code>"entity_properties"</code> beside <code>"tiles"</code> to expose up to 16-option left/right enum switches on a tile's Object Properties sheet.</p>
</div>

---

## Testing, Debugging & Publishing to the Workshop

### Fast Iteration, File Inspection & Build Diagnostics

Studio's **Mods** tab compiles and validates your mod folders on a background worker so DOOM stays responsive while you iterate. Every time you press **Refresh** (or run `sh_mods rescan` in the <kbd>~</kbd> console), Snapmap+ parses every declaration just as the engine does, compiles Lua scripts, verifies referenced paths against your mod and DOOM's archives, and hot-reloads changed assets straight into the open editor without restarting DOOM. Only already-loaded Wwise `.bnk` sound banks require a game restart to hear updated audio bytes, and **Refresh** tells you in one sentence whenever that happens.

<figure class="guide-shot">
  <img src="/images/mods-tab-dark.png" alt="Snapmap+ Studio Mods tab showing YOUR MODS, Refresh, Publish to the Workshop, In this map status, and Toybox item thumbnails" loading="lazy">
  <figcaption>Iterating in the <strong>Mods</strong> tab: <strong>Refresh</strong> hot-reloads local edits, while <strong>Overview</strong>, <strong>Files</strong>, and <strong>Console</strong> inspect every compiled piece.</figcaption>
</figure>

Studio exposes every build warning, dependency edge, and script print inside the companion window so you never have to hunt through external log files. Use the three subtabs on **Mod Details** together with **Map > Installed Mods** to verify your mod before sharing it:

- **Plain build diagnostics (`Overview` & `Needs attention`):** If a file sits in the wrong folder, misses a closing brace, typos an archetype field, or names a missing asset, the mod shows a yellow warning triangle and stops serving until fixed so partial builds never corrupt your map. Hover the row or read the banner under the tabs for a single plain-English sentence naming the file, line, and exact fix.
- **Inspecting assets & unused cutouts (`Files`):** Open **Mods > Files** to preview syntax-highlighted declarations (click the external-link icon for **Open in editor**), orbit 3D meshes (and copy **Model name** straight into `renderModelInfo.model`), scrub sound banks, and inspect **Why included** to confirm which Toybox tile or shared support pulls each file into a map. On World Explorer cutouts in `meshes/`, click **Check usage** to scan your mod, open map, local saves, rawmaps, and prefabs, then click **Archive mesh** to park unused meshes safely in `.archived-meshes/` (with one-click **Restore** anytime).
- **Live Play logs & dynamic closure misses (`Console`):** Mods with `scripts/*.lua` expose a live **Console** subtab streaming up to 1,000 `print` and warning lines from Play. During local Play, Snapmap+ serves your map's exact published slice; if a script dynamically requests another file in your mod folder, Play keeps running, logs `MODS: closure miss`, and lists the file under **Not carried by a published map** on **Overview** with the exact `uses("<prefix>")` line to add.
- **Testing multi-mod conflicts (`Map > Installed Mods`):** Open **Map > Installed Mods** from Studio's top menu bar while testing your mod alongside other packs. Whenever two active mods set the same declaration **Field**, replace the same stock **File**, request different values for a **Console setting**, or bind the same exclusive **Script** hook (`camera`, `player_anim`, `player_move`, `weapon_fire`), **Choices between mods** lists each clash with a dropdown so you can verify both winners cleanly.

<figure class="guide-shot">
  <img src="/images/mods-map-modal-dark.png" alt="Map > Installed Mods dialog displaying Map details, Choices between mods conflict selectors, Who can play it, and Mods in this map" loading="lazy">
  <figcaption>Checking player download size, audience tags, and <strong>Choices between mods</strong> inside <strong>Map &gt; Installed Mods</strong>.</figcaption>
</figure>

### Publishing & Updating on the Workshop

Once your mod builds cleanly with a green check under **Your mods**, select it and click **Publish to the Workshop** in the **Mod Details** header. On mods you have already published, that same button reads **Publish update** and opens your existing listing for edits:

1. **Review listing text:** Studio pre-fills **Name** (required, up to 100 characters) and **Description** (up to 500 characters) from `mod.json`, and saves any listing edits back into your local `mod.json` automatically before uploading.
2. **Pick tags:** Click category tag shortcuts or type custom tags (press <kbd>Enter</kbd> or <kbd>,</kbd> to add up to 12 normalized tags; <kbd>Backspace</kbd> on an empty input removes the last tag) so players can filter your pack on the [Mod Workshop](/workshop) and inside Studio's **Workshop > Browse** tab.
3. **Add a 16:9 screenshot gallery:** Add up to **8 widescreen (16:9) screenshots**. The first slot serves as your Workshop cover thumbnail across search cards, and clicking any other thumbnail promotes it to the cover spot.
4. **Upload:** Click **Publish to the Workshop** (or **Publish update**). Content-addressed transfer uploads only new or changed files, and **Publish update** disables itself automatically whenever your local build, listing text, tags, and screenshots already match your live release.

Publishing an update delivers a blue update indicator to Workshop subscribers so they can click **Update** in **Workshop > Subscribed** whenever they are between matches (and local copies in `mods\` always take priority over Workshop downloads on your own PC). Updating your mod on the Workshop never breaks already-published community maps: every published SnapMap pins an immutable unit snapshot of the mod files it used at publish time, and keeps playing that exact snapshot until the map's author opens their map and publishes a map update.

<div class="guide-callout is-warn">
  <p><strong>Back up your publishing key right away:</strong> Your first Workshop or modded-map publish creates a cryptographic ownership key under <code>%LOCALAPPDATA%\snapmap-plus\publishing\</code>. Open <strong>Settings &gt; Workshop &amp; Publishing &gt; Save backup...</strong> and store your passphrase-sealed <code>.snapmap-plus-key</code> file somewhere safe off-disk; without that key, a new PC or Windows reinstall cannot push updates to your existing Workshop listings.</p>
</div>

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-next" href="/guides/modding/weapons-and-skins">
    <span class="pager-dir">Next Page</span>
    <span class="pager-title">2. Custom Weapons, Player Skins &amp; HUDs</span>
  </a>
</nav>
