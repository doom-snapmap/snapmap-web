---
layout: guide
current: modding-guide
title: Modding Guide
description: Understanding stock Campaign assets vs. mods, the Level 1-3 Snapmap+ mod hierarchy, building simple prop and world-tile mods, and publishing to the Workshop.
---

# Making Mods for Snapmap+

Start with a crate you can place in a test room. You'll need two files in `%LOCALAPPDATA%\snapmap-plus\mods\outpost-kit\`. One describes the pack and the other describes the crate. Snapmap+ builds the Toybox tile, uses the game's model and adds the crate to a map when you place it.

[Build the example crate](#level-1-walkthrough-building-a-simple-props-mod) or use the table to find your next step.

## The 3-Level Mod Hierarchy

You can mix all three levels in one folder. Add a script only when you need behavior beyond the declaration.

| Level | What you want to make | Where to start |
|---|---|---|
| Level 1 | A prop, light, trigger, volume or door with stock assets | [A typed declaration in `entities/`](#level-1-walkthrough-building-a-simple-props-mod) |
| Level 2 | An imported model, weapon, player outfit, HUD, room or world | [Converters & Graphics](/guides/modding/converters-and-graphics), [Weapons, Skins & HUDs](/guides/modding/weapons-and-skins) and [Modules & Worlds](/guides/modding/modules-and-worlds) |
| Level 3 | A demon with a custom attack, a reload controller or a room that responds to players | [Custom Demons & AI](/guides/modding/demons) and [Lua Engine API & Kits](/guides/modding/api) cover Lua 5.4, 15 kits, 694 calls and 90 hooks across 13 modules. |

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

Open **Mods**, select a local pack under **YOUR MODS** and choose **Open folder**. If you're starting from scratch, create a folder under `%LOCALAPPDATA%\snapmap-plus\mods\`. Start with `mod.json` and one declaration. This larger example shows where to put the pieces as your pack grows.

```tree
outpost-kit/
  mod.json
  entities/
    example_crate.decl
    guard.decl
    rifle.decl
  player/
    skins/marine.decl
    huds/visor.decl
    crosshairs/ring.decl
  scripts/
    guard.lua
    huds/visor.lua
    lib/helpers.lua
  map-modules/
    hall.decl
    foundry.decl
    foundry.source.json
  meshes/
  animations/
  materials/
  images/
  gameplay/requirements.json
  .build/                    (generated on Refresh)
```

Use UTF-8 for the listing. Give your pack a name and add a description, author and tags when you're ready to share it.

```json mod.json
{
  "name": "Outpost Kit",
  "description": "Crates and lights for an abandoned outpost.",
  "author": "Your Name",
  "tags": ["props", "lights"]
}
```

Press **Refresh** to let Snapmap+ add the permanent `snapmap-plus` identity. Keep that block when editing an existing listing. Converters use its eight-character salt to keep your assets separate from other mods. Run them against the same folder. You never need to type the salt into a declaration.

Back up your source files, including any `.source.json` room recipes. You can delete `.build/` and run **Refresh** to regenerate it. Older mods with inline catalogs and requirements still work. If you move a definition to its own file, remove the matching inline entry.

### Top-Level Mod Folders

Create only the folders your mod needs. Keep Blender projects, source images and converter programs outside the mod. Put their game-ready output in the matching folder below.

| Folder | What Goes Inside | Engine Type |
|---|---|---|
| `entities/` | Entity definitions (`.decl`), including Level 1-3 archetypes (`type prop`..`type hazard`, `type weapon`, `type logic_node`, `type enemy`) | `entityDef` |
| `player/skins/` | One `type player_skin` file for each outfit | Player Skin selection |
| `player/huds/` and `player/crosshairs/` | One `type hud` or `type crosshair` per choice, with an optional crosshair script or material | Player HUD selection |
| `gameplay/requirements.json` | [Console settings and commands](/guides/modding/converters-and-graphics#gameplay-requirements) your mod needs when active | Gameplay requirements |
| `gameplay/carriers.json` | For packs with prebuilt declarations, keep the original `hands_subwebs`, `attachment_tags`, `animation_events`, `fonts`, `companions` or `scenes` entries together in one JSON object. Keep the paths and order when moving them out of `mod.json`. | Explicit registrations |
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
| `scripts/` | Lua entries, `huds/` and `crosshairs/` scripts selected by catalog files, and `lib/` modules loaded with `require` | Lua runtime |
| `movies/` | Cooked Flash/Scaleform UI movies (`.bswf`) and companion atlases | `swf` |
| `map-modules/` | A `type module` room source or a converted room with its companions. Keep stock reconstruction records beside their declarations as `<id>.source.json`. | `snapModule` |
| `editor/` | Toybox tabs and tiles (`toybox.json`), property sheets, editor/map settings, and localized text (`strings.json`) | SnapMap editor |
| `decls/<kind>/` | Other engine declarations grouped by kind, such as `decls/damage/`, `decls/projectile/`, `decls/breakable/`, or `decls/propitem/` | Any `<kind>` decl |
| `native/` | Modified copies of DOOM's own files stored at DOOM's exact path (such as `native/generated/decls/entitydef/player/coop.decl`) | Stock override |

### The One Naming Rule

Write your own asset references from the mod root, with forward slashes. The builder translates them into the game's names. Keep filenames stable after publishing. A mapping to `entities/guard` will no longer find a file moved to `entities/knights/guard.decl`.

- **Declarations and JSON:** Omit `.decl` when referencing declarations (`entities/panel`, `materials/panel`, `effects/crate_sparks`, `decls/damage/shock`), keep `.bmodel` on static meshes (`meshes/panel.bmodel`), and write `.tga` when referencing a cooked `images/*.bimage` file inside a material (`images/panel.tga`). Stock DOOM paths like `models/monsters/imp/imp_skin` or `textures/snapmaps/hotspots/ind_panels_steel` resolve straight from the game.
- **Disambiguating stock `effects/` and `particles/`:** Stock DOOM contains 452 `effects/` declarations and 1 `particles/` declaration that start with the same word as a mod folder. Prefix those stock names with `native:` in declarations (`native:effects/explosion`), or wrap stock asset paths with `native("...")` in Lua scripts (where mod-owned calls take short folderless names like `render.play_effect("crate_sparks", pos)`).
- **Strings and labels (`#str_<key>`):** Store human-readable display text in `editor/strings.json` (for example `{"crate_name": "Glowing Crate"}`), and reference keys as `#str_<key>` inside engine declarations or plain `<key>` inside `editor/toybox.json`. Snapmap+ isolates your string keys under your mod's salt automatically, while referencing a stock DOOM language key (such as `#swf_guis_bfgmarq3`) edits that caption only in maps using your mod.

### How Maps Slice Your Mod Automatically

The **Enabled** switch in **YOUR MODS** and **WORKSHOP MODS** controls which packs are available in the editor. The switch is local to your PC. It leaves `mod.json` and Workshop files unchanged. Studio explains why it can't disable a pack that the open map or its undo history uses. Close that map before switching the pack off if you want to keep its contents intact.

An enabled pack can contain a hundred objects. A map that uses one gets that object, its dependencies and any required shared files. This group of files is called a unit.

| What your mod offers | How a mapper uses it | What travels with the map |
|---|---|---|
| Prop, weapon, demon or logic node | Place the Toybox item. | Its declarations, models, sounds, bound scripts and other dependencies. |
| Room or world | Place the module in Blueprint. | The selected room and its companion files. |
| Player outfits | Choose a skin on a `*Custom` > **Player Skin** node. | The models and assets for that outfit. |
| HUDs, crosshairs and fonts | Pick entries on a `*Custom` > **Player HUD** node. | The selected entries, scripts and assets. |
| A gameplay rule with no placeable items | Choose **Apply to map** in **Overview**. | The rule and its required changes until you choose **Remove from map**. |
| Local menu or property-sheet tweaks in `editor/` | Leave the pack enabled. | Nothing. Studio labels these **Not used by maps**. |

For a script that belongs to this crate, put `owns("entities/example_crate")` below `api = 1`. Declare computed dependencies explicitly with `uses("audio/impact.wav")`. A script without a clear owner can run as shared behavior. See [script ownership](/guides/modding/api#script-ownership).

For an advanced stock override, use **Assets > Copy > Copy mod override** to start with the complete file under `native/`. An omitted field can delete a stock value. Additions supporting a placed item travel with that item. A pack that only changes a global rule, such as starting inventory, needs **Apply to map**.

---

## Level 1 Walkthrough: Building a Simple Props Mod

### Recipe A: A Crate, a Light and a Pool

Create `outpost-kit\mod.json` using the [listing above](#anatomy-of-a-mod-folder-how-slicing-works). In the same folder, save the following as `entities\example_crate.decl`. If you started with the example crate, open that file in **Mods > Files** and edit it in place.

```decl entities/example_crate.decl
{
    type prop
    name "Example crate"
    description "A solid crate you can place in your map."
    category "Examples"
    model native("models/snapmaps/props/new/crate01.lwo")
    icon native("textures/guis/snapmaps/entity_icons/prop/crate01")
    collision yes
    edit {
        dynamicObstacle = true;
    }
}
```

1. Click **Refresh**. Under **YOUR MODS**, check that **Outpost Kit** is **Enabled**. In **Overview**, find **Example crate** in the Toybox items.
2. In a test room, enter Object Mode and choose **Create**. Place **Example crate** from **Examples**. In **Play**, walk into the crate to check its collision.
3. In **Files**, open `entities/example_crate.decl` in your editor, change its display name and save. Click **Refresh** and look for the new label. Keep the filename so existing placements still refer to the same object.

The game supplies both paths wrapped in `native(...)`. The compiler uses the name, description, category and icon to make the tile. The `edit` block sets an extra engine property. There's no separate tile file or Lua entry to maintain.

Add a warm light to the same folder for a second tile.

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

For a swimmable pool, add a third file.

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

Press **Refresh** and place just the light beside the crate. In **Map > Installed Mods**, check that the map uses both objects and leaves **Acid Pool** out. Check the download size and **Who can play it** before publishing the map.

Use this table to choose a type for the next object. A typed object can provide its own Toybox information. Set `toybox no` for a helper you don't want people to place.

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

When you want to bring your own UV-mapped `.obj`, `.fbx`, or `.glb` mesh, texture, and custom Toybox tab icon from Blender into SnapMap, cook the raw files into your mod folder with [Doomforge](https://github.com/doom-snapmap/doomforge) (`doomforge.exe`, covered in full on [Converters & Graphics](/guides/modding/converters-and-graphics)). Keep your raw source artwork outside `mods\`, or open the mod folder directly in `doomforge ui`.

1. Create `%LOCALAPPDATA%\snapmap-plus\mods\wall-panel\mod.json`, then open Studio's **Mods** tab and click **Refresh** once. That initial **Refresh** writes `snapmap-plus.salt` into `mod.json` so the binary converters can embed your mod's permanent namespace inside `.bmodel` files:

```json mod.json
{
  "name": "Wall Panel Props",
  "description": "Custom architectural wall panels from Blender.",
  "author": "Your Name"
}
```

2. From PowerShell, point `$mod` at your mod directory and run `doomforge convert` (for a lit PBR static prop with a normal map, substitute `doomforge convert material panel.png $mod --normal panel_n.png` in place of `texture`):

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\wall-panel"

doomforge convert texture panel.png $mod --material
doomforge convert bmodel panel.obj $mod --material materials/panel
doomforge convert icon panel_icon.png $mod --name panel
```

3. Give the panel its model, collision and icon.

```decl entities/panel.decl
{
    type prop
    name "Wall Panel"
    description "A metal panel for corridor walls."
    category "My Props"
    model "meshes/panel.bmodel"
    icon "materials/icons/panel"
    collision yes
}
```

4. Click **Refresh**, place the panel, and test its scale, lighting and collision in Play.

### Optional custom tab and translations

A separate tab is useful if you have many related props. To try it, add `toybox no` to the panel above so you get just the hand-authored tile. Then define the tab and tile together.

```json editor/toybox.json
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

Give the three keys their display text.

```json editor/strings.json
{
  "panel_tab": "My Props",
  "panel_name": "Wall Panel",
  "panel_description": "Custom decorative wall panel with automatic collision."
}
```

Click **Refresh**. Open the Toybox and choose **My Props > Wall Panel**.

<div class="guide-callout is-note">
  <p><strong>Adding Blocking Volume skyboxes or custom Inspector switches:</strong> Your <code>editor/toybox.json</code> file can declare <code>"blocking_materials"</code> to add custom materials or Graphics SDK <code>type sky</code> openings to DOOM's native Blocking Volume picker. You can also add <code>"entity_properties"</code> beside <code>"tiles"</code> to expose up to 16-option left/right enum switches on a tile's Object Properties sheet.</p>
</div>

---

## Testing, Debugging & Publishing to the Workshop

### Fast Iteration, File Inspection & Build Diagnostics

After you save a source file, click **Refresh** in **Mods** or run `sh_mods rescan` in the console. Check the result in **Overview** before you place or test the object.

<figure class="guide-shot">
  <img src="/images/mods-tab-dark.png" alt="Snapmap+ Studio Mods tab showing YOUR MODS, Refresh, Publish to the Workshop, In this map status, and Toybox item thumbnails" loading="lazy">
  <figcaption>Iterating in the <strong>Mods</strong> tab: <strong>Refresh</strong> hot-reloads local edits, while <strong>Overview</strong>, <strong>Files</strong>, and <strong>Console</strong> inspect every compiled piece.</figcaption>
</figure>

Use **Mod Details** to check the local build. Use **Map > Installed Mods** to check what the map actually needs.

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

1. **Review the listing.** For a first publication, Studio reads `mod.json`. For an update, wait for Studio to load the current Workshop name, description, tags and screenshots, including edits made on the website. Check the name (required, up to 100 characters) and description (up to 500 characters). Studio saves listing edits to your local `mod.json` before uploading.
2. **Pick tags:** Click category tag shortcuts or type custom tags (press <kbd>Enter</kbd> or <kbd>,</kbd> to add up to 12 normalized tags; <kbd>Backspace</kbd> on an empty input removes the last tag) so players can filter your pack on the [Mod Workshop](/workshop) and inside Studio's **Workshop > Browse** tab.
3. **Add a 16:9 screenshot gallery:** Add up to **8 widescreen (16:9) screenshots**. The first slot serves as your Workshop cover thumbnail across search cards, and clicking any other thumbnail promotes it to the cover spot.
4. **Upload:** Click **Publish to the Workshop** (or **Publish update**). Content-addressed transfer uploads only new or changed files, and **Publish update** disables itself automatically whenever your local build, listing text, tags, and screenshots already match your live release.

Subscribers can select **Update** in **Workshop > Subscribed**. A local folder with the same identity takes priority over a subscription.

Publishing a pack lets other creators build with it. Publishing a map saves the exact units that map used. Open the published map from the browser and play it to check the download. Updating the pack later leaves that snapshot intact until you publish the map again.

<div class="guide-callout is-warn">
  <p><strong>Back up your publishing key right away:</strong> Your first Workshop or modded-map publish creates a cryptographic ownership key under <code>%LOCALAPPDATA%\snapmap-plus\publishing\</code>. Open <strong>Settings &gt; Workshop &amp; Publishing &gt; Save backup...</strong> and store your passphrase-sealed <code>.snapmap-plus-key</code> file somewhere safe off-disk; without that key, a new PC or Windows reinstall cannot push updates to your existing Workshop listings.</p>
</div>

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-next" href="/guides/modding/weapons-and-skins">
    <span class="pager-dir">Next Page</span>
    <span class="pager-title">2. Custom Weapons, Player Skins &amp; HUDs</span>
  </a>
</nav>
