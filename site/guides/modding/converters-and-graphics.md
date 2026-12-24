---
layout: guide
current: modding-guide
title: Asset Converters, Archetypes & Graphics SDK
description: Complete on-site reference for Studio asset exports, all 17 snapmap-converters tools, Level 1-2 entity archetypes, custom logic nodes, editor JSON schemas, and the Graphics SDK.
---

# Asset Converters, Archetypes & Graphics SDK

This reference covers every file format, declaration archetype, shader keyword, and editor schema used to bring custom artwork and objects into a Snapmap+ mod. If you are creating your first mod folder under `%LOCALAPPDATA%\snapmap-plus\mods\`, start with [Getting Started with Modding](/guides/modding) for the folder layout and publishing workflow, or visit the [Guide to Snapmap+](/guides/player) for Studio basics.

<div class="guide-cards">
  <div class="guide-card">
    <span class="guide-level-pill is-lvl1">Assets &amp; Binary Files</span>
    <h4>Studio Exports &amp; Converters</h4>
    <p>Export stock DOOM models, textures, sounds, and level cutouts from Studio, or cook external Blender, image, and WAV files into engine binaries with the 17 offline Python converters.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl1">Level 1-2 Declarations</span>
    <h4>Entity, Logic &amp; Speech Archetypes</h4>
    <p>Compile props, lights, swimmable water volumes, pickups, doors, hazards, wired SnapMap logic nodes, and baked speech lines from concise plain-text <code>.decl</code> files.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl1">Shaders &amp; VFX</span>
    <h4>Graphics SDK</h4>
    <p>Author layered skinned surfaces, lit or explosion particles, heat distortion, ribbons, runtime-recolourable armor, sky windows, multi-stage effects, environments, and gore wounds.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl1">Toybox &amp; Inspector</span>
    <h4>Editor JSON Schemas</h4>
    <p>Organize Toybox tabs and tiles, add enum variant switches to Object Properties, register Blocking Volume skyboxes, customize property sheets, and author language-free string tables in <code>editor/strings.json</code>.</p>
  </div>
</div>

---

## Exporting Assets from Studio & Converting External Files

You can pull reference meshes, animations, PBR texture sets, audio, and world cutouts straight out of your installed DOOM archives from Snapmap+ Studio, edit them in external tools such as Blender, Krita, or Audacity, and cook finished assets back into your mod folder with `snapmap-converters`.

### Exporting from Snapmap+ Studio

Studio provides two built-in export surfaces: **Assets > Export** (supporting single-asset export and sliced folder-batch export across both `SnapMap` and `Campaign` archives) and the interactive **3D World Explorer** opened via **Assets > Brush models > Explore** on any campaign `_world.bmodel`.

| Studio Surface | Export Format | Scale & Contents | Typical Use |
|---|---|---|---|
| **Assets > Export** (3D Models, MD6, Animations, Modules, Clip Models) | `.glb` (glTF 2.0 binary) | Real-world glTF meters (`1 DOOM unit = 0.01905 m`, `52.4934` DOOM units per meter), tagged with `extras.doomUnits = "meters"` metadata so Blender round-trips stay 1:1. Carries surfaces, UVs, skeletons, 4-bone skin weights, attach tags, morph targets, and animation tracks. | Rigging, animation editing, and scale-accurate modeling in Blender or other glTF 2.0 editors. |
| **Assets > Export** (3D Models & Modules) | `.obj` + `.mtl` | Native DOOM game units (`1.0`). Writes an `exported by SnapMap+ from DOOM (2016)` header, `usemtl` material paths, and companion texture files in a dedicated folder. | Static prop kitbashing, UV inspection, and direct round-trips into `bmodel.py`. |
| **Assets > Export** (Images, Materials, Decals, Icons, Fonts, Lights) | `.png` or PBR channel folder | Decodes `.bimage` mip 0 to RGBA PNG, or exports a material's full PBR channel set in order (`albedo`, `normal`, `specular`, `smoothness`, `emissive`, `alpha`), including virtual-texture atlas decoding up to 16384 px. | Repainting textures, inspecting normal/specular packing, or building custom material sets. |
| **Assets > Export** (Audio) | `.wav` (`wav` / `wav_all`) or raw `.wem` | Decodes Wwise sound event media variants to uncompressed 16-bit PCM `.wav` at their native sample rate and channel count, or saves raw `.wem` bytes. | Audio reference, remixing sound effects for `audio.play_wav`, or custom Wwise bank work. |
| **Assets > Export** (Gameplay & Logic / Any Stage) | `.decl` or `raw` | UTF-8 declaration text (BOM stripped), or exact patched archive bytes written under canonical relative paths. | Studying stock DOOM `entityDef`, weapon, FX, or AI declarations before writing `native/` edits or archetypes. |
| **3D World Explorer** (**Assets > Brush models > Explore**) | **Place in map**, **Save to mod**, **Create Toybox entry**, `.bmodel`, `.glb`, or `.obj` | Press <kbd>Tab</kbd> to fly, <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> for Object, Surface, or Triangle selection, and <kbd>X</kbd> for **Inspect**. Repairs narrow seam gaps, generates `Box`, `Convex hull`, `Exact mesh` (`collision/*.bcm`), or `None` collision, and saves directly into a local mod (default `Extracted Assets`). | Cutting architectural pieces or campaign set-dressing props out of level geometry without leaving Studio. |

### Installing & Running `snapmap-converters`

The 17 standalone Python converters turn models, room geometry, images and sound into game files. Pick one from the table below or download the bundle. Keep the converters and your original assets outside the mod folder.

- **Download all 17 tools at once:** [All 17 Converters Bundle (`doom2016-community-converters.zip`)](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-community-converters.zip)
- **Verify archive integrity:** [SHA-256 Checksums (`SHA256SUMS.txt`)](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/SHA256SUMS.txt)

Install 64-bit Python 3.12, then install all model, animation, and image dependencies once in PowerShell:

```powershell
py -3.12 -m pip install numpy assimp-py==1.2.0 Pillow
```

Extract the bundle, then unpack the individual ZIPs you need. Run the commands in PowerShell where the script and its inputs are available. Try `py -3.12 module.py --help` or substitute another tool name. Give each converter a destination. Add `--dry-run` to preview the paths and see which files already exist. Check those files before using `--force`.

### Complete 17-Converter Reference

| Tool & Direct Download | Accepted Inputs | Mod Output Folders & Files | Key Options & Notes |
|---|---|---|---|
| `bmodel.py`<br>[`doom2016-bmodel.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-bmodel.zip) | `.obj`, binary `.fbx`, `.glb`, `.gltf` | `meshes/<name>.bmodel` | Static prop geometry (up to 65,535 split vertices per draw). Options: `--name`, `--material`, `--slot "Slot=path"`, `--scale`, `--mod`, `--force`. |
| `md6.py`<br>[`doom2016-md6.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-md6.zip) | Rigged `.fbx`, `.glb`, `.gltf`, or rigid `.obj` | `meshes/<name>.bmd6model`<br>`meshes/<name>.bmd6skl`<br>`meshes/<name>.md6.decl` | Skinned character, weapon, or articulated prop (up to 248 joints, 4 weights/vertex). Options: `--clip alias=stem` (repeatable), `--limit-weights`, `--material`, `--slot`, `--scale`, `--mod`. |
| `animation.py`<br>[`doom2016-animation.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-animation.zip) | Baked `.fbx`, `.glb`, `.gltf` action, or sampled `.json` | `animations/<name>.bmd6anim` | Cooks one R1 skeletal action (2 to 4,096 frames, 1 to 240 fps, default 30 fps) or JSON pose tracks (`mp_male` / `tp_body` profiles or custom rig). Options: `--action`, `--rig`, `--skeleton`, `--fps`, `--start`, `--end`, `--scale`, `--mod`. |
| `rebind.py`<br>[`doom2016-rebind.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-rebind.zip) | Cooked inline `.bmodel` (v`0x1B`) | Console listing, or `meshes/<name>.bmodel` | With no flags, prints exact embedded surface material names. Pass repeatable `--replace old=new` (and `--mod` for mod-local `materials/...`) to rewrite material paths cleanly. |
| `breakable.py`<br>[`doom2016-breakable.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-breakable.zip) | Pre-fractured `.obj`, `.fbx`, `.glb`, `.gltf` (up to 255 closed mesh objects) | `meshes/<name>.dmodel`<br>`decls/breakable/<name>.decl` | Discrete destructible piece model with per-piece convex collision hulls. Options: `--material`, `--slot`, `--collision-material` (default `textures/common/collision/collision_metal`), `--scale`, `--mod`. |
| `particle.py`<br>[`doom2016-particle.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-particle.zip) | Low-poly `.obj`, `.fbx`, `.glb`, `.gltf` | `meshes/<name>.pmodel` | Static mesh particle geometry within DOOM's 34-quad (136-vertex) budget (never decimates silently). Options: `--name`, `--scale`. |
| `collision.py`<br>[`doom2016-collision.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-collision.zip) | Capsule or sphere JSON, or scene geometry | `collision/<name>.bcm` for one shape. Room solids and floor support under `map-modules/<id>/`. | Use `--room hall` with a mod root, or `--module hall` with a `map-modules/` destination. Repeat `--flight` for flight volumes. |
| `module.py`<br>[`doom2016-module.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-module.zip) | OBJ, FBX, GLB, glTF or inline BMODEL | `map-modules/<id>.decl`, `decls/snapmoduleinfo/<id>.decl`, palette model, outlines and Play files | Pass the mod root with `--name hall`. Check the cooked pair with `--validate`. |
| `nav.py`<br>[`doom2016-nav.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-nav.zip) | Room geometry or BCM8 collision | `map-modules/<id>/<id>.baas_monster48`, `96` and `128` | Use `--room hall` and match the room's doorway and coordinate settings. |
| `sbsp.py`<br>[`doom2016-sbsp.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-sbsp.zip) | Room geometry, BCM8 collision or sound zones | `map-modules/<id>/<id>.sbsp` | Use `--room hall` for a sound BSP. Use `--zones` to describe separate spaces and their acoustic connections. |
| `texture.py`<br>[`doom2016-texture.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-texture.zip) | 8-bit `.png`, `.tga`, `.bmp`, `.jpg`, `.webp`, `.tif`, `.dds` | `images/<name>.bimage`<br>Optional `materials/<name>.decl` | Cooks BIM v7 2D textures with mipmaps. Options: `--format bc1|bc3|bc7|rgba8` (default `bc3`), `--single` (no mips), `--material` (unlit `textureonly`), or `--emissive N` (`basicemissive`). |
| `material.py`<br>[`doom2016-material.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-material.zip) | Albedo image + optional normal, specular/metallic, smoothness/roughness, or ORM maps | `images/<name>_albedo.bimage`<br>`images/<name>_normal.bimage`<br>`images/<name>_specular.bimage`<br>`images/<name>_smoothness.bimage`<br>`materials/<name>.decl` | Builds a lit static prop material (`outsidenonvmtr`, alpha cutout `< 0.3`). Options: `--normal`, `--flip-green` (use for positive-up / Studio OBJ normals), `--specular`, `--metallic`, `--smoothness`, `--roughness`, `--orm` (G=roughness, B=metalness), `--surface` (default `surftype_metal`), `--format bc3|rgba8`. |
| `vmtr.py`<br>[`doom2016-vmtr.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-vmtr.zip) | `<DOOM>\virtualtextures` path + stock material name | Four `images/<name>_<role>.bimage` maps + `materials/<name>.decl` | Decodes a retail 3-plane virtual-texture surface into loose maps (up to 8192 px/edge) when you want an independent editable copy. Options: `--name`, `--mip N` (`1` halves, `2` quarters), `--surface`, `--format bc3|rgba8`. |
| `cubemap.py`<br>[`doom2016-cubemap.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-cubemap.zip) | Folder with 6 square power-of-two faces (`px`, `nx`, `py`, `ny`, `pz`, `nz`) | `images/<name>.bimage`<br>Optional `materials/<name>.decl` | Packs a 6-face BC3 cube `.bimage` down to 4x4 mips. Add `--sky` to emit a ready-to-use `type sky` material declaration. |
| `decal.py`<br>[`doom2016-decal.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-decal.zip) | Straight-alpha diffuse image + optional normal & specular | `atlases/decals/decals/<name>.bimage`<br>`images/decals/<name>.bimage`<br>`materials/decals/<name>.decl` | Cooks BC7 projected decal atlas, companion `.bimage` dependencies (`_n`, `_s` for normal/specular), and decal material. Keep all three output folders together. |
| `icon.py`<br>[`doom2016-icon.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-icon.zip) | Transparent 8-bit image (`.png`, `.tga`, `.webp`) | `images/icons/<name>.bimage`<br>`materials/icons/<name>.decl` | Trims transparent margins, centers art at 92% of a single-level 256x256 BC3 canvas, and writes a `guiblend` material (`materials/icons/<name>`). Options: `--fraction 0..1` (`0.74` suits crisp white symbols), `--canvas` (skip crop on pre-framed 256x256 art). |
| `wem.py`<br>[`doom2016-wem.zip`](https://raw.githubusercontent.com/doom-snapmap/snapmap-converters/downloads/doom2016-wem.zip) | Uncompressed signed 16-bit PCM `.wav` (1, 2, 3, 4, or 6 channels) | `<out>/<name>.wem` | Encodes Wwise IMA ADPCM `.wem` media for external `.bnk` soundbank builds. Keep loose `.wem` files outside your mod folder; for direct script playback without banks, keep `.wav` files in `audio/` or `sounds/`. |

### Common CLI Workflow Examples

Give your mod a `mod.json` listing and press **Refresh** once to establish its identity. In these examples, `$mod` is that folder. The `Screen` and `Frame` slots must exist in the model. Run the rebind step only when the listing shows a material you want to replace.

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\arena-pack"

# 1. Cook a lit PBR static material and a multi-slot static prop mesh
py -3.12 material.py panel_albedo.png $mod --name props/panel --normal panel_n.png --orm panel_orm.png
py -3.12 bmodel.py panel.glb $mod --name props/panel --slot "Screen=materials/props/panel" --slot "Frame=models/mapobjects/prop/arcademachine"

# 2. Inspect or rebind embedded material paths inside an existing .bmodel
py -3.12 rebind.py "$mod\meshes\props\panel.bmodel"
py -3.12 rebind.py "$mod\meshes\props\panel.bmodel" $mod --name props/panel_alt --replace "models/mapobjects/prop/arcademachine=materials/props/panel"

# 3. Cook an unlit or emissive sign texture and a 256x256 Toybox icon
py -3.12 texture.py neon_sign.png $mod --name props/neon_sign --emissive 2.5
py -3.12 icon.py panel_icon.png $mod --name panel

# 4. Cook a rigged MD6 character/prop and bake a skeletal animation clip against its cooked skeleton
py -3.12 md6.py turret.glb $mod --name actors/turret --material materials/turret/body --clip fire=turret/fire --limit-weights
py -3.12 animation.py turret.glb $mod --name turret/fire --action "Fire" --rig actors/turret --skeleton "$mod\meshes\actors\turret.bmd6skl"
```

<div class="guide-callout is-tip">
  <p><strong>Blender scale, rigging, and mod-salt tips:</strong></p>
  <p><strong>1. Real-world meter scale, <code>doomUnits</code> metadata &amp; <code>--scale</code>:</strong> Studio exports <code>.glb</code> models at real-world meter scale (<code>0.01905</code> meters per DOOM unit, or <code>52.4934</code> DOOM units per meter; exact <code>52.4934383</code>) and writes <code>extras.doomUnits = "meters"</code> on the exported nodes. Because <code>md6.py</code>, <code>bmodel.py</code>, and <code>animation.py</code> scale meters by <code>52.4934383</code> by default (and honor FBX centimeter <code>UnitScaleFactor</code> metadata automatically), the round-trip <strong>Studio <code>.glb</code> &rarr; Blender &rarr; <code>.glb</code> or <code>.fbx</code> &rarr; converter</strong> lands at exact <code>1:1</code> scale with no double-scaling. Older game-unit Studio GLBs (lacking <code>doomUnits: "meters"</code>) and unmodified Studio <code>.obj</code> exports auto-detect <code>1.0</code>; pass <code>--scale 1</code> whenever you import raw DOOM-unit meshes built or re-exported without Studio's metadata.</p>
  <p><strong>2. Duplicate-joint handling &amp; Blender Armature exports:</strong> Every actual bone in your armature must have a unique case-insensitive name (up to 248 joints including <code>origin</code>, and up to 4 weights per vertex or <code>--limit-weights</code>). When a Blender export contains scene mesh objects or helpers that share a bone's name, <code>md6.py</code> and <code>animation.py</code> automatically disambiguate joints using glTF <code>skins[].joints</code> paths, FBX <code>LimbNode</code>/<code>Cluster</code> joint tables, non-mesh filtering, and target <code>--skeleton</code> parent matching, raising a duplicate-joint error only if two real armature joints collide. Unweighted leaf helper bones such as Blender's <code>_end</code> tip bones are skipped automatically (disabling <strong>Add Leaf Bones</strong> in Blender's FBX exporter still keeps hierarchies cleaner).</p>
  <p><strong>3. Mod salt and <code>.tga</code> vs. <code>.bimage</code> names:</strong> Always press <strong>Refresh</strong> in Studio's <strong>Mods</strong> tab once after creating <code>mod.json</code> so Snapmap+ writes <code>snapmap-plus.salt</code>, then pass <code>$mod</code> (or <code>--mod $mod</code> when staging to <code>out/</code>) so private <code>materials/...</code> references embed the matching <code>mods/&lt;salt&gt;/...</code> prefix. In material declarations, texture paths always end in <code>.tga</code> (for example <code>images/props/panel.tga</code>) while the cooked file on disk stays <code>images/props/panel.bimage</code>.</p>
</div>

The rebind command leaves the original in place. To try the copy, set the prop's `model` to `"meshes/props/panel_alt.bmodel"`.

For a rig, check the ordered joint list for `head_joint` and attachment names. Copy the exported action name exactly into `--action`, including spaces and case. Here `Fire` becomes `animations/turret/fire.bmd6anim` on disk. Inside a weapon clip write `animations/turret/fire.md6anim`.

Use the **output** frame count and rate for `at` cues. The file clock can be in ticks per second. Evenly spaced keys can suggest a source frame rate, while sparse or uneven keys may leave it unknown. For example, sampling a 40 fps take at `--fps 60` puts the same pose at a different frame number.

### Building a room from scene geometry

For a complete room, start with `module.py`. This example uses a Z-up mesh already measured in DOOM units. Leave out `--z-up --scale 1` for a Y-up source in meters. Point faces toward playable space and keep the same origin, scale and doorway options on every pass.

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\arena-pack"
py module.py room.obj $mod --name hall --z-up --scale 1
py module.py --validate $mod --name hall
```

The converter writes a raw module, its Blueprint card and the supporting files. Keep them together. An unbuilt [`type module` source](/guides/modding/modules-and-worlds#authoring-modules-with-type-module) takes a different route through **Refresh**.

For a single rail or other solid object, `py collision.py rail.obj $mod --name rail --z-up --scale 1` gives you `collision/rail.bcm`. To build **individual room components**, run only the commands you need in a separate staging folder. The full converter already creates these files.

```powershell
$stage = ".\room-check"
py collision.py room.obj $stage --room hall --z-up --scale 1
py nav.py room.obj $stage --room hall --z-up --scale 1
py sbsp.py room.obj $stage --room hall --z-up --scale 1
```

Inspect `room-check\map-modules\hall\`. The player hits `_combo/world.bcm`, placement uses `hall_floor_collision.bcm`, monsters navigate on the three `hall.baas_monster*` files and sound uses `hall.sbsp`. Compare those files with the render model before copying them into the matching mod folder.

If the full conversion changed the collision, use the finished `"$mod\map-modules\hall\_combo\world.bcm"` as input to `nav.py` and `sbsp.py` in place of `room.obj`. Omit the scale and axis options for that cooked input. For example, `module.py --sky` opens the roof. Rebuilding from the original mesh could put it back.

The original commands still work. Pass `"$stage\map-modules" --module hall` to `collision.py` and `"$stage\map-modules\hall" --name hall` to `nav.py` and `sbsp.py`. After assembly, run `py module.py --validate $mod --name hall` again. Check doorway joins in Blueprint and walk the room in Play.

### Gameplay requirements

If your mod needs specific console settings or commands while active, put them in `gameplay/requirements.json`. Include only settings you need. This example selects the DOOM hands model and logs when the mod activates and deactivates.

```json gameplay/requirements.json
{
  "cvars": { "g_weaponDoomMPUseDoomHands": "1" },
  "commands": {
    "activate": ["echo enter"],
    "deactivate": ["echo leave"]
  }
}
```

The builder handles campaign resource settings automatically. Keep `mod.json` for the listing and identity. Old inline requirements still work. Define a given variable or activation list in one place. If the pack is purely a gameplay rule with nothing to place, choose **Apply to map** in its **Overview**.

---

## Entity, Logic Node & Speech Archetypes Reference

Plain-text `.decl` files in `entities/`, `audio/`, and `sounds/` whose first key is `type <archetype>` compile directly into DOOM 2016 `entityDef`s, SnapMap Toybox rows (`snapEditorEntityDef`), string table entries, and cached PCM audio when you press **Refresh**.

### Level 1 World Tile Archetypes (`entities/*.decl`)

Every Level 1 world archetype in `entities/<name>.decl` inherits a stock SnapMap parent, maps concise fields onto DOOM's nested `edit` hierarchy, and generates a ready-to-place Toybox tile automatically (`toybox` defaults to `yes` on all 8 placeable archetypes, and `no` on `type entity`).

#### Shared Metadata Fields & Raw `edit { ... }` Escape Hatch

All 9 Level 1 archetypes accept these shared inheritance, Toybox metadata, and escape-hatch fields:

| Shared Field | Type | Default | What it does |
|---|---|---|---|
| `base` | decl path | Archetype parent | Overrides the stock `inherit` parent `entityDef` (for example `snapmaps/props/new/crate01`). |
| `name` (or `label`) | string | File leaf name | Sets the Toybox tile title (and `displayName` in game; on `pickup`, sets `spawnerEntityPair.displayName`; omitted on `type entity` in-world). Accepts literal text or a `#str_...` key. |
| `description` | string | `""` | Help text displayed beneath the tile title in the SnapMap Toybox. Written only to the Toybox tile. |
| `category` | string | Archetype default | Toybox category label or stock `#str_snapentity_category_...` tag. |
| `icon` | material path | Archetype icon | Toybox preview icon material (for example `materials/icons/panel`, without `.decl`). |
| `toybox` | `yes` / `no` | `yes` (`no` on `entity`) | Controls whether Snapmap+ registers a placeable Toybox tile automatically. Set `toybox no` when you prefer authoring a custom tile in `editor/*.json` or spawning via Lua. |
| `edit { ... }` | DOOM decl block | none | Raw DOOM declaration escape hatch (`key = value;` with semicolons). Deep-merges directly over the archetype's compiled `edit` tree for any advanced engine property. |

#### Archetype Summary & Per-Archetype Fields

| Archetype | Default `base` (`inherit`) | Engine `class` | Default Toybox Category |
|---|---|---|---|
| `type prop` | `snapmaps/props/new/barrel01` | `idProp_Coop` | `#str_snapentity_category_props` |
| `type light` | `snapmaps/light/user_dynamic_point` | `idSnapMapGameEntity_Light` | `#str_snapentity_category_fx` |
| `type trigger` | `snapmaps/triggers/box/box` | `idVolume_Trigger_Editable` | `#str_snapentity_category_volumes` |
| `type volume` | `snapmaps/volume/blocking` | `idVolume_Blocking` | `#str_snapentity_category_volumes` |
| `type pickup` | `snapmaps/pickups/coop_pickup_spawner_ammo_box` | `idSnapMapGameEntity_Spawner` | `#str_snapentity_category_pickups` |
| `type fx_emitter` | `func/fx` | `idEntityFx` | `#str_snapentity_category_fx` |
| `type door` | `snapmaps/doors/hell_door_hell_basic` | `idInteractable_Obstacle_SnapDoor` | `#str_snapentity_category_props` |
| `type hazard` | `snapmaps/hazards/invisible_hazard` | `idVolume_ToggleableDamageOverTime` | `#str_snapentity_category_fx` |
| `type entity` | `prop/static` | Inherited from `base` | `#str_snapentity_category_props` (`toybox` defaults to `no`) |

Vector fields (`scale`, `radius`, `bounds`) accept either a single positive number (applied uniformly to X, Y, Z) or `{ x, y, z }`. Color fields (`color` or `colour`) accept `{ r, g, b }` or `{ r, g, b, a }`. Boolean fields accept `yes`, `no`, `true`, `false`, `1`, or `0`.

| Archetype | Field | Value Type | Default | Compiled DOOM `edit` Target & Behavior |
|---|---|---|---|---|
| **`type prop`** | `model` | model path | inherited | `renderModelInfo.model` (include `.bmodel`, `.lwo`, or `.md6`). |
| | `material` | material path | none | `renderModelInfo.customMaterial` surface override (omit `.decl`). |
| | `scale` | number or `{ x, y, z }` | `1` | `renderModelInfo.scale` (positive). |
| | `collision` | bool | `true` | `isSolid`. |
| | `physics` | string | `"CLIPMODEL_AUTO"` | `clipModelInfo.type` (for example `"CLIPMODEL_AUTO"`, `"CLIPMODEL_BOX"`, `"CLIPMODEL_NONE"`). |
| | `health` | positive number | none | `health` (makes the prop damageable when positive). |
| | `fx` | fx path | none | `fxDecl` (`effects/<name>` or stock fx). |
| | `sound` | sound path | none | `soundShader` (`sounds/<name>` or stock `play_...` event). |
| **`type light`** | `color` / `colour` | `{ r, g, b [, a] }` | `{ 1, 1, 1, 1 }` | `lightColorParam.constantValue`. |
| | `intensity` | number (`>= 0`) | `1` | `lightIntensity`. |
| | `radius` | number or `{ x, y, z }` | `{ 256, 256, 256 }` | `lightRadius` in DOOM units (positive). |
| | `cast_shadows` / `shadows` | bool | `false` | `castShadows`. |
| | `material` | material path | none | `lightMaterial` projection texture. |
| | `light_type` | string | inherited | `lightType` (for example point vs. spot light enum). |
| | `start_on` | bool | `true` | `startOn`. |
| **`type trigger`** | `bounds` | number or `{ x, y, z }` | `{ 128, 128, 128 }` | Sets both `clipModelInfo.size` and `renderModelInfo.scale`. |
| | `filter` | string | inherited | `snapUserFilter` activation filter. |
| | `visible` | bool | `true` | `isVisible`. |
| | `message` | string | none | `useMessage.constantValue` prompt text. |
| | `model` | model path | inherited | `renderModelInfo.model`. |
| | `material` | material path | none | `renderModelInfo.customMaterial`. |
| | `sync` | bool | `true` | `syncActivation`. |
| **`type volume`** | `bounds` | number or `{ x, y, z }` | `{ 128, 128, 128 }` | Sets both `clipModelInfo.size` and `renderModelInfo.scale`. |
| | `water` | bool | `no` | When `yes`, sets `clipModelInfo.overrideClipMaterial = "surfaceonly/liquid"` and defaults `isSolid` to `false` (unless `solid` is set explicitly) for **zero-Lua swimmable water volumes**. |
| | `gravity` | number | none | `gravityScale` multiplier inside the volume (for example `0.35` for low-gravity moons or `1.8` for heavy gravity zones). |
| | `filter` | string | none | `snapUserFilter`. |
| | `material` | material path | none | `renderModelInfo.customMaterial` (pair with a translucent water or forcefield shader). |
| | `visible` | bool | `true` | `isVisible`. |
| | `solid` | bool | inherited (`false` if `water yes`) | `isSolid`. |
| | `navmesh` | bool | inherited | `affectsNavmesh`. |
| **`type pickup`** | `item` | `entityDef` path | none | `spawnerEntityPair.entityStatic` placed pickup entity. |
| | `drop_item` | `entityDef` path | none | `spawnerEntityPair.entityPinata` dropped pinata entity. |
| | `model` | model path | inherited | `renderModelInfo.model` preview mesh. |
| | `spawn_on_start` | bool | `true` | `spawnOnStart`. |
| | `respawn_time` | number (`>= 0`) | none | `respawnDelay` in seconds. |
| | `fx` / `sound` | decl path | none | `fxDecl` and `soundShader`. |
| **`type fx_emitter`** | `fx` | fx path | none | `fxEffect` (`effects/<name>` or stock fx played continuously or on signal). |
| | `start_on` | bool | `true` | `startOn`. |
| | `color` / `colour` | `{ r, g, b [, a] }` | none | `renderModelInfo.color` tint. |
| | `scale` | number or `{ x, y, z }` | none | `renderModelInfo.scale` (positive). |
| | `sound` | sound path | none | `soundShader`. |
| **`type door`** | `model` | model path | inherited | `renderModelInfo.model`. |
| | `animweb` | decl path | inherited | `interaction.animWebDecl`. |
| | `initial_state` | string | inherited | `interaction.initalState` starting animweb state. |
| | `locked` | bool | inherited | `startLocked`. |
| | `sound` | sound path | none | `soundShader`. |
| | `scale` | number or `{ x, y, z }` | none | `renderModelInfo.scale` (positive). |
| **`type hazard`** | `bounds` | number or `{ x, y, z }` | `{ 128, 128, 128 }` | Sets both `clipModelInfo.size` and `renderModelInfo.scale`. |
| | `damage` | damage decl path | inherited | `damageDecl` (`decls/damage/<name>` or stock damage decl). |
| | `damage_scale` | number (`>= 0`) | `10` | `damageScale` multiplier. |
| | `interval` | positive integer | `960` | `damageInterval` between ticks in milliseconds. |
| | `start_on` | bool | `true` | `startOn`. |
| | `fx` / `sound` | decl path | none | `fxDecl` and `soundShader`. |
| **`type entity`** | `model`, `material`, `health`, `fx`, `sound`, `scale` | same as `prop` | `toybox no` | Lightweight non-Toybox scaffold for script-spawned attachments, helpers, and animated sub-parts (`e:mirror_parent_looks(true)`). |

```decl
// entities/coolant_tank.decl: Zero-Lua swimmable low-gravity water volume
{
    type        volume
    name        "Coolant Pool"
    description "Swimmable low-gravity coolant basin."
    category    "Arena Volumes"
    icon        materials/icons/coolant_pool
    bounds      { 512, 512, 192 }
    water       yes
    gravity     0.45
    material    textures/liquids/water_murky_01
}
```

```decl
// entities/destructible_console.decl: Static prop with an edit { ... } escape hatch
{
    type        prop
    name        "UAC Terminal"
    description "Sparks when damaged."
    model       meshes/props/terminal.bmodel
    material    materials/props/terminal
    health      150
    fx          effects/console_sparks
    icon        materials/icons/terminal
    edit {
        dynamicObstacle = true;
        automapProperties = {
            showOnAutomap = false;
        }
    }
}
```

### Custom SnapMap Logic Nodes (`type logic_node`)

A file in `entities/<name>.decl` starting with `type logic_node` compiles into a native SnapMap logic object with real input pins, output pins, and a typed property schema. Placed custom logic nodes connect to stock SnapMap objects with green wires, expose typed controls automatically in Studio's **Entities > Properties** subtab, and can be driven directly from **Timeline** tracks.

#### `type logic_node` Top-Level & Property Fields

| Block / Key | Syntax | Notes |
|---|---|---|
| `label` (or `name`) | `label "Arena Gate"` | Display name in the Toybox and on placed wires. Defaults to the `.decl` filename stem. |
| `description` | `description "..."` | Toybox help text. Defaults to `"Custom logic node (<label>)."`. |
| `category` | `category "Arena Logic"` | Toybox category caption or `#str_...` tag. Defaults to `"Custom Logic"`. |
| `icon` | `icon materials/icons/gate` | Material path for the node's icon. Defaults to `textures/guis/snapmaps/entity_icons/logic/relay`. |
| `inputs { ... }` | `pin_id "Visible Label"` | Declares input pins (`letters`, `digits`, `_`). The label string is optional and defaults to `pin_id`. |
| `outputs { ... }` | `pin_id "Visible Label"` | Declares output pins (`letters`, `digits`, `_`) fired from Lua with `node:fire_output(pin_id, activator)`. |
| `properties { ... }` | `prop_id { type <kind> ... }` | Declares typed per-instance settings stored in `edit.sh_props.<prop_id>` and edited in **Entities > Properties**. |

Inside `properties { <prop_id> { ... } }`, both `[ ... ]` and `{ ... }` are accepted for list values (`options` and vector/color `default` values):

| Property `type` | Accepted Sub-fields | Default Value Format & Rules |
|---|---|---|
| `float` (or `number`) | `default`, `min`, `max`, `label`, `description` | Single number (`default 2.5 min 0 max 30`). Defaults to `0`. |
| `int` (or `integer`) | `default`, `min`, `max`, `label`, `description` | Whole number (`default 3 min 1 max 10`). Defaults to `0`. |
| `bool` (or `boolean`) | `default`, `label`, `description` | `true`, `false`, `yes`, `no`, `1`, or `0`. Defaults to `false`. |
| `string` | `default`, `label`, `description` | Quoted string or identifier (`default "wave_1"`). Defaults to `""`. |
| `enum` | `options`, `default`, `label`, `description` | Required `options [ "lock", "purge", "open" ]`; `default` must match an option (defaults to first option). |
| `vec3` | `default`, `label`, `description` | Three numbers (`default [ 0, 0, 128 ]` or `default { 0, 0, 128 }`). Defaults to `{ 0, 0, 0 }`. |
| `color` (or `colour`) | `default`, `label`, `description` | Three or four numbers in `0..1` (`default [ 1, 0.35, 0.1, 1 ]`; alpha defaults to `1`). |
| `decl` | `default`, `label`, `description` | Asset or declaration path string (`default "effects/gate_burst"`). Defaults to `""`. |

```decl
// entities/arena_gate.decl
{
    type        logic_node
    label       "Arena Gate Controller"
    description "Validates wave thresholds, plays a gate effect, and routes pass/fail wires."
    category    "Arena Logic"
    icon        materials/icons/arena_gate

    inputs {
        check   "Check Gate"
        reset   "Reset Gate"
    }

    outputs {
        opened  "On Gate Opened"
        denied  "On Gate Denied"
    }

    properties {
        hold_seconds { type float  label "Hold Seconds" default 2.5 min 0 max 60 }
        min_kills    { type int    label "Minimum Kills" default 5 min 0 max 100 }
        announce     { type bool   label "Play Voice" default true }
        gate_tag     { type string label "Gate Tag" default "north_gate" }
        mode         { type enum   label "Mode" options [ "score", "instant", "locked" ] default "score" }
        spawn_offset { type vec3   label "FX Offset" default [ 0, 0, 64 ] }
        pulse_color  { type color  label "Pulse Color" default [ 1, 0.4, 0.1, 1 ] }
        open_fx      { type decl   label "Open Effect" default "effects/gate_open" }
    }
}
```

Handle the node's pins in `scripts/arena_gate.lua` using `on.node_input` (where the node type matches its path under `entities/` without `.decl`):

```lua scripts/arena_gate.lua
api = 1
owns("entities/arena_gate")

on.node_input("arena_gate", "check", function(node, activator, props)
  local p = node:node_props()
  if p.mode == "locked" then
    node:fire_output("denied", activator)
    return
  end
  render.play_effect(p.open_fx, node:position() + physics.vec3(p.spawn_offset.x, p.spawn_offset.y, p.spawn_offset.z))
  node:fire_output("opened", activator)
end)
```

### Baked Speech & Plain Audio (`type speech` & `.wav`)

Place a `.decl` file starting with `type speech` inside `audio/` or `sounds/` (for example `audio/announcer/gate_open.decl`). When you press **Refresh**, Snapmap+ synthesizes the line once via Windows SAPI 5 into a cached 16-bit PCM `.wav` shipped inside your map's content slice, so players hear identical voice playback with zero runtime TTS latency.

| Field | Value Type | Default | Range & Notes |
|---|---|---|---|
| `type` | `speech` | required | Must be the first key in the declaration. |
| `text` | quoted string | required | The line spoken at **Refresh** time. |
| `voice` | string | system default | Optional installed SAPI 5 voice name substring (for example `"Zira"` or `"David"`). |
| `rate` | integer | `0` | Speech speed from `-10` (slowest) to `10` (fastest). |
| `pitch` | integer | `0` | Voice pitch offset from `-10` (lowest) to `10` (highest). |
| `volume` | integer | `100` | Synthesis level from `0` to `100`. |
| `sample_rate` | integer | `24000` | Output PCM sample rate in Hz (`8000` to `48000`). |

```decl
// audio/announcer/gate_open.decl
{
    type        speech
    text        "Containment seal released. Proceed to the upper deck."
    rate        -1
    pitch       -2
    volume      100
    sample_rate 24000
}
```

To announce that the map has loaded when the gate is present, place `klaxon_short.wav` in `audio/` and include the speech declaration above. This example plays once at map start. For a sound on each opening, send the event from the host to the clients when the gate opens.

```lua scripts/announcer.lua
api = 1
owns("entities/arena_gate")

on.map_start(function()
  audio.play_speech("announcer/gate_open", { volume = 1.0 })
  audio.play_wav("klaxon_short.wav", {
    position = physics.vec3(0, 0, 128), min_dist = 120, max_dist = 1400
  })
end)
```

### Weapon & Demon Archetypes (`type weapon` & `type enemy`)

- For a [weapon](/guides/modding/weapons-and-skins), use `type weapon` in `entities/<id>.decl`. Add a `viewmodel` block with clips and frame cues. Snapmap+ connects the rig and event files to that weapon.
- For a [demon](/guides/modding/demons), use `type enemy` and `toybox yes`. Choose a `standin` and, if you want a headshot multiplier, use a `head_joint` from the cooked skeleton.

---

## Graphics SDK Reference (Materials, Effects, Environments & Wounds)

The Graphics SDK lets you author materials (`materials/*.decl`), multi-item effects and simulated particles (`effects/*.decl`), post-process environments (`environments/*.decl`), and demon gore wounds (`decls/gorewounds/*.decl`) in plain keywords without manually wiring render programs, register slots, or Vulkan/OpenGL shaders. Put `type <kind>` as the very first key in the file; paths starting with one of your mod folders resolve to your mod, while stock DOOM names that start with `effects/` or `particles/` use `native:effects/...` (or `native("...")`).

### Character Skinning (`skinvmtr` / Virtual Textures) vs. Static Props (`outsidenonvmtr`)

DOOM (2016) splits lit surface materials into two distinct rendering paths, so picking the right program for a static mesh versus a rigged character matters:

| Surface Category | Program & Texture Layout | What It Provides |
|---|---|---|
| **Static world props & rigid pickups** (`.bmodel` from `material.py`) | `outsidenonvmtr` (plus `shadownonvmtr` / `prezdraw`) reading four loose 2D `.bimage` maps (`sparediffusemap`, `sparebumpmap`, `sparespecularmap`, `sparepowermap`) | Fast rigid-prop PBR lighting with `surftype_metal` (or custom `--surface`) and alpha cutout `< 0.3`. Built for static world geometry — it does not drive organic subsurface shading, living wounds, stagger pulses, or corpse burn-away. |
| **Animated characters, custom demons & `player_skins` (`fp_hands` / `tp_body`)** | Virtual-textured character skinning: `skinvmtr` (bodies) and `skinvmtrwounds` (wounds and gibs), or Graphics SDK `type layered` / `type recolourable` compiling directly onto `skinvmtr` / `skinvmtrwounds` / `skinvmtr_custom` over a private virtual-texture board (`virtual-textures/<family>`, e.g. `_SkinBoard`) | Full skeletal character rendering with `surftype_flesh` subsurface scattering, per-texel specular gloss, dynamic gore wounds, Glory Kill stagger highlights, and native `deathfadeopacity` corpse burn-away dissolve. |

Keep four character-material rules in mind when shading demons, first-person `fp_hands`, and third-person `tp_body` player skins:

- **Subsurface scattering (`surftype_flesh`):** `skinvmtr` and `skinvmtrwounds` enable DOOM's `USE_SSS_LOOKUP` skin shader (`sssmaskscale`, `sssblurradius`, `sssblurscale`, `ssscattering`) alongside `surftype_flesh`, giving exposed hands, skin, and demon flesh soft light scatter instead of rigid metallic shading.
- **Per-texel specular gloss & tangent-space normal Y convention:** Virtual-texture character pages pack albedo + normal X (plane 0), specular/SSS + normal Y (plane 1, with `packedspec 1` on `skinvmtr` or unpacked `packedspec 0` on `type layered`), and per-texel smoothness/power (plane 2), reconstructing normal Z in the shader. DOOM expects tangent-space normal green (Y) pointing along increasing image V (DirectX convention); flip the green channel (pass `--flip-green` in `material.py` or invert G in your texture baker) when converting positive-up OpenGL, Blender, or Studio OBJ normal maps.
- **Native `deathfadeopacity` corpse burn-away & Glory Kill pulse:** Demon bodies and wounds on `skinvmtr` / `skinvmtrwounds` read `deathfadeopacity` directly so DOOM's `FX_START_DEATH_2` burn-away dissolves corpses cleanly, and respond to stagger highlight parms (`pulsefreq`, `pulseinfo`, `pulseparms`, `pulsecolor`) without custom scripts. For hair cards on demons, use Snapmap+'s `snapmapplus/hair/hairprez`, `hairshadow`, and `hairblending` variants so hair dissolves in lockstep with `deathfadeopacity`.
- **Standalone static props stay on `outsidenonvmtr`:** Use `material.py` for non-skinned `.bmodel` props and rigid pickups where loose `.bimage` maps are simpler and no virtual-texture board is needed.

### Declarative Material Types (`materials/*.decl`)

Snapmap+ compiles 7 typed material kinds. Any file in `materials/*.decl` without a leading `type` key is served verbatim as a raw DOOM material declaration.

#### 1. `type layered` (RGBA-Masked Height-Blended Skinned Surfaces)

Overlays up to four tiled detail layers (`i` = `1..4`, selected by the R, G, B, and A channels of `layermask`) and an optional wound-driven ember `burn` onto a base skinned virtual-texture material. Base material keys (such as virtual-texture mapping or bloom) stay beside the typed keys in the same block.

| Field | Value | Default | What it does |
|---|---|---|---|
| `wounds` | `yes` / `no` | `no` | Enables DOOM 2016 dynamic wound and blood rendering on demon body and wound materials. |
| `layermask` | image (`.tga`) | none | RGBA mask selecting layer 1 (red), layer 2 (green), layer 3 (blue), and layer 4 (alpha). |
| `layer<i>` | image or `{ r, g, b }` | none | Base color for layer `1..4` (omitting color preserves the underlying base albedo unless `weights` changes it). |
| `layer<i>normal` | image | flat | Tangent-space normal map for layer `i`. |
| `layer<i>smoothness` | image or number | `0.5` | Smoothness map or constant scalar for layer `i`. |
| `layer<i>height` | image or number | `0.5` | Height map for crack-first height blending where layers meet. |
| `layer<i>specular` | image or `{ r, g, b }` | `{ 0, 0, 0 }` | Specular reflectance map or constant RGB color for layer `i`. |
| `layer<i>glow` | image or `{ r, g, b }` | `{ 0, 0, 0 }` | Self-illumination map or constant RGB glow for layer `i`. |
| `layer<i>repeat` | number | `1` | Uniform UV repeat multiplier across the surface. |
| `layer<i>tiling` | `{ u, v }` | `{ 1, 1 }` | Per-axis UV repeat multiplier. |
| `layer<i>scroll` | `{ u, v }` | `{ 0, 0 }` | UV scroll speed in repeats per second. |
| `layer<i>coverage` | number | `1` | Mask selection strength for layer `i`. |
| `layer<i>heightblend` | number | `1` | How strongly height maps sharpen the transition edge. |
| `layer<i>softness` | number | `0.25` | Edge transition softness. |
| `layer<i>weights` | `{ col, nrm, spec, smth, glow }` | `{ 1, 1, 1, 1, 1 }` | Blend weight per channel (`0` keeps base, `1` uses layer; values `< 0` or `> 1` exaggerate). |
| `baseheight`, `baseheightblend` | image/number, number | `0.5`, `1` | Base surface height and blend factor. |
| `basetiling`, `basescroll` | `{ u, v }`, `{ u, v }` | `{ 1, 1 }`, `{ 0, 0 }` | Tiling and UV scroll speed for `baseheight`. |
| `baseglow` | `{ r, g, b }` | `{ 1, 1, 1 }` | Multiplier on the base surface's existing emissive glow. |
| `burn` | image | none | Charred tile revealed where wounds bleed, ringed with flickering embers. |
| `burnglow`, `burnblood` | image, image | none, none | Optional glow map while burning and blood mask driving burn spread (used only with `burn`). |
| `burntiling` | `{ u, v }` | `{ 4, 4 }` | UV tiling for the `burn` texture. |
| `burnnoise` | `{ t1, t2, s1, s2 }` | `{ 1, 4, 0.7, 0.4 }` | Two scrolling ember-flicker noise scales (`t1`, `t2`) and speeds (`s1`, `s2`). |
| `burnheat` | `{ r, g, b }` | `{ 1, 0.07, 0 }` | Linear RGB color of the burning embers. |

Texture images supplied for `burn`, `burnglow`, `burnblood`, `baseheight`, and per-layer `specular`/`glow` share two auxiliary image slots in that priority order; constants (`{ r, g, b }` or numbers) use zero image slots, and any extra image beyond the two slots falls back cleanly to its default with a note in the build log.

```decl
// materials/chitin_armour.decl
{
    type            layered
    wounds          yes
    layermask       images/chitin/body_mask.tga
    layer1          images/tiles/flesh_pores.tga
    layer1normal    images/tiles/flesh_pores_n.tga
    layer1height    images/tiles/flesh_pores_h.tga
    layer1repeat    18
    layer2          images/tiles/obsidian.tga
    layer2normal    images/tiles/obsidian_n.tga
    layer2repeat    4
    layer2weights   { 0.3, 0.8, 1, 0.9, 0 }
    layer3          { 0.35, 0.05, 0.03 }
    burn            images/tiles/charred_ash.tga
    burnheat        { 1, 0.12, 0.02 }
}
```

#### 2. `type particle` (Unlit, Lit & Explosion Particle Shading)

Controls how a particle stage renders its texture (`transmap`), camera/depth fades, 8x8 color lookup ramps, erosion, and self-glow masks.

| Field | Value | Default | What it does |
|---|---|---|---|
| `transmap` | image (`.tga`) | base key | Primary particle sprite or flipbook sheet. |
| `lighting` | `unlit`, `lit`, `explosion` | `unlit` | `lit` receives level lighting; `explosion` lights smoke while driving fire emission along `glowmask`. |
| `glow` | number | `1` | Overall brightness multiplier. |
| `colourramp` | 8x8 RGBA image | none | Maps unlit red (X) and green (Y) channels across an 8x8 lookup palette; ramp alpha multiplies coverage. |
| `colourrampspace` | `linear`, `srgb` | `linear` | Use `srgb` when the 8x8 ramp stores display-space RGB colors (blended before linear decode). |
| `glowmask` | image | none | Per-frame mask controlling self-lit regions. |
| `glowmaskcolour` | `{ r, g, b }` | `{ 1, 1, 1 }` | Primary self-glow RGB color (`lit`). |
| `glowmaskcolour2` | `{ r, g, b }` | none | Secondary `lit` glow color; `glowmask` red blends from `glowmaskcolour` to `glowmaskcolour2`. |
| `glowmaskstrength` | number | `0` | Self-glow intensity on `lit` particles. |
| `gradient` | `{ r1, g1, b1, r2, g2, b2 }` | white to white | Two-stop fire color gradient along `glowmask` (`explosion`). |
| `nearfade` | `{ begin, end }` | none | Fades out as camera distance drops from `begin` down to `end` units. |
| `farfade` | `{ begin, end }` | none | Fades out as camera depth increases from `begin` to `end` units. |
| `softdistance` | number | none | Depth-intersection fade distance (in game units) where particles meet opaque geometry. |
| `erosion` | `yes` / `no` | `no` | Uses the green channel as an alpha-erosion mask driven by the particle stage's generic parm 1 (`0..1`). |
| `depthoffset` | number | `0` | Pushes soft depth fading into thinner regions of the sprite. |
| `coverage` | `{ scale, response }` | none | Independent unlit alpha response (`0` = `sqrt(alpha)`, `1` = linear alpha, multiplied by positive `scale`). |
| `litscale` | number | `1` | Scales incoming world lighting on `lit` particles. |

```decl
// materials/fx/plasma_smoke.decl
{
    type            particle
    transmap        images/fx/smoke_puff_4x4.tga
    lighting        lit
    litscale        0.85
    glowmask        images/fx/smoke_ember_mask.tga
    glowmaskcolour  { 0.2, 0.7, 1.0 }
    glowmaskcolour2 { 0.9, 0.95, 1.0 }
    glowmaskstrength 3.5
    nearfade        { 48, 12 }
    softdistance    16
}
```

#### 3. `type distortion` (Heat-Haze Background Refraction)

Refracts the scene behind a particle stage without crossing foreground silhouettes. Supply a `transmap` where red and green encode X/Y refraction direction (`128` = neutral center), blue controls blur, and alpha controls coverage:

```decl
// materials/fx/heat_haze.decl
{
    type        distortion
    transmap    images/fx/heat_wobble.tga
    strength    1.25
}
```

#### 4. `type ribbon` & `type softsurface` (Trails & Translucent Effect Meshes)

Use `type ribbon` on trail materials (referenced by ribbon declarations or drawn dynamically via `e:draw_ribbon` / `e:draw_ribbon_strip`) and `type softsurface` on two-sided translucent effect meshes (reading RGB as sRGB and alpha as linear coverage).

| Field | Applies To | Value | What it does |
|---|---|---|---|
| `transmap` | both | image (`.tga`) | Main trail or translucent mesh texture sheet. |
| `lengthfade` | `ribbon` | `{ fade_in, fade_out }` | Fades across UV length fractions (for example `{ 0.1, 0.2 }` fades the first 10% and last 20% when `textureTangentStretch = true;`). |
| `lifefade` | `ribbon` | `{ fade_in, fade_out }` | Fades across node lifetime fractions (pair with `fadeInFraction = 0; fadeOutFraction = 1;` in the ribbon decl). |
| `colour`, `deathcolour` | `ribbon` | `{ r, g, b, a }` | Linear RGBA birth and death colors interpolated over each ribbon node's age. |
| `softdistance` | both | number | View-depth intersection fade in game units (`0` or omitted on a flipbook mesh keeps crisp depth testing). |
| `flipbook` | both | `{ cols, rows [, 90] }` | Animated sheet grid (up to 256 cells, left-to-right from 0; optional `90` rotates each cell clockwise). |
| `colourramp` | both | 8x8 RGBA image | Samples an 8x8 sRGB palette using blended red/green channels, with coverage from `green * ramp_alpha`. |
| `motionmap`, `motionscale` | both | image, `{ x, y }` | Two-channel optical-flow velocity map (`0.5` = zero motion) and whole-sheet UV displacement scale between cells. |

```decl
// materials/fx/arc_trail.decl
{
    type            ribbon
    transmap        images/fx/arc_strip_4x4.tga
    flipbook        { 4, 4 }
    lengthfade      { 0.08, 0.25 }
    lifefade        { 0.1, 0.3 }
    colour          { 0.3, 0.85, 1.0, 1.0 }
    deathcolour     { 0.05, 0.15, 0.6, 0.0 }
    softdistance    24
}
```

#### 5. `type recolourable` (Runtime Region-Masked Color Customization)

Adds independent runtime color zones to a skinned virtual-texture model so one mesh can spawn in many faction or player palettes via `e:recolour{ ... }` (alongside per-entity `e:tint(r, g, b, [seconds])` and `e:glow(r, g, b, [seconds], [strength])`).

| Field | Value | Notes |
|---|---|---|
| `regions` | linear RGBA image | Optional UV mask (omit when the model's baked virtual texture already carries a DOOM customization mask). Paint red and blue around `128`: `R > 130` = `primary`, `B > 130` = `secondary`, `R < 125` = `glow`, `B < 125` = `pattern`; green high = `scratches`, green low = `dirt`. |
| `primary`, `secondary` | `{ r, g, b }` | Default primary and secondary region colors (`0..1`). |
| `pattern`, `patterncolours` | image, `{ r1, g1, b1, r2, g2, b2 }` | Tiling pattern image and its two RGB colors. |
| `scratches`, `dirt`, `glow` | `{ r, g, b }` | Optional wear, grime, and emissive region colors. |
| `detail` | normal image | Optional shared tiling detail normal map. |
| `shine` | `0..1` | Coating smoothness across customized regions. |

```decl
// materials/skins/guard_armour.decl
{
    type            recolourable
    regions         images/skins/guard_regions.tga
    primary         { 0.18, 0.42, 0.78 }
    secondary       { 0.88, 0.58, 0.12 }
    scratches       { 0.75, 0.77, 0.80 }
    shine           0.45
}
```

Use this material on a guard defined in `entities/guard.decl`. The spawn callback supplies the handle for each new guard.

```lua scripts/guard_armour.lua
api = 1
owns("entities/guard")

on.spawn("guard", function(guard)
  guard:recolour({
    primary = { 0.8, 0.1, 0.1 },
    secondary = { 0.15, 0.15, 0.18 },
    seconds = 0.4
  })
  guard:glow(0, 0.65, 1.0, 0.3, 0.25)
end)
```

#### 6. `type sky` (Cubemap Sky Openings)

Projects an infinitely distant, view-aligned cubemap through any model surface (such as a window frame or dome) or a SnapMap Blocking Volume registered under `blocking_materials` (`category: "skyboxes"`). Opaque walls and props in front of the opening occlude it normally.

```decl
// materials/skies/hell_rift.decl
{
    type    sky
    image   env/snapmaps/hell_px$bc7
}
```

### Time-Varying Values (`pulse`, `flicker`, `fade`, `curve`)

Wherever a material vector parm, effect item, environment, or inline particle stage expects a number or color, you can substitute a time-varying expression:

| Form | Exact Syntax Example | Behavior & Where Valid |
|---|---|---|
| `pulse` | `bloomcolor pulse { rate 2, low { 0, 0, 0 }, high { 1, 0.5, 0 } }` | Smooth periodic oscillation `rate` times per second between `low` and `high`. Valid on **materials, effects, particles, and environment areas**. |
| `flicker` | `brightness flicker { rate 10, low 0.6, high 1.2 }` | Smooth randomized wobble at `rate` Hz between `low` and `high`. Valid on **materials, effects, particles, and environment areas**. |
| `fade` | `colour fade { from { 1, 0.9, 0.5 }, to { 0.6, 0.05, 0 }, over 2.5 }` | One-shot transition from `from` to `to` (optional `over <seconds>` on effect items; across particle lifetime on particles). Valid on **effect items and particles only** (materials have no start time; use `e:tint` / `e:glow` in Lua for one-shot entity fades). |
| `curve` | `size curve { 0 2, 0.25 9, 1 0 }` | Piecewise keyframe pairs `time value`. On **particles**, time runs `0..1` over life; on **materials**, time is in seconds and requires `loop yes` (`curve { 0 0.2, 1.5 1.0, 3.0 0.2, loop yes }`). |

### Effects (`type effect`) & Inline `particles`

A file in `effects/<name>.decl` beginning with `type effect` groups lights, decals, camera shakes, sounds, environment pulses, and simulated particles into a compiled DOOM `fx` declaration. You can reference `effects/<name>` directly in any entity's `fx` field, or spawn, move, and stop it in Lua via `render.play_effect("name", pos_or_ent, [dir_or_joint], [opts])`, `render.move_effect`, and `render.stop_effect`.

#### Common Timing & Attachment Fields (Valid on Every Effect Item)

An effect-level `lasts <seconds>` sets the default duration for every item in the file (except `sound` and `particles`) that omits its own `lasts`.

| Field | Value | What it does |
|---|---|---|
| `starts` | seconds or `{ min, max }` | Randomizable delay before the item begins. |
| `lasts` | seconds | Active duration of the item. |
| `fadein`, `fadeout` | seconds (`0..1` life fraction on `particles`) | Fade-in and fade-out ramp durations. |
| `repeats`, `restarts` | `yes` / `no` | `repeats` loops while the effect runs; `restarts` retriggers cleanly if asked to start while already playing. |
| `reach`, `fadesfrom` | game units | Maximum radius and falloff start distance for `shake`, `flash`, and `flare` items. |
| `offset`, `turn` | `{ x, y, z }`, `{ pitch, yaw, roll }` | Local position offset and rotation relative to the effect origin. |
| `follows` | `yes` / `no` | Keeps the item attached as the effect moves. |
| `facing` | `follows`, `fixed`, `parent` | Aligns orientation with the effect, world axes, or host entity. |
| `at`, `everytag` | tag or `{ tag1, tag2 }`, `yes` / `no` | Bone/tag attachment list on entity-hosted effects (`everytag yes` spawns on all listed tags; `no` picks one). |
| `when`, `until` | condition or `{ cond1, ... }` | Native entity FX start/stop conditions (such as `spawn_start` or `death_1`). |

#### All 15 Effect Item Kinds

| Item Kind | Item-Specific Fields | What it produces |
|---|---|---|
| `light` | `colour`, `brightness` (number or changing value), `reach` (units or `{ x, y, z }`, default `300`), `flicker` (`none`, `flicker`, `fire`), `shape` (light material), `shine` (specular), `shadows` (`yes`/`no`), `seenfrom` (units) | Dynamic point or shaped projection light. |
| `decal` | `material` (required), `size` (default `64`), `depth`, `angle`, `glow` (`{ r, g, b, strength }`), `glowlasts` (seconds), `colour`, `stays` (`yes`/`no`, default `lasts 10`) | Projected surface decal along the effect's forward axis. |
| `shake` | `strength`, `angles` (`{ pitch, yaw, roll }`), `move` (`{ x, y, z }`), `use` (stock shake decl) | View shake for all players within `reach`. |
| `flash` | `brightness` | Full-screen flash for players within `reach`. |
| `screen` | `material`, `colour` (`{ r, g, b }`), `tiles` (`{ x, y }`), `mirror`, `bottom` | 2D overlay material across the player's view. |
| `blur` | `strength`, `style` (`radial`, `soft`) | Radial or soft full-screen view blur. |
| `focus` | `near`, `focus`, `far` | Temporary depth-of-field focal distances. |
| `flare` | `use` (flare decl), `size`, `colour` | Lens flare visible within `reach`. |
| `trail` | `use` (ribbon decl) | Attached ribbon trail. |
| `model` | `model`, `material`, `colour`, `size` | Temporary 3D effect mesh. |
| `sound` | `sound` (`sounds/<name>` or `native:...` / `play_...`), `stops` (`yes` stops when item ends) | Spatial sound event. |
| `glow` | `colour` (3 or 4 numbers), `strength`, `value` (render parm, default `bloomcolor`), `stays` | Fades a shader parameter directly on the host entity. |
| `environment` | `use` (`environments/<name>` or stock env decl), or any inline `type environment` field | Blends lighting/post-processing while the item plays. |
| `wind` | `strength`, `angle` | Local physical wind force. |
| `particles` | Inline particle fields below, OR `use` (existing particle decl) with optional `size`, `colour`, `onscreen` | Compiled multi-stage particle burst or continuous emitter. |

#### Inline `particles { ... }` Fields

Inline `particles` blocks compile their own particle declaration and material automatically, splitting large `count` budgets across stages and enabling simulated speed ranges, air `drag`, and surface `bounce`:

| Field | Value | Notes |
|---|---|---|
| `image` | image (`.tga`) | Sprite or flipbook texture (`frames { cols, rows }` and `framerate <fps>` animate sheets). |
| `count` | integer | Total particle count (automatically partitioned across stages). |
| `life` | seconds or `{ min, max }` | Per-particle lifetime range. |
| `from` | `point`, `sphere r`, `ring r`, `disc r`, `box { x, y, z }` | Emission volume; prefix with `surface` (for example `from surface sphere 24`) to emit from the shell only. |
| `direction`, `spread` | `up` or `outward`, degrees | Primary emission axis (use `turn` to aim elsewhere) and cone angle in degrees. |
| `speed` | number or `{ min, max }` | Launch speed in units/sec (ranges use Snapmap+ simulated motion). |
| `fall`, `drag` | units/sec^2, per-second rate | Gravity acceleration (`< 0` rises; `> 0` falls) and air resistance slowing particles toward rest. |
| `bounce` | `0..1`, `stick`, or `none` | Simulated surface collision bounce elasticity (`stick` halts on contact). |
| `size` | number, `{ min, max }`, or changing value | Particle radius over `0..1` life (for example `curve { 0 3, 0.3 9, 1 0 }`). |
| `colour`, `opacity`, `brightness` | RGB / changing value, `0..1`, `0..1` | Tint over life, base opacity, and stage brightness (`<= 1`; raise `glow` for HDR bloom). |
| `lighting`, `glow` | `unlit` or `lit`, number | Material lighting mode and HDR emissive multiplier when `image` is given. |
| `angle`, `faces` | `{ min, max }`, `camera` / `motion` / `ground` / `free` | Initial rotation in degrees and quad alignment (`motion` stretches along velocity). |
| `burst`, `repeats` | `yes` / `no`, `yes` / `no` | `burst yes` emits all particles simultaneously; `repeats yes` keeps emitting while the effect lasts. |

```decl
// effects/ember_blast.decl
{
    type    effect
    lasts   1.8
    light {
        colour      { 1, 0.45, 0.1 }
        brightness  flicker { rate 9, low 3, high 6 }
        reach       340
        flicker     fire
        fadeout     0.6
    }
    decal {
        material    materials/decals/scorch_mark
        size        72
        lasts       12
        fadeout     3
    }
    shake {
        strength    0.45
        lasts       0.45
        reach       750
    }
    particles {
        image       images/fx/ember_4x4.tga
        frames      { 4, 4 }
        framerate   16
        count       120
        life        { 0.5, 1.3 }
        from        surface sphere 18
        direction   outward
        spread      35
        speed       { 110, 240 }
        fall        380
        drag        0.6
        bounce      0.35
        size        curve { 0 3, 0.25 7, 1 0 }
        colour      fade { from { 1, 0.85, 0.35 }, to { 0.7, 0.08, 0 } }
        faces       motion
        glow        2.5
        burst       yes
    }
    sound {
        sound       native:effects/explosions/grenade_explosion_default
    }
}
```

### Environments (`type environment` in `environments/*.decl`)

An environment declaration overrides selected post-process and fog parameters while leaving every unspecified level setting intact. Activate one globally across all player views with `render.set_environment("hell_red")` (and restore stock lighting with `render.clear_environment()`), or bind one to a 3D world box that players walk into and out of with `local area = render.environment_area("hell_red", corner_a, corner_b)` (removed on map end or `area:remove()`; overlapping smaller boxes take priority, and `environment_area` animates time-varying values live).

| Field | Value | Notes |
|---|---|---|
| `fog`, `fogdensity` | `{ r, g, b }`, number | Fog color and exponential density. |
| `fogstart`, `fogend` | units, units | Near start and full-fog distance in game units. |
| `bloom` | number | HDR bloom intensity multiplier. |
| `exposure` | `{ darkest, brightest }` | Auto-exposure eye-adaptation bounds. |
| `saturation`, `brightness` | number, number | Color saturation (`1` = neutral, `0` = grayscale) and view brightness scale. |
| `tint` | `{ r, g, b }` | Scene color grading multiplier. |
| `vignette`, `vignettecolour` | number / changing value, `{ r, g, b }` | Edge darkening strength and RGB color. |
| `grain`, `fringe` | number, number | Film grain amount and chromatic aberration fringe at screen edges. |
| `blend` | seconds | Cross-fade transition time when entering, setting, or clearing the environment. |

```decl
// environments/hell_red.decl
{
    type            environment
    fog             { 0.35, 0.05, 0.03 }
    fogdensity      0.03
    fogstart        200
    fogend          4000
    bloom           1.5
    exposure        { 2, 10 }
    saturation      0.65
    tint            { 1, 0.9, 0.82 }
    vignette        pulse { rate 1, low 0.35, high 0.75 }
    vignettecolour  { 0.2, 0, 0 }
    grain           0.03
    fringe          0.08
    blend           1.5
}
```

### Gore Wounds (`type wound` in `decls/gorewounds/*.decl`)

Files in `decls/gorewounds/<name>.decl` starting with `type wound` define localized damage sites referenced by a custom demon's gore graph, pairing mesh wound kits and spherical body cutouts with DOOM 2016 blood spray, splatter decals, pools, and gibs.

| Field | Value | Requirement & Default |
|---|---|---|
| `kind` | `small`, `big`, `headshot`, `limb` | Wound severity class. |
| `parts` | `{ group1, group2, ... }` | **Required.** Damage groups that accumulate toward opening this wound. |
| `opens`, `inonehit` | number, number | Total cumulative damage threshold (`opens`) and single-frame hit threshold (`inonehit`). |
| `shows` | string | Wound submesh kit revealed on the demon's MD6 model when opened. |
| `cuts` | `{ { x, y, z, radius }, ... }` | One or more spheres carved out of the base body surface. |
| `blood` | `spray`, `pool`, `both`, `none` | Defaults to `spray` when omitted. |
| `at` | joint name | **Required** unless `blood none`. Joint origin for blood spray and ejected gibs. |
| `throws` | `entityDef` path | Optional gib entity launched from `at` (for example `entities/gibs/chest_chunk`). |
| `whilealive` | `yes` / `no` | Allows the wound to open before the demon dies. |
| `ragdoll` | `yes` / `no` | `yes` ragdolls the demon immediately when the wound opens. |

```decl
// decls/gorewounds/chest_heavy.decl
{
    type        wound
    kind        big
    parts       { chest, left_upper_arm }
    opens       200
    inonehit    50
    shows       wound_chest
    cuts        { { 0, 4, 60, 12 } }
    blood       both
    at          gorefx_chest
    throws      entities/gibs/chest_chunk
    whilealive  yes
    ragdoll     no
}
```

### Private Virtual Texture Families (`virtual-textures/`)

Most mods use loose `.bimage` maps cooked with `texture.py` or `material.py`, or typed `layered` materials over existing virtual-texture pages. When a high-detail demon or prop pack ships its own streamed virtual-texture page family, its files must follow the private `virtual-textures/` layout strictly:

- **Family path:** `virtual-textures/<family>` in lowercase (nested subfolders such as `virtual-textures/skins/knight` are allowed). Never include `_vmtr` anywhere in `<family>`, because names containing `_vmtr` bind DOOM's stock virtual-texture family.
- **Member files:** `virtual-textures/<family>_sq<N>.mega2`, where `<N>` runs from `1` to `16` with **no leading zero** (`_sq1.mega2` through `_sq16.mega2`, covering a 4x4 grid of 512x512 level-0 page squares across 12 mip levels). Include only the squares your family uses.
- **Forbidden files:** Never write `_q<N>.mega2`, `.pages`, or `.vmtr` table files into a mod, and never place `.mega2` files outside `virtual-textures/<family>_sq<N>.mega2` (any other `.mega2` path stops the build). Materials in `materials/*.decl` reference the family directly; Snapmap+ prefixes `mods/<salt>/<family>` automatically.

---

## Editor Customization Reference (`editor/*.json`)

Snapmap+ reads every `.json` file placed directly inside your mod's `editor/` folder (such as `editor/toybox.json` and `editor/panels.json`). You can split tabs, tiles, enum properties, Blocking Volume materials, property sheets, and settings across separate JSON files as long as each ID is defined once within your mod. Press **Refresh** in Studio's **Mods** tab after editing.

### `tabs` & `tiles` (Toybox Tabs, Custom Tiles & Moving Stock Tiles)

- **Mod-owned vs. shared vs. stock tabs:** A plain tab ID like `"equipment"` belongs exclusively to your mod. Prefixing with `"shared/"` (for example `"shared/arena-packs"`) lets multiple independent mods contribute tiles into one shared tab when each participating mod declares that ID and caption. You can also place or move tiles into Snapmap+'s built-in `"snapmap-plus/custom"` tab (which always sorts first) or any stock SnapMap `#str_snapentity_category_...` tab.
- **Moving or overriding existing tiles:** In Studio, open **Assets > Gameplay & Logic > Editor defs**, select any stock or mod tile, and click **Copy editor ID** (such as `weapons/chainsaw_mp_base`, `unknown/unknown`, or another mod's `mods/<salt>/<tile-id>`). Supplying only `"tab"` or `"order"` (integer sort priority) moves that tile while keeping all of its original behavior, bindings, and icon.
- **Editor FX previews & templates:** On a tile with `"entity"`, adding `"fx": "effects/mist"` sets an editor preview (`startCondition = "FX_NONE"`), and advanced tiles can point `"template"` at a native declaration under `editor/templates/`.

```json editor/toybox.json
{
  "tabs": {
    "equipment": { "title": "equipment_tab" },
    "shared/campaign-props": { "title": "shared_props_tab" }
  },
  "tiles": {
    "control_panel": {
      "entity": "entities/control_panel",
      "base": "interactives/use_panel",
      "title": "panel_name",
      "description": "panel_help",
      "icon": "materials/icons/control_panel",
      "tab": "equipment",
      "order": 10,
      "fx": "effects/panel_hum"
    },
    "weapons/chainsaw_mp_base": {
      "tab": "snapmap-plus/custom",
      "order": 1
    }
  }
}
```

### `entity_properties` (Object Properties Enum Switches)

Add `entity_properties` under the same tile ID used in `tiles` to place a native left/right enum selector on the first page of SnapMap's Object Properties inspector. Each property supports `1` to `16` options, stores the chosen string on the placed instance at `edit.sh_props.<prop_id>`, and applies up to `8` `edit`-relative string overrides via `when_selected` (aliases `key` for `value` and `overrides` for `when_selected` are also accepted):

```json editor/toybox.json
{
  "entity_properties": {
    "control_panel": {
      "security_tier": {
        "type": "enum",
        "title": "tier_label",
        "description": "tier_help",
        "default": "amber",
        "options": [
          {
            "value": "amber",
            "title": "tier_amber",
            "when_selected": {
              "renderModelInfo.customMaterial": "materials/props/panel_amber"
            }
          },
          {
            "value": "crimson",
            "title": "tier_crimson",
            "description": "tier_crimson_help",
            "when_selected": {
              "renderModelInfo.customMaterial": "materials/props/panel_crimson"
            }
          }
        ]
      }
    }
  }
}
```

### `blocking_materials` (Blocking Volume Surface & Skybox Picker)

Register custom surface materials or `type sky` cubemap openings straight into DOOM's native Blocking Volume material picker. Use `"skyboxes"` for the Skyboxes category (category 05), or `"#str_snapeditor_blocking_category01"` through `"#str_snapeditor_blocking_category06"`. Choosing a mod material in the picker saves its mod-qualified path onto the volume so published maps carry the material and its `.bimage` dependencies automatically:

```json editor/toybox.json
{
  "blocking_materials": {
    "hell_rift_sky": {
      "material": "materials/skies/hell_rift",
      "icon": "materials/icons/hell_rift",
      "title": "hell_rift_title",
      "description": "hell_rift_desc",
      "category": "skyboxes"
    }
  }
}
```

### `sheets` & `settings` (Inspector Sheets & Editor vs. Map Settings)

Click **Show property IDs** on any item under **Assets > Gameplay & Logic > Editor defs** to copy native sheet and property binding paths, then rearrange or add sheets with `sheets` and declare user settings with `settings`:

- **`scope: "editor"` settings** belong to the local user's editor preferences (never saved into maps) and can conditionally toggle custom `sheets` via `"when": { "<setting_id>": true }`.
- **`scope: "map"` settings** travel with each map that uses the mod and are read on the server in Lua (`api = 1`) via `game.map_setting("<setting_id>")`. Settings default to `"type": "bool"` checkboxes and also accept `"int"`, `"float"` (with optional `min`, `max`, `step`), `"string"`, `"enum"` (with `options`), and `"decl"`.

```json editor/settings.json
{
  "settings": {
    "show_collision_sheet": {
      "scope": "editor",
      "title": "show_collision_label",
      "description": "show_collision_help",
      "default": true
    },
    "hazard_multiplier": {
      "scope": "map",
      "type": "float",
      "title": "hazard_mult_label",
      "default": 1.0,
      "min": 0.25,
      "max": 4.0,
      "step": 0.25
    }
  },
  "sheets": {
    "volume/blocking": {
      "collision": {
        "title": "collision_sheet_title",
        "before": "native/displayName",
        "when": { "show_collision_sheet": true },
        "properties": {
          "blockPlayers": {},
          "blockDemons": { "after": "blockPlayers" }
        }
      }
    }
  }
}
```

To check a map setting for a hazard defined in `entities/acid_pool.decl`, add this script. The setting is read on the host. The example prints its value without changing damage.

```lua scripts/hazard_settings.lua
api = 1
owns("entities/acid_pool")

on.map_start(function()
  if net.is_client() then return end
  local mult = game.map_setting("hazard_multiplier") or 1
  print("Hazard multiplier", mult)
end)
```

<div class="guide-callout is-note">
  <p><strong>Deterministic multi-mod merging:</strong> Multiple installed mods can customize different fields of the same stock tile or sheet simultaneously. If two mods edit the exact same local <code>editor/</code> field, the mod with the alphabetically earlier <code>snapmap-plus.salt</code> wins, and uninstalling it reveals the other mod's value cleanly. For map-active gameplay conflicts in <code>native/</code>, cvars, or exclusive hooks, pick the winner per map in <strong>Map &gt; Installed Mods &gt; Choices between mods</strong>.</p>
</div>

### String Catalogs (`editor/strings.json`)

Put your mod's visible text in `editor/strings.json` as one flat JSON object mapping keys to strings (if your mod has no `editor/` folder, you can place the same flat object under `"strings"` in `mod.json`). Snapmap+ serves these strings across every game language automatically without needing per-language files.

Keys work identically with or without a `#str_` prefix (`"panel_name"` and `"#str_panel_name"` refer to the same entry; define each key once per file). You can also reference your mod's strings inside SnapMap HUD messages, objectives, and subtitles as `#str_<key>` whenever the map uses your mod, or override stock game keys (`#str_...`, `#swf_...`, `#dlc_...`) while the mod is active. Legacy mods that keep per-language files under `editor/strings/<lang>.json` continue to load automatically, with entries in `editor/strings.json` taking precedence.

```json editor/strings.json
{
  "equipment_tab": "Equipment",
  "panel_name": "Control Panel",
  "panel_help": "Opens the upper service hatch.",
  "tier_label": "Security Tier",
  "tier_help": "Selects the panel housing finish.",
  "tier_amber": "Amber",
  "tier_crimson": "Crimson",
  "tier_crimson_help": "High-security lockdown finish."
}
```

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-prev" href="/guides/modding/modules-and-worlds">
    <span class="pager-dir">Previous Page</span>
    <span class="pager-title">4. Custom Modules &amp; World Creation</span>
  </a>
  <a class="is-next" href="/guides/modding/api">
    <span class="pager-dir">Next Page</span>
    <span class="pager-title">6. Lua Engine API &amp; Domain Kits Reference</span>
  </a>
</nav>
