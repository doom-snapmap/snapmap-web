---
layout: guide
current: modding-guide
title: Custom Modules & World Creation
description: Building custom SnapMap Blueprint modules, zero-copy Campaign and Multiplayer map worlds, compiled collision, Sound BSP, and monster AAS navmeshes, and orientation-aware interactive rooms with require("world").
---

# Custom Modules & World Creation

Choose a connected room when players need to walk through a doorway into the next module. Choose a standalone world when a whole arena should move as one piece. Both appear in Blueprint, and both can have a script for each placed copy.

| Starting point | What you save | How you check it |
|---|---|---|
| Dimensions, a scene model or a supported installed level | [A `type module` source](#authoring-modules-with-type-module) at `map-modules/<id>.decl` | Run **Refresh** in Studio to build it. |
| Geometry you want to cook outside Studio | [A converted module](#building-a-room-with-doomforge) with a raw declaration, Blueprint card and companion files | Run `doomforge convert module --validate` on that pair, then **Refresh**. |
| A stock reconstruction recipe from a world exporter | [The original `.source.json` record](#keeping-a-stock-room-recipe) beside its declaration | Keep both files with the source folder. |

<div class="guide-cards">
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">Blueprint Toybox</span>
    <h4>Rooms &amp; 0-Portal Worlds</h4>
    <p>Project custom N-portal rooms and free-placed 0-portal worlds into Blueprint Add Mode under <strong><code>*Custom</code></strong> or authored tabs, with 3D previews and <strong>Place in Blueprint</strong> in Studio.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">Level 2: <code>type module</code></span>
    <h4>Declarative &amp; Stock Worlds</h4>
    <p>Generate rooms from dimensions (<code>source room</code>), cook external Blender meshes (<code>source scene</code>), or reference installed Campaign and Multiplayer levels in place (<code>source stock</code>) with 0 MB of redistributed game files.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">Engine Companions</span>
    <h4>Collision, Navmesh &amp; Audio</h4>
    <p>Press <strong>Refresh</strong> to compile missing world and floor <code>.bcm</code> hulls, Sound BSPs (<code>.sbsp</code>), 3-hull demon navmeshes (<code>.baas_monster48/96/128</code>), and indirect lighting (<code>.ambientsh</code>) under <code>.build/</code>.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl3">Level 3: World SDK</span>
    <h4>Interactive Room Logic</h4>
    <p>Use <code>require("world")</code> and <code>owns("map-modules/&lt;name&gt;")</code> to run orientation-aware movers, doors, queued elevators, rotators, hazards, jump pads, Use panels, ambience, and cross-room teleporters in 4-player co-op.</p>
  </div>
</div>

<figure class="guide-shot">
  <img src="/images/modding-modules-blueprint-toybox.jpg" alt="DOOM SnapMap Blueprint Mode Toybox displaying custom room modules and standalone worlds with 3D layout preview" loading="lazy">
  <figcaption>Browsing and placing custom modules inside DOOM's native <strong>Blueprint Mode</strong> Toybox alongside stock SnapMap rooms.</figcaption>
</figure>

---

## Connected Rooms vs. Standalone Worlds

SnapMap modules fall into two architectural shapes depending on how players move into and out of them:

| Module Shape | Portal Count | How Mappers Place It in Blueprint | How Players & AI Use It in Play |
|---|---|---|---|
| **Connected Room Module** | `1` or more (`512 x 256` doorways on the module boundary) | Snaps onto open portals of stock or custom rooms (`R` to rotate, `F` to mirror), or starts a layout freely on the grid. DOOM spawns and wires native `doorsAndCaps` door frames automatically on every portal. | Players and demons walk or pathfind straight across connected doorways; sound occlusion and lockable doors work natively across the portal seam. |
| **Standalone 0-Portal World** | `0` (`portals none`) | Placed freely anywhere on the Blueprint grid across all 8 orientations (`0..3` rotations and `4..7` mirrored frames) and stepped vertically across floors without creating door or cap slots. | Reached via a placed **Player Start**, SnapMap **Teleporter**, or `world.teleporter` (`physics.try_travel`). Ideal for outdoor arenas, Campaign cutouts, Multiplayer maps, and full cross-game levels. |

### Vanilla Maps Stay Vanilla & Per-Module Unit Slicing

Enable the pack in **Mods** to browse its rooms. The map acquires a dependency when you place a room.

- **Zero map dependencies while browsing:** Opening Blueprint Add Mode, scrolling through **`*Custom`** or custom module tabs, and hovering 3D module previews leaves your map's dependency list untouched. A map records a dependency on a module only when you confirm placement onto the Blueprint grid, and removing the last placed copy removes that dependency automatically on save.
- **Per-module unit slicing:** Multi-world Workshop packs (such as a showcase mod bundling four separate levels) slice each `map-modules/<key>.decl` into its own independent publishable unit—carrying only that module's `.bmodel`, `.bcm` collision, `.sbsp`, `.baas_monster*` navmeshes, `.ambientsh`, lightprobes, virtual-texture `.mega2` square, Wwise `.bnk`, and `owns("map-modules/<key>")` script. A map that places one arena never forces players to download the other three worlds in the pack.

### Map Bounds & Large Vista Worlds (`Unlock Map Bounds`)

Unmodified SnapMap clamps Blueprint placement to **`+/-16,000` world units** horizontally and **`+/-25` floors** vertically (`floor_step = 192` units, or `+/-4,800` vertical units). Standard rooms, Campaign arena cuts, and compact deathmatch levels fit inside native bounds immediately on any fresh map.

Full-scale Campaign and Multiplayer levels with deep below-horizon vistas or tall sky domes—such as DOOM 2016's Multiplayer **Basin** (`mp_basin`), whose below-ocean rock vista extends down to `z = -22,688`—exceed `+/-16,000` units. Before placing an oversized full-map world in Blueprint Mode, enable **Unlock Map Bounds** in Studio's map settings (`+/-32,671` units, `+/-52` floors) alongside **Unlock View Distance** (`200,000` units) so Blueprint Mode admits the module into the picker and renders its full horizon without far-plane clipping.

<div class="guide-callout is-tip">
  <p><strong>Why an oversized world hides in Blueprint Add Mode on a blank map:</strong> Snapmap+ checks every zero-portal module's transformed Z span against the active map's floor limits before listing it in the Blueprint picker. If a large imported level does not appear in Blueprint Add Mode on a brand-new map, turn on <strong>Unlock Map Bounds</strong> first and re-open Blueprint Add Mode.</p>
</div>

---

## Grouping & Placing Modules in the Editor

After **Refresh**, rooms from an enabled pack appear under `*Custom` in Blueprint Add Mode unless assigned to another tab. To organize them, use their extensionless paths in the `modules` table in `editor/toybox.json`.

```json editor/toybox.json
{
  "tabs": {
    "custom_worlds": {
      "title": "worlds_tab"
    }
  },
  "modules": {
    "map-modules/modern": {
      "tab": "custom_worlds",
      "order": 10,
      "title": "room_modern"
    },
    "map-modules/foundry_arena": {
      "tab": "custom_worlds",
      "order": 20,
      "title": "room_foundry_arena"
    },
    "map-modules/basin": {
      "tab": "custom_worlds",
      "order": 30,
      "title": "room_basin"
    },
    "map-modules/d3dm1": {
      "tab": "custom_worlds",
      "order": 40,
      "title": "room_d3dm1"
    }
  }
}
```

Pair those keys with human-readable titles and descriptions in `editor/strings.json`:

```json editor/strings.json
{
  "worlds_tab": "Custom Worlds",
  "room_modern": "Modern",
  "about_modern": "Four-portal transfer hall with skylight ceiling, service lift, and jump pad.",
  "room_foundry_arena": "Foundry Arena",
  "about_foundry_arena": "Molten industrial catwalk arena cut from DOOM 2016 Campaign Foundry.",
  "room_basin": "Basin",
  "about_basin": "Full DOOM 2016 Multiplayer coastal facility served directly from installed archives.",
  "room_d3dm1": "D3DM1",
  "about_d3dm1": "Cross-game DOOM 3 deathmatch arena with layered PBR materials, probes, and solid movers."
}
```

You can also inspect and place custom modules straight from Snapmap+ Studio. Expand your mod in the **Mods** tab (or browse **Assets > Modules**) to orbit a live 3D preview of any module's geometry, verify its admission status across all five required files, and click **Place in Blueprint** while DOOM has a map open in Blueprint Mode.

<figure class="guide-shot">
  <img src="/images/modding-modules-studio-preview.png" alt="Snapmap+ Studio previewing a custom Blueprint module in 3D with Place in Blueprint action" loading="lazy">
  <figcaption>Previewing a custom module's 3D geometry inside Snapmap+ Studio and sending it directly to DOOM with <strong>Place in Blueprint</strong>.</figcaption>
</figure>

---

## Authoring Modules with `type module`

Save the room you want to edit as `map-modules/<name>.decl`. The first field is `type module`. Run **Refresh** to compile the room, create its Blueprint card and outlines, and build missing companions under `.build/`. Keep editing the original declaration. You can rebuild the generated copies at any time.

Pick one source per room ID. A typed source awaiting its first **Refresh** has no cooked room and card for `doomforge convert module --validate` to check. If a converter already wrote a raw room for that ID, give the new source a different name.

### 1. Procedural Box Rooms (`source room`)

`source room` generates a clean, horizontally centered room `.bmodel` from `size { width, depth, height }` (with floor at `z = 0`), cuts exact `512 x 256` doorway openings into the perimeter walls, applies your chosen wall/floor `finish` material and optional Graphics SDK `type sky` ceiling material, and bakes collision, Sound BSP, 3-hull monster navmeshes, and ambient indirect lighting in milliseconds:

```decl map-modules/modern.decl
{
    type module
    title "Modern Transfer Hall"
    description "Four-portal room with skylight ceiling and elevated catwalk anchors."
    tab "custom_worlds"
    source room
    size { 2560, 2560, 640 }
    portals four_way
    finish "textures/snapmaps/hotspots/ind_panels_steel"
    sky "materials/modern/sky"
    environment "environments/modern_bay"
    ambient true

    anchor {
        id "lift_bottom"
        at { -640, -640, 0 }
    }
    anchor {
        id "lift_top"
        at { -640, -640, 192 }
    }
    entity {
        id "service_lift"
        parent "func/mover"
        at { -640, -640, 0 }
        model "meshes/modern/service_lift.bmodel"
        clip "map-modules/modern/service_lift"
    }
}
```

<figure class="guide-shot">
  <img src="/images/modding-modules-modern-play.jpg" alt="Inside the Modern custom room module during Play showing a custom skybox ceiling, interactive lift, and connected SnapMap doorway" loading="lazy">
  <figcaption>A 4-portal custom room module in Play: custom <code>type sky</code> ceiling opening, solid-pusher <code>world.elevator</code> lift, and seamless connection to adjacent SnapMap modules.</figcaption>
</figure>

When you want doorways only on specific walls instead of all four sides, set `portals explicit` and add one `portal { ... }` block per doorway at the bottom-center point of an `east` (`+X`), `north` (`+Y`), `west` (`-X`), or `south` (`-Y`) boundary wall. Each opening reserves `512` units of wall width and `256` units of headroom:

```decl map-modules/connector.decl
{
    type module
    title "East-West Connector"
    source room
    size { 2048, 1536, 512 }
    portals explicit
    ambient true

    portal {
        facing east
        at { 1024, 0, 0 }
    }
    portal {
        facing west
        at { -1024, 0, 0 }
    }
}
```

### 2. Custom Blender & Cutout Arenas (`source scene`)

`source scene` builds a Blueprint module around any cooked `.bmodel` mesh—whether modeled from scratch in Blender and cooked via `doomforge convert bmodel`, cut from a Campaign level, or ported from another game. Point `model` (or `scene`) at `meshes/<name>.bmodel` (or place the palette mesh directly at `map-modules/palettes/mega_blessed/<name>.bmodel`). If your mesh connects to other rooms, cut the `512 x 256` doorway openings into the mesh geometry before exporting and declare matching `portal` blocks; for a standalone arena, set `portals none`:

```decl map-modules/foundry_arena.decl
{
    type module
    title "Foundry Arena"
    description "Molten catwalk arena with dynamic lights, speakers, and reflection probes."
    tab "custom_worlds"
    source scene
    model "meshes/foundry_arena.bmodel"
    portals none
    ambient true

    flight {
        id "catwalk_airspace"
        at { 0, 0, 256 }
        size { 2560, 2048, 960 }
    }
}
```

<figure class="guide-shot">
  <img src="/images/modding-modules-foundry-play.jpg" alt="Foundry Arena single-player campaign level cutout running inside SnapMap Play with molten industrial lighting and catwalks" loading="lazy">
  <figcaption><strong>Foundry Arena</strong> running as a standalone Blueprint module in Play with full industrial lighting, reflection probes, and 3-hull monster navigation.</figcaption>
</figure>

### 3. Zero-Copy Installed Campaign & Multiplayer Worlds (`source stock`)

`source stock` turns an entire installed DOOM 2016 Single-Player (`maps/game/sp/...`) or Multiplayer (`maps/game/mp/...`) map into a placeable SnapMap Blueprint module **without copying or uploading a single byte of retail geometry or textures**. Pass the map stem without an extension under `map` and set `portals none`:

```decl map-modules/basin.decl
{
    type module
    title "Basin"
    description "Full DOOM 2016 Multiplayer coastal facility served from installed game archives."
    tab "custom_worlds"
    source stock
    map "maps/game/mp/mp_basin/mp_basin"
    portals none
}
```

On **Refresh**, Snapmap+ resolves the level's `_combo/_world.bmodel`, `_combo/world.bcm`, `_combo/_world.tome`, `.sbsp`, `.ambientsh`, `.baas_monster*`, `lightprobes/*_compressed.bimage`, `mega.decl`, and loose `virtualtextures/maps/game/.../*.pages` mega-texture directly from DOOM's local installation, derives only the upward SnapMap floor-snap hull (`_floor_collision.bcm`), and records content-verified archive pointers in `.build/manifest.json`. Every player in the match reads the heavy map assets straight from their own Steam installation of DOOM (2016).

<figure class="guide-shot">
  <img src="/images/modding-modules-basin-play.jpg" alt="DOOM 2016 Multiplayer map Basin running inside SnapMap Play with ocean skybox and virtual-textured cliff facility" loading="lazy">
  <figcaption><strong>Basin</strong> (<code>mp_basin</code>) running inside SnapMap Play via <code>source stock</code>: loose <code>.pages</code> virtual textures, ocean vista, lighting probes, and Wwise ambience resolved in place from DOOM's archives.</figcaption>
</figure>

### Keeping a stock room recipe

A stock world exporter may save `map-modules/basin.source.json` beside `map-modules/basin.decl`. Keep the pair together. The declaration is the room you open in Blueprint. The sidecar tells the exporter how to reconstruct the room from the original level and verify the result. A simple handwritten `source stock` file needs no invented recipe.

The sidecar contains one record with `source`, `recipe`, `resources` and `files`, including the expected file digests. If you have an older folder, keep its inline recipe or move the value of `module_sources.modules.basin` into the sidecar unchanged. Remove the old entry for that ID after moving it. Defining it twice causes a build error naming both files. Keep listing information in `mod.json`.

**Refresh** tracks recipe changes and folder installs preserve the source. The game never loads the JSON as a room asset. Keep the recipe in backups even when clearing `.build/`.

### `type module` Fields Reference

| Field / Block | Source Modes | Default | What It Controls |
|---|---|---|---|
| `title` (or `name`) | All | Module stem | Display title shown on the Blueprint card and Studio list. |
| `description` | All | `""` | Help caption displayed on the Blueprint card. |
| `tab` (or `category`) | All | `*Custom` | Blueprint category group key (matches `editor/toybox.json` `"tabs"`). |
| `theme` | All | `"industrial"` | Stock SnapMap theme suffix (`#str_snap_module_theme_<theme>`). |
| `icon` | All | Blank 4x icon | Preview material path on the Blueprint picker card (`materials/icons/...` or stock `textures/guis/...`). |
| `environment` | All | `"NULL"` | Lighting, fog, and post-process `env` declaration (`environments/<name>` or stock `env`). |
| `source` | All | Required | Geometry source: `room`, `scene`, or `stock`. |
| `size` | `room` | `{ 2048, 2048, 512 }` | Interior `{ width, depth, height }` in DOOM units (`floor` at `z = 0`). |
| `finish` | `room` | Stock grey | Surface material applied to generated walls and floor. |
| `sky` | `room` | Same as `finish` | Material applied to the generated ceiling quad (supports Graphics SDK `type sky`). |
| `model` (or `scene`) | `scene` | Palette path | Static `.bmodel` mesh (`meshes/<name>.bmodel` or `map-modules/palettes/mega_blessed/<key>.bmodel`). |
| `map` | `stock` | Required | Installed map stem under `maps/game/sp/...` or `maps/game/mp/...` (no extension). |
| `portals` | All | `none` | `none` (0-portal world), `four_way` (centered door on all 4 walls), or `explicit` (one or more `portal` blocks). |
| `ambient` | `room`, `scene` | `false` | When `true`, compiles a default `.ambientsh` indirect lighting sample if none is supplied. |
| `portal { facing ... at { x, y, z } }` | `explicit` | none | Places a `512 x 256` boundary portal facing `east`, `north`, `west`, or `south` at bottom-center `{ x, y, z }`. |
| `anchor { id "..." at { x, y, z } }` | All | none | Named local coordinate marker for documentation and World SDK spawn/travel coordinates. |
| `flight { id "..." at { x, y, z } size { w, d, h } }` | All | none | Emits a `volume_flight_<i>.bcm` 3D flight box so flying demons (`cacodemon`, `lostsoul`, `flight_class`) navigate vertical airspace. |
| `entity { id "..." parent "..." at { x, y, z } ... }` | All | none | Embeds a module-owned entity (`light/probe`, `speaker`, `func/mover`, `light`, etc.) with optional `model`, `clip`, and `soundShader`, spawned per placed instance and queryable via `room:entity(id)`. |

---

## Building a room with Doomforge

Use the [room converter](/guides/modding/converters-and-graphics#building-a-room-from-scene-geometry) when you want to assemble a complete room outside Studio. Here `room.obj` is already Z-up and measured in DOOM units. Keep it outside the mod. For a source measured in meters, use the appropriate import scale instead of `--scale 1`.

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\outpost-kit"
doomforge convert module room.obj $mod --name hall --z-up --scale 1
doomforge convert module --validate $mod --name hall
```

This writes a raw `map-modules/hall.decl` paired with `decls/snapmoduleinfo/hall.decl`, the render model at `map-modules/palettes/mega_blessed/hall.bmodel` and the room files under `map-modules/hall/`. The validator reads the cooked pair. Keep those files with the mod when you move it. Never replace the raw declaration with a `type module` block under the same name.

Click **Refresh**, check **Enabled**, then place the room in Blueprint. Walk the floor and walls, listen across a doorway and check that monsters can reach you. The converter's default has no portals. For a connected room, use its portal options and test each join.

## Compiled Engine Companions & Full-Fidelity Cross-Game Worlds

The following example shows a larger, pre-cooked mod built around `d3dm1`. A typed box room needs only its source declaration. Additional files here illustrate options for imported worlds.

```tree
%LOCALAPPDATA%\snapmap-plus\mods\custom-worlds\
  mod.json
  editor\
    toybox.json
    strings.json
  decls\
    snapmoduleinfo\
      d3dm1.decl                         (Blueprint card, bounds, floors, walls, portal defaults)
  map-modules\
    d3dm1.decl                           (raw idDeclSnapModule)
    palettes\
      mega_blessed\
        d3dm1.bmodel                     (Static world render geometry)
    d3dm1\
      _combo\
        world.bcm                        (BCM8 player, monster, and projectile solid collision)
      d3dm1_floor_collision.bcm          (BCM8 upward floor-snap support hull)
      d3dm1_walls_floor.bmodel           (Blueprint schematic floor outline)
      d3dm1_single_surface_walls.bmodel  (Blueprint schematic combined wall outline)
      d3dm1_wall_0.bmodel .. _wall_3     (Blueprint schematic per-side wall outlines)
      d3dm1.sbsp                         ('SND' v11 Sound BSP areas and acoustic portals)
      d3dm1.baas_monster48               (idAAS2File navmesh for Imp / Zombie / 48-unit hull)
      d3dm1.baas_monster96               (idAAS2File navmesh for Hell Knight / 96-unit hull)
      d3dm1.baas_monster128              (idAAS2File navmesh for Mancubus / Baron / 128-unit hull)
      d3dm1.ambientsh                    (Spherical-harmonics indirect ambient light tree)
      volume_flight_0.bcm                (Optional 3D flight volume hull for flying AI)
      service_door.bcm                   (Custom BCM8 clip model for embedded idMover solids)
      lightprobes\
        probe_0_compressed.bimage        (128x128 7-mip BC6H UF16 reflection cubemap)
  meshes\
    d3dm1\
      service_door.bmodel                (Render mesh for embedded idMover doors/lifts/machinery)
  materials\
    d3dm1\
      *.decl                             (Graphics SDK type layered PBR materials & type sky)
  virtual-textures\
    worlds_rjuu2psi_sq2.mega2            (Per-module virtual-texture square for layered PBR)
  sounds\
    d3dm1.bnk                            (Wwise v113 soundbank + sound shader decls)
  scripts\
    d3dm1.lua                            (Entry script marked owns("map-modules/d3dm1"))
```

### How Each Engine Subsystem Resolves in Play

| Subsystem | Companion Files | What Snapmap+ Compiles or Validates |
|---|---|---|
| **Blueprint Admission & Schematic Outlines** | `map-modules/<key>.decl`, `decls/snapmoduleinfo/<key>.decl`, `palettes/mega_blessed/<key>.bmodel`, `_combo/world.bcm`, `<leaf>_floor_collision.bcm`, plus `<leaf>_walls_floor.bmodel`, `<leaf>_single_surface_walls.bmodel`, `<leaf>_wall_0..3.bmodel` | Verifies all 5 core files come from the same module version before admitting the row to Blueprint Mode, and generates the floor and 4-wall schematic `.bmodel` outlines so top-down Blueprint view renders cleanly with zero missing-geometry warnings. |
| **World, Floor & Mover Collision (`BCM8`)** | `_combo/world.bcm`, `<leaf>_floor_collision.bcm`, `volume_flight_<i>.bcm`, `<mover>.bcm` | Partitions static triangles into multi-chunk `BCM8` collision models with exact content masks (`CONTENTS_SOLID`, player/monster/shot clip), builds upward-normal floor collision for Object Mode snapping, and supplies solid-pusher clip hulls for `func/mover` doors, elevators, and rotating machinery. |
| **Monster Navigation (`idAAS2File`) & Blocking Boxes** | `<leaf>.baas_monster48`, `<leaf>.baas_monster96`, `<leaf>.baas_monster128` | Voxelizes walkable surfaces, ramps, steps, headroom clearances, and doorway boundary strips across all three monster hull widths (`48`, `96`, and `128` units) with directed walk reachabilities across connected room portals. Placed Snapmap+ **AI Navigation Blocking Boxes** carve and bridge these custom module navmeshes at Play start identically to stock rooms! |
| **Acoustics & Sound Portals (`'SND'` v11 `.sbsp`)** | `<leaf>.sbsp`, `sounds/*.bnk`, `sounds/*.decl` | Builds or structural-validates a binary `'SND'` v11 Sound BSP tree mapping 3D areas, signed portal windings, and door occlusion slots so Wwise speakers, reverb buses (`audio.set_area_environment`), and `world.door` `portal_sound_door` openness work natively. |
| **Lighting, Probes, Virtual Textures & Skyboxes** | `<leaf>.ambientsh`, `lightprobes/*_compressed.bimage`, `virtual-textures/*.mega2`, `materials/*/sky.decl` | Validates the `0x21155702` KD-tree and 3-band half-float spherical-harmonics samples in `.ambientsh`, pairs `light/probe` module entities with `128x128` 7-mip `BC6H` cubemaps for metallic PBR specular reflections, packs multi-layer PBR textures into per-module `.mega2` squares, and renders parallax-free cubemaps on `type sky` surfaces. |

<figure class="guide-shot">
  <img src="/images/modding-modules-d3dm1-play.jpg" alt="Cross-game DOOM 3 level D3DM1 running inside DOOM 2016 SnapMap Play with layered PBR textures, dynamic lights, machinery, and demons in combat" loading="lazy">
  <figcaption><strong>D3DM1</strong> ported into DOOM 2016 SnapMap: multi-room Sound BSP, 3-hull monster AAS navigation, <code>BC6H</code> reflection probes, layered PBR virtual textures, <code>world.door</code> / <code>world.rotator</code> movers, and demons fighting live.</figcaption>
</figure>

<div class="guide-callout is-warn">
  <p><strong>Restart DOOM if you edit an already-loaded module's portal count or geometry layout:</strong> DOOM caches loaded <code>idDeclSnapModule</code> geometry and portal slot layouts in memory once Blueprint Mode or Play touches a module. After changing a module's doorway count or binary hull layout, restart DOOM (and re-save any module prefab built from the older doorway count) so all five module files load together from the new build.</p>
</div>

---

## Interactive Worlds with `require("world")`

A mapper can place **multiple copies** of your custom room in the same Blueprint layout, rotate any copy by `0`, `90`, `180`, or `270` degrees, and **mirror** it with <kbd>F</kbd> (orientations `0..7`). Hard-coding global `{ x, y, z }` coordinates in a map-wide script would break as soon as a room is moved, rotated, mirrored, or placed twice.

Define positions in the room's local coordinates. `world.register_module` creates a controller for each copy. Use `room.state` for each lift, door or timer so one copy cannot operate the other.

### Per-Module Script Ownership (`owns`) & Room Lifecycle

Put `api = 1` and `owns("map-modules/modern")` at the start of `scripts/modern.lua`. The owner selects the entry for that room. The separate `world.register_module("modern", ...)` call installs callbacks for each placement at runtime. Keep the literal owner even if you later move registration into a helper.

```lua scripts/modern.lua
api = 1
owns("map-modules/modern")

local world = require("world")

world.register_module("modern", {
  zones = {
    upper_deck = { mins = { -1280, -1280, 180 }, maxs = { -256, 256, 512 } },
  },

  on_ready = function(room)
    -- Solid-pusher queued elevator between floor (z = 0) and catwalk (z = 192)
    room.state.lift = world.elevator(room, {
      id = "lift",
      entity = "service_lift",
      speed = 120,
      accel = 0.2,
      decel = 0.2,
      stops = {
        { -640, -640, 0 },
        { -640, -640, 192 },
      },
      sound_start = "lift_start",
      sound_loop  = "lift_loop",
      sound_stop  = "lift_stop",
    })

    -- Authoritative Use call button at the lower landing
    room.state.call_btn = world.interactable(room, {
      id = "lift_button",
      at = { -512, -640, 48 },
      reach = 96,
      cooldown = 1.0,
      prompt = "Press Use to call lift",
      on_use = function(r, ply)
        if r.state.lift then r.state.lift:next() end
      end,
    })

    -- Trajectory-swept jump pad up to the opposite gallery
    world.jump_pad(room, {
      id = "gallery_pad",
      center = { 640, -640, 16 },
      half_extents = { 64, 64, 32 },
      target = { 640, 640, 224 },
      flight_time = 0.85,
      cooldown = 0.35,
      launch_fx = "pad_burst",
      launch_sound = "pad_launch",
    })

    -- Hull-checked teleporter pad (supports cross-module destinations too)
    world.teleporter(room, {
      id = "emergency_return",
      center = { 640, 640, 208 },
      half_extents = { 56, 56, 40 },
      destination = {
        module = "modern",
        instance = room.index,
        anchor = { 0, 0, 16 },
        yaw = 180,
      },
      departure_fx = "tele_out",
      arrival_fx = "tele_in",
    })
  end,

  on_first_enter = function(room, ply)
    -- Automatically bring the lift to floor 1 when the first player enters
    if room.state.lift then room.state.lift:go(1) end
  end,
})
```

Test two copies, with the second rotated or mirrored. Enter the first room and verify that only its lift moves. Repeat in the other copy. End Play and start again to check that the lifts reset and each trigger fires once. Remove the last copy, review **Map > Installed Mods**, and confirm that this room's script is gone.

### Room Frame Transforms, Entity Lookup & Lockdown Methods

Inside any `world.register_module(name, spec)` callback (`on_ready`, `on_enter`, `on_first_enter`, `on_exit`, `on_empty`, `on_tick`, `on_lockdown`, `on_present`, `on_remove`), the `room` handle carries its zero-based placement `room.index`, `room.origin`, `room.rotation` (`0..7`), `room.yaw`, `room.mirrored` (`true` for orientations `4..7`), `room.basis`, `room.local_min` / `local_max`, `room.world_min` / `world_max`, and isolated per-instance `room.state` table:

| Method / Call | Realm | What It Does |
|---|---|---|
| `world.modules([name])` | `shared` | Lists active placements in build order (pass `"modern"`, `"map-modules/modern"`, a full `maps/modules/...decl` path, or omit `name` for every module in the map). Note: Lua tables are 1-indexed, while `room.index` is DOOM's zero-based placement index. |
| `room:point(local_pos)` | `shared` | Transforms a module-local `{ x, y, z }` point into world space across rotation, translation, and mirror reflection. |
| `room:local_point(world_pos)` | `shared` | Inverse-transforms a world `{ x, y, z }` point back into the module's unrotated local coordinates. |
| `room:dir(local_vec)` | `shared` | Rotates and mirrors a local direction or impulse vector without adding `room.origin`. |
| `room:angles(local_ang)` | `shared` | Transforms local `{ pitch, yaw, roll }` into a proper right-handed engine frame (automatically reflecting yaw/roll sign when `room.mirrored` is `true`), returning `angles, is_mirrored`. |
| `room:box(lo, hi)` | `shared` | Transforms a local box into world space, returning `world_min, world_max, world_center, half_extents`. |
| `room:contains(world_pos [, zone])` | `shared` | Tests whether a world point sits inside the room (using `spec.cells` when provided for L-shaped/irregular rooms, or `local_min..local_max`), or inside a named `spec.zones[zone]` sub-box. |
| `room:entities([filter])` | `server` | Returns all live entities spawned by this specific placement (`snapmap.module_entities(room.index, filter)`), filtered by optional `name`, `class`, `def`, or `id`. Retired handles never alias recycled entity numbers. |
| `room:entity(id_or_name)` | `server` | Resolves exactly one live entity owned by this room placement (returns `nil, "missing"` or `nil, "ambiguous"` otherwise). |
| `room:lockdown(locked [, reason])` | `server` | Locks and closes (or unlocks) every `world.door` attached to `room`, fires `spec.on_lockdown(room, locked, reason)`, and replicates `room.locked` to co-op clients. |

### Built-In World Mechanism, Volume & Ambience Constructors

Every constructor below accepts `(room, spec)` to operate in **room-local coordinates** (resolving string `entity = "door_leaf"` names strictly inside `room:entity(...)` and cleaning up automatically if `room` unregisters or Play ends) or `(nil, spec)` to operate in **global map coordinates**. Every returned feature handle supports `:state()`, `:is_enabled()`, `:set_enabled(bool)`, and `:remove()`:

| Constructor | Key `spec` Fields | Extra Handle Methods & Runtime Behavior |
|---|---|---|
| **`world.mover(room, spec)`** | `entity`, `stops` (or `path`), `speed` or `duration`, `accel`, `decel`, `loop`, `ping_pong`, `blocked` (`"stop"` or `"reverse"`), `auto_start`, `sound_start`, `sound_loop`, `sound_stop`, `on_arrive`, `on_blocked` | `:go(stop_index)`, `:next()`, `:start()`, `:stop()`, `:reverse()`, `:current_stop()`. Drives a solid-pusher `func/mover` (`noPush = false`, `synchronized = true` in co-op) so riders are carried smoothly by DOOM's physics engine; verifies actual pose arrival and pusher obstruction rather than trusting elapsed timers. |
| **`world.elevator(room, spec)`** | Same as `world.mover`, plus `queue_limit` and `start` (initial 1-based stop) | `:go(stop_index)`, `:next()`, `:stop()`, `:current_stop()`. Queues distinct floor calls while moving instead of interrupting mid-shaft travel, and stops safely on obstruction by default. |
| **`world.door(room, spec)`** | `entity` or two `leaves` (`{ "left_leaf", "right_leaf" }`), `open_offset` or `open_angles` (or explicit `closed` / `open` poses), `auto_open_radius`, `hold_time`, `locked`, `portal_sound_door`, `sound_start`, `sound_loop`, `sound_stop` | `:open()`, `:close()`, `:toggle()`, `:set_locked(bool)`. Automatically mirrors the second leaf's `open_offset` / `open_angles`, reverses on obstruction (`blocked = "reverse"`), responds to `room:lockdown(...)`, and updates acoustic occlusion openness on `portal_sound_door`. |
| **`world.rotator(room, spec)`** | `entity`, `axis` (default `{ 0, 0, 1 }`), `deg_per_sec` (default `90`), `angles` (optional target degrees or Euler pose), `duration`, `loop`, `auto_start`, `sound_loop` | `:start()`, `:stop()`. Composes segmented native `rotateToShortest` steps so arbitrary 3D spin axes cross 360-degree boundaries smoothly without Euler gimbal flips, reversing handedness automatically in mirrored rooms. |
| **`world.hazard_volume(room, spec)`** | `mins`/`maxs` or `center`/`half_extents`, `damage` (default `10`), `interval` (default `1.0` s), `grace` (default `0`), `actors` (`"players"`, `"ai"`, or `"all"`), `archetype`, `damage_decl`, `knockback`, `fx`, `sound` | `:contains(world_pos)`. Applies periodic damage and optional room-oriented knockback impulses to matching live actors inside the local volume. |
| **`world.jump_pad(room, spec)`** | `mins`/`maxs` or `center`/`half_extents`, `target` + `flight_time` (default `1.0` s) or explicit `velocity`, `gravity`, `cooldown`, `actors`, `launch_fx`, `launch_sound`, `on_launch` | `:contains(world_pos)`. Solves the ballistic launch velocity under current player/map gravity, sweeps the actor's collision hull along the launch arc via `physics.trace_box` to refuse blocked trajectories, and catches fast actors that cross thin pads between ticks. |
| **`world.teleporter(room, spec)`** | `mins`/`maxs` or `center`/`half_extents`, `destination` (world point, `fn(room, actor, self)`, or `{ module = "...", instance = 0, anchor = {...}, yaw = 90 }`), `momentum` (`"rotate"`, `"preserve"`, or `"clear"`), `cooldown`, `departure_fx`, `arrival_fx`, `departure_sound`, `arrival_sound`, `on_travel`, `on_blocked` | `:contains(world_pos)`. Connects rooms—including **disconnected 0-portal standalone worlds**—using `physics.try_travel` hull sweeps, rotates velocity and view angles cleanly between source and destination room frames, and arms an arrival pad exit guard so two-way teleporters never ping-pong infinitely. |
| **`world.interactable(room, spec)`** | `entity` or `at`, `reach` (default `96` units), `los` (line-of-sight trace), `hold_time`, `cooldown`, `team`, `locked`, `prompt`, `signal`, `input`, `on_use(room, ply, self)` | `:set_locked(bool)`. Reads each player's authoritative `USE` command on the host (`on.before_player_input`), paints the local `prompt` caption when in range, and fires SnapMap entity signals/inputs or `on_use` without trusting client range spoofing. |
| **`world.ambience(room, spec)`** | `mins`/`maxs` or `center`/`half_extents` (defaults to full room bounds), `environment_area`, `lights` (array of local light names/handles), `color`, `intensity`, `fade`, `flicker`, `frequency`, `reverb` (bus name or `{ bus = ..., dry = ..., aux = ... }`), `at` | Smoothly fades or flickers module lights, binds a room-scoped `render.environment_area`, and assigns the local Sound BSP area's Wwise reverb bus (`audio.sound_area` + `audio.set_area_environment`), restoring original light states and audio buses automatically when disabled or unloaded. |

### Co-op Synchronization & Low-Level Placed-Module Engine Calls

`require("world")` handles 4-player co-op split realms automatically:

- **Host authority, client presentation:** The host simulates mover motion, proximity doors, `USE` hold timers, hazards, jump pads, and `physics.try_travel` teleports, while replicating compact feature state (`net.set_var` under `world.<index>.<id>`) and one-shot 3D audio cues (`net.send`) to remote clients. Give every feature a stable `id = "..."` in `on_ready` (which runs in `shared` realm on both host and clients) so late-joining peers bind the exact replicated channel and start looping mover audio, sound-portal openness, and `ambience` reverb immediately without replaying one-shot arrival triggers.
- **Direct Engine API primitives:** When building custom world tooling below `require("world")`, you can call the underlying C primitives directly—`snapmap.modules([decl_name])`, `snapmap.module_entities(index [, filter])`, `on.modules_ready(key, fn)`, `on.modules_end(key, fn)`, `physics.try_travel(actor, pos [, opts])`, `physics.mover_info(entity)`, and `audio.sound_area(pos)`—all documented in full on [Page 6: Lua Engine API & Domain Kits](/guides/modding/api).

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-prev" href="/guides/modding/demons">
    <span class="pager-dir">Previous Page</span>
    <span class="pager-title">3. Custom Demons &amp; the Enemy SDK</span>
  </a>
  <a class="is-next" href="/guides/modding/converters-and-graphics">
    <span class="pager-dir">Next Page</span>
    <span class="pager-title">5. Asset Converters, Archetypes &amp; Graphics SDK</span>
  </a>
</nav>
