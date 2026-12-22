---
layout: guide
current: modding-guide
title: Custom Weapons, Player Skins & HUDs
description: Building decoupled Player Skins, declarative type weapon families, magazine-fed Player Loadouts, critical headshots, gravity-gun physics capture, and custom source-game HUDs in Snapmap+.
---

# Custom Weapons, Player Skins & HUDs

Snapmap+ separates player appearance, weapon packages, and heads-up displays into three independent layers so mods combine cleanly in any map. Large cross-game weapon packs such as DOOM 3 Weapons, DOOM Eternal Weapons, and Call of Duty: World at War Weapons rely on this boundary so mappers can pair any soldier or marine outfit with any firearm without replacing DOOM 2016's core player declaration. Review [Overview, Levels 1-3 & Simple Props](/guides/modding) first if you are setting up your first mod folder in `%LOCALAPPDATA%\snapmap-plus\mods\`.

<div class="guide-cards">
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">Level 2</span>
    <h4>Player Skins (<code>"player_skins"</code>)</h4>
    <p>Own only the player's first-person weapon hands (<code>idHands</code> mesh) and third-person armor (<code>idPlayerBody</code> mesh). Any Player Skin works across stock DOOM 2016 weapons, modded weapons, Glory Kills, chainsaw syncs, and 4-player co-op.</p>
  </div>
  <div class="guide-card">
    <div>
      <span class="guide-level-pill is-lvl2">Level 2</span>
      <span class="guide-level-pill is-lvl3">Level 3</span>
    </div>
    <h4>Custom Weapons (<code>type weapon</code> + <code>require("weapon")</code>)</h4>
    <p>Own their weapon and pickup declarations, additive <code>hands_subwebs</code> animations, and firing, reload, or alt-fire mechanics. Declaring <code>owns(...)</code> in each weapon script ensures that placing one pickup carries only that firearm into the map slice.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl3">Level 3</span>
    <h4>Weapon &amp; Player HUDs (<code>require("hud")</code>)</h4>
    <p>Follow the equipped weapon (<code>hud.weapon_hud</code>) or map rules (<code>hud.player_hud</code>). Weapon cards automatically hide stock <code>weaponinfo</code> and crosshairs while a modded firearm is held and restore DOOM's stock HUD on weapon switch.</p>
  </div>
</div>

Stock DOOM 2016 firearms feed straight from bottomless ammo pools, so the stock SnapMap HUD has no `loaded / reserve` magazine counter or reload indicator. Binding a custom HUD card to the active weapon via `hud.weapon_hud` gives magazine-fed, heat-based, or dual-mode weapons an accurate source-game display the moment a player equips them. Switching back to a stock Super Shotgun restores DOOM 2016's native reticle and ammo readout immediately, while the active Player Skin continues driving the hands and third-person body underneath both weapons.

---

## Packaging Player Skins (`"player_skins"`)

A Player Skin swaps the visual first-person arms and third-person body of one player or the entire lobby without editing `native/generated/decls/entitydef/player/coop.decl`. Register one or more outfits in your mod's `mod.json` under the `"player_skins"` array, pointing each entry at the models your mod folder provides.

```json
{
  "name": "DOOM 3 Weapons & Marine",
  "description": "UAC Marine armor, tactical gloves, and Mars City firearms.",
  "player_skins": [
    {
      "id": "doom3_marine",
      "name": "DOOM 3 Marine",
      "description": "Standard-issue Mars City armor and tactical gloves.",
      "first_person": "meshes/skins/doom3_marine/fp_hands.md6",
      "third_person": "entities/skins/doom3_marine/tp_body",
      "fallback": "default"
    }
  ]
}
```

| Field | Required | Accepted Values & Rules |
|---|---|---|
| `id` | **Yes** | Unique lowercase identifier using letters, digits, hyphens, or underscores (`a-z`, `0-9`, `_`, `-`). |
| `name` | **Yes** | Display label shown in the **Player Skin** node's **Skin** property picker inside DOOM and Studio. |
| `description` | Optional | Short summary displayed in property help text and Workshop details. |
| `first_person` | At least one side | Mod-relative `md6Def` path (without `.decl`) weighted to DOOM 2016's first-person hands skeleton. |
| `third_person` | At least one side | Mod-relative `entityDef` inheriting `player_tp_body_mp`, or a compatible third-person `md6Def` path. |
| `fallback` | Optional | Stock rig used for an omitted side: `"default"` (default multiplayer armor), `"bare_hands"`, or `"praetor"`. |

### Skeleton, Mesh & Character Material Requirements

First-person and third-person player rigs use distinct skeletons in DOOM 2016 so close-up weapon handling and full-body world animations both deform cleanly. Your skin's meshes and materials follow DOOM's character pipeline so every weapon, sync kill, and lighting environment looks right out of the box:

- **First-person (`first_person`):** Point this field at an `md6Def` (such as `meshes/skins/doom3_marine/fp_hands.md6.decl`) weighted to DOOM 2016's first-person hands skeleton (`player/fp_hands.md6`). Because the finger, wrist, forearm-roll, and `righthandattach` joints match the stock rig, both stock DOOM 2016 weapon subwebs and modded `hands_subwebs` drive the new hands directly.
- **Third-person (`third_person`):** Point this field at an `entityDef` inheriting `player_tp_body_mp` (or a compatible `md6Def`) rigged to DOOM's 91-joint multiplayer sync skeleton. Include both the head and torso meshes so third-person cameras, co-op teammates, and Glory Kills render full armor; Snapmap+ adapts the same mesh to the movement skeleton, automatically hides the local player's own head and visor during first-person sync kills so the camera never clips inside the helmet, and rebinds the player's wound FX animator across skin swaps so active gore tags stay attached.
- **Character skin materials (`skinvmtr`):** Give `fp_hands` and `tp_body` surfaces virtual-textured character materials (`ambientprogram "skinvmtr"` or `"snapmapplus/emissive/skinvmtr"`, or Graphics SDK `type layered` / `type recolourable` materials compiled onto `skinvmtr`) backed by a `virtual-textures/` page atlas rather than static-prop `outsidenonvmtr`. Set `surftype_flesh` with subsurface scattering (`sss`) and calibrated specular gloss on exposed skin (and `surftype_metal` on armor plates) so close-up hands and third-person armor match DOOM 2016's character lighting and specular response.

```decl
// entities/skins/doom3_marine/tp_body.decl
{
    inherit = "player_tp_body_mp";
    edit = {
        renderModelInfo = {
            model = "meshes/skins/doom3_marine/tp_body.md6";
        }
    }
}
```

<figure class="guide-shot">
  <img src="/images/modding-weapons-doom3-thirdperson.jpg" alt="Third-person view of the DOOM 3 Marine helmet and back armor facing a DOOM 3 Bruiser and Hell Knight firing across a Grid Room" loading="lazy">
  <figcaption>The <code>doom3_marine</code> Player Skin pairs tactical first-person hands with a full <code>third_person</code> helmet and armor rig visible to cameras and co-op teammates.</figcaption>
</figure>

### Selecting Skins in Maps & Bundling with Weapon Packs

Map authors apply skins without scripts by placing a **Player Skin** logic node (`custom/player_skin`) from the **`*Custom`** Toybox tab and selecting the outfit under **Skin**. In 4-player co-op, each input follows strict activator rules:

- **Per-player inputs (`Apply`, `Reset to Default`):** Affect only the activating player and ignore signals without a player activator (such as timers or props). **On Applied** forwards that original activator to downstream logic only when the input succeeds.
- **Lobby-wide application:** Use **Apply to All Players** (works from Map Start or timers), drive **Apply** through a **For Each Player** iterator, or enable **Apply On Spawn** to dress every player on initial spawn and respawn (if multiple nodes enable **Apply On Spawn**, the last one in map order wins).

Choosing `mods/<salt>/player_skins/doom3_marine` on a **Player Skin** node stores `edit.sh_props.sh_player_skin` and automatically slices only that skin's meshes, materials, and textures into the map without turning on **Use in this map** (see the [Player Guide](/guides/player) for full co-op wiring examples).

<figure class="guide-shot">
  <img src="/images/player-skin-ingame.jpg" alt="Selecting a Player Skin on the *Custom > Player Skin logic node in DOOM" loading="lazy">
  <figcaption>Selecting a modded outfit on the <strong>*Custom &gt; Player Skin</strong> logic node inside DOOM's SnapMap editor.</figcaption>
</figure>

<div class="guide-callout is-tip">
  <p><strong>Bundling outfits inside a weapon pack:</strong> A single <code>mod.json</code> can ship both custom weapons and matching soldier skins, just as Call of Duty: World at War Weapons bundles US Marine, Red Army, and Marine Raider skins alongside 38 firearms. Scope each weapon script with <code>owns("entities/&lt;weapon&gt;")</code> so placing one rifle slices only that rifle, picking one skin on a <strong>Player Skin</strong> node slices only that outfit, and neither pulls unused assets from the rest of the pack into the map.</p>
</div>

<figure class="guide-shot">
  <img src="/images/modding-weapons-waw-wonder.jpg" alt="Firing blue lightning arcs from the World at War Wunderwaffe DG-2 into a Cosmic Baron with Marine Raider hands and a custom 1 | 15 ammo card" loading="lazy">
  <figcaption>A <strong>World at War Marine Raider</strong> Player Skin paired with the <strong>Wunderwaffe DG-2</strong> Wonder Weapon, custom 4-tick reticle, and bottom-right <code>1 | 15</code> ammo card.</figcaption>
</figure>

### Inspecting & Switching Skins in Lua

Server-side scripts share the exact per-player skin selection used by the **Player Skin** logic node and replicate changes to co-op peers automatically. Call `player.skins()` to enumerate every stock and modded skin available in the active map, `ply:skin()` to read a player's active canonical key (or `nil` if gone), `ply:set_skin(key)` to switch outfits (accepting `"default"`, `"bare_hands"`, `"praetor"`, a full `"mods/<salt>/player_skins/<id>"`, or your own mod's `"<id>"` / `"player_skins/<id>"`), and `ply:reset_skin()` to restore stock Default Armor.

```lua
api = 1

on.player_spawn("suit_check", function(ply)
  for _, entry in ipairs(player.skins()) do
    -- entry contains { id = "...", name = "...", mod = "<salt>" (nil for stock skins) }
  end

  -- Inside the owning mod, "doom3_marine" resolves to "mods/<salt>/player_skins/doom3_marine".
  -- Stock keys "default", "bare_hands", and "praetor" are always available.
  if not ply:set_skin("doom3_marine") then
    ply:reset_skin()
  end
end)
```

If an unknown key is passed to `ply:set_skin`, the call returns `false` and keeps the player's current appearance intact. When a player is mid-sync or mid-action, the host records the new skin immediately and swaps the native model as soon as the current action permits.

---

## Authoring Declarative Weapons (`type weapon`)

A single `entities/<name>.decl` file starting with `type weapon` compiles a complete DOOM 2016 weapon family when you press **Refresh** in Studio's **Mods** tab. You write human-readable model, subweb, ammo, timing, and Toybox fields once, add optional `mod <variant_id> { ... }` blocks for weapon-mod variants, and use `edit { ... }` whenever you need direct `idDeclWeapon` overrides.

```decl
// entities/heavy_rifle.decl
{
    type weapon
    name "Heavy Assault Carbine"
    description "Scoped tactical carbine with micro-missile and precision-bolt attachments."
    category "UAC Armory"
    toybox true

    base "weapon/player/heavy_assault_rifle_mp"
    viewmodel "meshes/weapons/heavy_rifle/view.md6"
    worldmodel "meshes/weapons/heavy_rifle/world.md6"
    pickup_model "meshes/weapons/heavy_rifle/pickup.lwo"
    subweb "heavy_rifle"

    ammo "ammo/coop/bullets_large"
    fire_interval 95
    slot 3
    family 120
    secondary none

    fx "effects/weapons/heavy_rifle_1p"
    fx_3rd "effects/weapons/heavy_rifle_3p"
    icon "materials/ui/heavy_rifle_icon"
    play_pickup_animation false
    starting_ammo 90

    edit {
        hasLoopingShootState = true;
        ironSightZoom = {
            hasBlendedZoom = true;
            zoomShootState = "";
            zoomedHandsFOV = 52;
            zoomedFOV = 60;
        }
        sh_props = {
            offensive_capabilities = "RANGE_MEDIUM AUTOMATIC";
        }
    }

    mod micro_missiles {
        name "Heavy Carbine (Micro Missiles)"
        fx "effects/weapons/heavy_rifle_mm_1p"
        toybox false
    }

    mod precision_bolt {
        name "Heavy Carbine (Precision Bolt)"
        fx "effects/weapons/heavy_rifle_pb_1p"
        toybox false
        edit {
            firingInterval = 420;
        }
    }
}
```

From that single file, the `type weapon` compiler emits five linked pieces under your mod's identity (`mods/<salt>/heavy_rifle`). Pressing **Refresh** builds all five declarations together without intermediate scripts or manual string tables:

1. **Primary and variant `weapon` decls:** `generated/decls/weapon/mods/<salt>/heavy_rifle.decl` inheriting `base`, plus child variant `weapon` decls (`heavy_rifle_micro_missiles` and `heavy_rifle_precision_bolt`) that inherit the primary weapon decl and apply their overrides. Setting `toybox false` inside each `mod` block compiles the child `weapon` decl for runtime `ply:swap_weapon_variant(...)` switching while keeping a single clean weapon tile in the Toybox.
2. **Inventory `propItem` decl:** Inherits `weapon/coop/base` with `inventoryDecl` pointing at the compiled weapon declaration.
3. **Static and drop pickup `entityDef`s:** `heavy_rifle_pickup` (inheriting `coop/pickup/default` with `hideOnUse = false`) and `heavy_rifle_drop` (inheriting `coop/pickup/default_drop`) bound to the pickup model and `propItem`.
4. **Placeable SnapMap spawner `entityDef`:** An `idSnapMapGameEntity_Spawner` at `generated/decls/entitydef/mods/<salt>/heavy_rifle.decl` wiring `spawnerEntityPair` (`entityStatic` and `entityPinata`), `useableComponentDecl`, `renderModelToUse`, `lootData`, and `sh_props`.
5. **Toybox tile & `#str_` localization tags:** A `snapEditorEntityDef` row inheriting `weapons/weapon_base` with deterministic `#str_sh_wpn_<hex8>_*` display name, description, and category string keys.

<figure class="guide-shot">
  <img src="/images/modding-weapons-toybox.jpg" alt="DOOM SnapMap Weapons Toybox open with the Wunderwaffe DG-2 tile selected, showing custom weapon icons, description card, and live 3D pickup preview" loading="lazy">
  <figcaption>Compiled <code>type weapon</code> tiles inside DOOM's <strong>Weapons</strong> Toybox with authored icons, description text, and live 3D placement previews.</figcaption>
</figure>

### `type weapon` Field Reference

Every keyword below is validated at build time when you press **Refresh**. An unknown field or out-of-range value stops the build with one plain diagnostic naming the line and the closest valid keyword.

| Keyword | Emitted Engine Target | Purpose & Accepted Values |
|---|---|---|
| `name` / `label` | `displayName`, `displayNameTag` | Display name shown on HUD notices, spawners, and the Toybox tile (plain string or existing `#str_` key). |
| `description` | `description`, `displayDescriptionTag` | Toybox tile subtitle and weapon description string. |
| `category` | `categoryNameTag` | Toybox tab heading; defaults to `#str_snapentity_category_weapons` (**Weapons**) when omitted. |
| `toybox` | Spawner + `snapEditorEntityDef` | `true`/`false` (or `yes`/`no`, default `true`). Controls whether a placeable Toybox pickup chain is generated; also usable per `mod <id>` block. |
| `base` | `inherit` on `weapon` decl | Stock or mod `idDeclWeapon` parent declaration. |
| `viewmodel` | `handsModelMD6` | First-person weapon `md6Def` path. |
| `worldmodel` | `thirdPersonMD6` | Third-person weapon `md6Def` path carried by the player body. |
| `pickup_model` | `renderModelToUse` & pickup `model` | World mesh (`.lwo`, `.bmodel`, or `.md6`) displayed on pickups and Toybox previews; falls back to `worldmodel` when omitted. |
| `subweb` | `subweb_normal` | First-person `fp_hands_mp` animation subweb name driving hands and weapon clips. |
| `ammo` | `initialAmmoDecl` & `validAmmoClips[0]` | Ammo declaration consumed by the weapon. |
| `fire_interval` | `firingInterval` | Positive shot interval in milliseconds (for example `95` for ~630 RPM). |
| `slot` | `weaponSelectionGroup` | Integer `0` through `9`, emitted as `"WEAPONSELECTIONGROUP_<slot>"`. |
| `family` | `snapWeaponFamily` | Non-negative integer or family name controlling SnapMap weapon-slot replacement and Player Loadout grouping. |
| `secondary` | `secondaryFireDecl` | Secondary fire `weapon` decl name, or `none` / `NULL` to clear an inherited stock alt-fire. |
| `fx` / `fx_3rd` | `weaponFX` / `thirdPersonWeaponFX` | First-person and third-person muzzle, shell, and idle `fx` declarations (see [Converters & the Graphics SDK](/guides/modding/converters-and-graphics)). |
| `reticle` | `reticle` | Native `weaponReticle` decl name (leave unset when drawing a scripted crosshair with `require("weapon")` or `require("hud")`). |
| `icon` | `icon`, `iconDetails`, `previewImage` | Material path used for inventory slots and the Toybox tile icon. |
| `play_pickup_animation` / `play_intro` | `useIntroBringUp` & `sh_props` | `true`/`false`; toggles the first-time pickup inspect animation on both the weapon decl and spawner. |
| `starting_ammo` | `sh_props.starting_ammo` | Integer `-1` (weapon default) or `0..1000000` overriding ammo granted on pickup. |
| `edit { ... }` | Merged into `weapon` `edit` | Arbitrary nested `idDeclWeapon` fields (`ironSightZoom`, `fireModeSingle`, `spread`, `kick`, `sh_props`), usable at top level and inside `mod <id>`. |
| `mod <id> { ... }` | Child `<weapon>_<id>` decls | Compiles a child variant inheriting the primary weapon; accepts `name`/`label`, `description`, `secondary`, `fx`, `fx_3rd`, `reticle`, `icon`, `toybox`, `play_pickup_animation`/`play_intro`, `starting_ammo`, and `edit { ... }`. |

### First-Person Rig Hooks in `mod.json`

Custom weapons from external games bring their own viewmodels, mount offsets, animation clips, and frame notifies. Registering three arrays in `mod.json` lets Snapmap+ merge your weapon rigs onto DOOM 2016's hands and multiplayer body at serve time without touching stock files or colliding with other active weapon mods:

```json
{
  "name": "UAC Heavy Armory",
  "description": "Custom carbines and launchers with additive first-person subwebs.",
  "hands_subwebs": [
    "decls/hands_subweb/heavy_rifle.decl"
  ],
  "attachment_tags": [
    "mods/k8m2p4rx/meshes/weapons/heavy_rifle/hands_carrier.md6",
    "mods/k8m2p4rx/meshes/weapons/heavy_rifle/body_carrier.md6"
  ],
  "animation_events": [
    "mods/k8m2p4rx/meshes/weapons/heavy_rifle/hands_carrier.md6"
  ]
}
```

- **`"hands_subwebs"`:** Lists fragment files stored under `decls/hands_subweb/<name>.decl`. Inside each fragment, `modelIndex = 0` refers to the player's hands and `modelIndex = 1..K` refer to the weapon models declared in `modelInfos`. At serve time, Snapmap+ composes every active mod's fragments onto `player/fp_hands_mp` (and `fp_hands_mp_d1`), remaps model indices without collisions, generates all `bringdown` to `bringup` and `bringup_intro` weapon-switch edges across the web, and links each weapon decl naming that `subweb` so map slicing carries only the fragments and `.bmd6anim` clips of placed weapons.
- **`"attachment_tags"`:** Lists carrier `md6Def` names in your mod (`mods/<salt>/<path>.md6`) that start with `init { inherit "player/fp_hands.md6" }` (for first-person hands) or the third-person player `md6Def` and supply a `props { prop "mods/<salt>/meshes/weapons/heavy_rifle/view.md6" { tag "right_hand" { trans ( x y z ) rot ( x y z w ) parent "righthandattach" } } }` block. DOOM reads those mount tags to attach your viewmodel and worldmodel cleanly, while muzzle and brass ejection tags (`tag_flash`, `tag_brass`) stay directly on the weapon's own `view.md6.decl` and `world.md6.decl`.
- **`"animation_events"`:** Lists carrier `md6Def` names in your mod that inherit the target player or weapon model and declare `events { anim "md6/mods/<salt>/animations/<clip>.md6anim" { event ... } }` blocks. Frame-accurate notifies such as `ae_fireWeaponRight` and `ae_soundWeapon` fire on your mod's retargeted clips without editing stock `fp_hands.md6`.

### Magazine Reserve Ammo, Player Loadouts & Critical Headshots

Custom weapons with removable magazines and source-game precision damage work natively across SnapMap pickups, **Player Loadout** nodes, and both hitscan and physical projectile firing paths without per-map workaround scripts:

- **Magazine reserve ammo & `Player Loadout`:** Set `noAmmoCache = false`, `infiniteAmmo = false`, `initialAmmoDecl`, and `validAmmoClips` (`validAmmoDecl`, `clipType`, `clipSize`) on your weapon declaration. Whether a player collects a placed pickup, receives the gun from `ply:give_weapon(...)`, or spawns through a SnapMap **Player Loadout** (`Give Loadout`) node, Snapmap+ checks the weapon decl's own `infiniteAmmo` flag and automatically grants the starting reserve `idAmmoItem` stack alongside the loaded magazine clip, replicates the magazine state to co-op owners, registers the ammo decl with SnapMap's universal ammo refill pools, populates the Weapon Wheel and gamepad QuickFlip, and wires native <kbd>R</kbd> reload plus empty-clip auto-reload. Assigning a unique `family` integer (`1..16383`) keeps the weapon distinct inside **Player Loadout** slot pickers.
- **2x critical headshots (hitscan & physical projectiles):** Set `headshotAddDamageScale = 1` inside `edit.damageParms` on direct-hit damage declarations, and keep `headshotAddDamageScale = 0` on splash or AOE damage declarations so blasts never multiply off a head sphere. When paired with an enemy's `head` `hitTestGroup` (`damageScale = 2`), head hits deal exact `2.0x` damage and pop yellow critical damage numbers. In stock DOOM 2016, convex physical `idProjectile` sweeps stop against `CONTENTS_AI` before reaching skeletal hit-test spheres; Snapmap+ automatically upgrades direct `idProjectile` hits (and scripted `damage_hit` calls carrying `point` or `from`) at impact via a centerline `CONTENTS_SHOTCLIP` point trace so rockets, plasma bolts, and slow rounds resolve head and weakpoint spheres just like hitscan bullets.

```decl
// decls/damage/heavy_rifle_direct.decl (direct hit: 2.0x yellow crit on head)
{
    inherit = "damage/player/coop/loadout/heavy_assault_rifle_mp";
    edit = {
        damageParms = {
            minDamage = 28;
            maxDamage = 28;
            headshotAddDamageScale = 1;
        }
    }
}

// decls/damage/heavy_rifle_splash.decl (AOE blast: never head-multiplied)
{
    inherit = "damage/player/coop/loadout/rocket_launcher_mp_splash";
    edit = {
        damageParms = {
            minDamage = 45;
            maxDamage = 90;
            headshotAddDamageScale = 0;
        }
    }
}
```

### Looping Fire Aiming, Pickup Properties & AI Weapon Tags

Automatic firearms that loop a firing state (`hasLoopingShootState = true`) keep responsive iron-sight transitions when you pair `ironSightZoom.hasBlendedZoom = true` with an empty `ironSightZoom.zoomShootState = ""` inside `edit { ... }`. Author hip and sighted poses inside the same `shootstate` blend tree driven by `zoomPCT`, and players can enter or leave sights mid-burst while the firing cycle continues uninterrupted. Scripts that need source-game aim-down-sights speeds can also call `ply:retime_weapon_zoom(enter_ms, exit_ms)` each camera frame while the weapon is equipped.

Standard Toybox weapon tiles place an `idSnapMapGameEntity_Spawner` whose `renderModelToUse` field drives the 3D editor preview and exposes SnapMap's respawn timer and player-filter property sheets. If you author a custom tile that places an `idProp2` pickup directly, its preview reads `renderModelInfo.model` and stores pickup presentation in `lootStyle`, omitting spawner-only respawn fields. For custom weapons that bots or ported demons should evaluate tactically, set space-separated capability tags in `edit.sh_props.offensive_capabilities` (such as `"RANGE_MEDIUM AUTOMATIC"` or `"RANGE_SHORT MELEE"`); Snapmap+ captures `sh_props` on pickup, preserves them across variant swaps, and exposes them to scripts and Enemy SDK targeters (see [Custom Demons & the Enemy SDK](/guides/modding/demons)) through `ply:weapon_prop("offensive_capabilities")`.

---

## Scripting Weapon Mechanics (`require("weapon")`, `combat`, & Audio)

When a weapon needs custom projectiles, reload logic, melee bayonets, weapon-mod attachments, or heat and charge meters, add a script in `scripts/<weapon>.lua`. Declare `api = 1` at the top and mark ownership with `owns("entities/<weapon>")` so the script and every asset it names travel only with maps that place that weapon pickup. See [Lua Engine API & Domain Kits](/guides/modding/api) for the complete `weapon`, `combat`, `player`, and `audio` call tables.

### Recipe A: Reloadable Projectile & Gore-Aware Weapon

This script binds to `entities/grenade_rifle.decl`, shapes launched grenades with `on.weapon_projectile`, inspects first-person `idHands` and muzzle transforms, and routes bayonet or blast hits through `require("combat").damage_hit`. Mapping hits to stock DOOM 2016 damage archetypes (`rifle`, `shotgun`, `super_shotgun`, `plasma`, `rocket`, `gauss`, `melee`, `heavy_melee`, `chainsaw`, `bfg`) drives authentic directional gore wounds, falters, Glory Kill staggers, weakpoint breaks, and gibs on every stock and modded demon without writing per-enemy damage declarations.

```lua
-- scripts/grenade_rifle.lua
api = 1
owns("entities/grenade_rifle")

local weapon = require("weapon")
local combat = require("combat")

-- Shape mod-owned projectiles immediately after native launch on the host.
on.weapon_projectile("grenade_rifle_arc", function(ply, shot, decl)
  if decl ~= "bullets/rifle_grenade" then return end
  shot:set_gravity(800)

  -- Optional homing assist toward an enemies-in-cone target after 0.15s:
  after(0.15, function()
    if not shot:exists() or not ply:exists() then return end
    local origin, fwd = ply:weapon_muzzle_pos()
    if not origin or not fwd then return end
    local targets = combat.cone_hits(origin, fwd, 1800, 18, { ignore = ply, los = true })
    if targets[1] then
      shot:steer(targets[1].entity, 1350)
    end
  end)
end)

weapon.register("grenade_rifle", {
  cooldown = 0.22,
  alt_cooldown = 0.75,
  archetype = "rifle",
  gore = "default",

  on_deploy = function(ply)
    local hands = ply:hands()
    if hands and hands:exists() then
      -- hands is the player's live idHands handle; ply:hands_state() reads active animWeb node.
      local st = ply:hands_state()
      if st and st.node == "bringup_intro" then
        audio.play_wav("grenade_rifle_safety.wav", { entity = ply, volume = 0.85 })
      end
    end
  end,

  -- Alt-fire performs a quick bayonet slash with authentic heavy-melee falter and gore.
  alt_fire = function(ply)
    ply:hands_play_action("*/melee", { interrupt_path = 2, interrupt_blend = 1 })

    -- Read 1P muzzle pose (or use body:tag_frame("tag_flash") on 3P animated entities).
    local _, fwd = ply:weapon_muzzle_pos()
    combat.swing(ply, {
      dir = fwd,
      range = 108,
      radius = 26,
      amount = 95,
      archetype = "heavy_melee",
      gore = "chainsaw",
      falter = true,
    })
  end,
})
```

`on.weapon_projectile` runs only for projectile declarations belonging to your mod (such as `decls/projectile/bullets/rifle_grenade.decl`, passed as `"bullets/rifle_grenade"`), and scripts can also detonate a live round at any moment with `shot:explode()`. Always guard delayed timer callbacks with `shot:exists()` before steering or detonating a projectile on a later frame.

<figure class="guide-shot">
  <img src="/images/modding-weapons-mid-reload-hud.jpg" alt="First-person World at War US Marine hands gripping a PPSh-41 drum magazine mid-reload with a 53 | 355 bottom-right HUD counter" loading="lazy">
  <figcaption>Additive <code>hands_subwebs</code> driving a first-person <strong>PPSh-41</strong> drum reload over a World at War US Marine skin while the bottom-right card tracks <code>53 | 355</code>.</figcaption>
</figure>

### Recipe B: Multi-Mod Weapon with Alt-Fire & Submesh Attachments

Passing a `mods = { ... }` table to `weapon.register` turns a `type weapon` family with `mod <variant_id>` blocks into a multi-mode firearm. Pressing the swap button (here <kbd>R</kbd> via `mod_swap_button = "RELOAD"`) switches the active child `weapon` declaration with `ply:swap_weapon_variant`, preserves ammo, plays the `"mod_swap"` first-person hands action, toggles physical scope or missile-rack submeshes on the viewmodel via `ply:weapon_set_submesh`, and swaps the active alt-fire and custom crosshair.

```lua
-- scripts/heavy_rifle.lua
api = 1
owns("entities/heavy_rifle")

local weapon = require("weapon")

weapon.register("heavy_rifle", {
  mod_swap_button = "RELOAD",
  mod_swap_cooldown = 0.35,
  hide_stock_reticle = true,
  heat_decay = 0.40,
  overheat_cooldown = 1.4,

  mods = {
    {
      name = "micro_missiles",
      label = "MICRO MISSILES",
      decl = "heavy_rifle_micro_missiles",
      submeshes = { mod_missiles = true, mod_scope = false },
      hands_action = "mod_swap",
      archetype = "rocket",
      gore = "rocket",
      alt_cooldown = 0.16,
      alt_fire = function(ply, active, cmd, swep)
        if swep:is_overheated(ply) then return end
        local muzzle, fwd = ply:weapon_muzzle_pos()
        if not muzzle or not fwd then return end
        swep:add_heat(0.24, ply)
        swep:hitscan(ply, { range = 3200, amount = 48 })
        audio.post_event("play_heavy_rifle_missile", ply)
      end,
      reticle = { gap = 8, length = 10, arc_radius = 22, arc_source = "heat" },
    },
    {
      name = "precision_bolt",
      label = "PRECISION BOLT",
      decl = "heavy_rifle_precision_bolt",
      submeshes = { mod_missiles = false, mod_scope = true },
      hands_action = "mod_swap",
      archetype = "gauss",
      gore = "gauss",
      charge_rate = 1.25,
      charge_decay = 0.8,
      alt_cooldown = 0.85,
      alt_fire = function(ply, active, cmd, swep)
        if swep:charge(ply) < 1.0 then return end
        swep:set_charge(0, ply)
        swep:hitscan(ply, { range = 8192, amount = 180, radius = 4 })
        ply:set_view_kick({ pitch = -2.4, fov = 3.0 })
        audio.post_event("play_heavy_rifle_bolt", ply)
      end,
      reticle = { gap = 4, length = 14, dot_radius = 2, ring_radius = 18 },
    },
  },
})
```

`weapon.register` stores cooldowns, active mod indices, button edges, heat, overheat lockouts, and charge fractions in a weak-keyed per-player table so four co-op players wielding the same rifle never share state. Submesh visibility changes made by `ply:weapon_set_submesh` are tracked per player and restored automatically when the map unloads.

### Recipe C: Gravity-Gun & Physics Capture (`weapon.tractor_beam`)

Build tractor-beam and gravity-gun weapons (such as DOOM 3: Resurrection of Evil's Ionized Plasma Levitator / Grabber) on the server with `weapon.tractor_beam(options)`. One controller serves every co-op player wielding the weapon while tracking claimed targets internally so two players cannot pull the same object at once.

| Method / Option | Purpose & Built-In Guarantees |
|---|---|
| `beam:find(owner, eye, forward)` | Scans `physics.entities_near`, prioritizes incoming projectiles over physical bodies, and widens projectile acquisition with `projectile_padding` (default `max(padding, 36)`) and `projectile_angle` (default `angle`) to absorb eye-to-chest aim offsets and trace through the firing demon's hull. |
| `beam:catch(owner, target, now)` | Claims a target. Incoming shots matched by `round(proj)` are removed immediately (`e:remove()`) so the enemy's original fuse and attacker can never misfire while held. Props, barrels, and gore corpses wake physics (`e:wake_physics()`) and disable solid collision while held; opted-in light AI (`actor(ai)`) also enters `e:emp_stun(true, { fx = false })`. |
| `beam:hold(grip, eye, forward, now)` | Sweeps the held bounding box with `physics.trace_box` up to `distance` units ahead of `eye`, smoothly pulling `grip.point` at rate `response` without clipping bodies into walls. Returns `nil` if the target dies or gets pinched against geometry. |
| `beam:release(grip, direction)` | Releases the claim. Passing a normalized `direction` launches a caught shot as a fresh player-credited round via `owner:launch(decl, pos, direction * speed)` (without firing the equipped weapon or spending ammo), or restores solidity, clears `emp_stun`, wakes physics, and hurls physical bodies at `direction * speed`. Passing `nil` drops the object cleanly. |

```lua
-- scripts/grabber.lua
api = 1
owns("entities/grabber")

local weapon = require("weapon")

local grips, thrown = {}, {}

local function is_grabbable_prop(e)
  if e:is_pushable() then return true end
  local cls = (e:class() or ""):lower()
  local def = (e:definition() or ""):lower()
  local is_dynamic = cls:find("^idprop") or cls:find("^idexplosive")
    or cls:find("^idgoreentity") or def:find("barrel", 1, true)
  return is_dynamic and e:physics_body() ~= nil and (e:mass() or 0) > 0
end

local function is_light_ai(ai)
  local def = (ai:definition() or ""):lower()
  return def:find("lostsoul", 1, true) ~= nil or def:find("trite", 1, true) ~= nil
end

local beam = weapon.tractor_beam({
  range = 512,
  distance = 96,
  speed = 1350,
  radius = 96,
  padding = 6,
  angle = 10,
  projectile_padding = 40,
  projectile_angle = 14,
  prop = is_grabbable_prop,
  actor = is_light_ai,
  filter = function(e) return not thrown[e] end,
  round = function(proj)
    -- Map any caught enemy shot to a player-credited return projectile decl.
    local def = (proj:definition() or ""):lower()
    if def:find("rocket", 1, true) then return "bullets/grabber_return_rocket" end
    return "bullets/grabber_return_fireball"
  end,
})

local function player_eye(ply)
  local angles = ply:view_angles()
  local fwd = angles and physics.angle_vectors(angles)
  if not fwd then return nil end
  local _, hi = ply:bounds()
  return ply:position() + physics.vec3(0, 0, hi and hi.z * 0.9 or 64), fwd
end

on.before_player_input("grabber_control", function(ply, cmd)
  if net.is_client() then return end
  local active = ply:active_weapon() or ""
  local held = grips[ply]
  if not active:find("grabber", 1, true) or not ply:alive() then
    if held then
      beam:release(held, nil)
      grips[ply] = nil
    end
    return
  end

  local eye, fwd = player_eye(ply)
  if not eye then return end
  local t = now()
  local down = cmd:held("PRIMARY") and not cmd.inhibited
  cmd:clear_button("PRIMARY")

  if down then
    if not held then
      local target = beam:find(ply, eye, fwd)
      if target then grips[ply] = beam:catch(ply, target, t) end
    elseif not beam:hold(held, eye, fwd, t) then
      beam:release(held, nil)
      grips[ply] = nil
    end
  elseif held then
    grips[ply] = nil
    local launched = beam:release(held, fwd)
    -- Returned projectiles own their collision/damage; track thrown physical bodies for impact credit.
    if launched and not held.round then
      thrown[held.entity] = { owner = ply, kind = held.kind, dir = fwd, expires = t + 2.5 }
    end
  end
end)

on.collide("grabber_impact", function(e, _, hit)
  local rec = thrown[e]
  if not rec then return end
  if now() > rec.expires then
    thrown[e] = nil
    return
  end
  local victim = hit.victim or hit.entity
  if victim == rec.owner or victim == e then return end
  thrown[e] = nil
  if not rec.owner:exists() or not rec.owner:alive() then return end
  if victim and victim:exists() then
    victim:damage_hit({
      amount = 140,
      attacker = rec.owner,
      from = hit.point,
      dir = rec.dir,
      impulse = 1350,
      falter = true,
    })
  end
  if e:exists() and rec.kind == "actor" then
    e:damage_hit({ amount = math.max(140, e:health() or 0), attacker = rec.owner, dir = rec.dir })
  end
end)
```

### Weapon Audio: Wwise Sound Banks vs. Plain `.wav` Files

Snapmap+ supports two isolated audio pipelines for weapon fire, mechanical foley, reload clicks, and distant third-person echoes. Choose Wwise sound banks when porting multi-layered sound shaders, or drop plain `.wav` files into your folder when you want instant spatial playback without building banks:

<div class="guide-cards">
  <div class="guide-card">
    <h4>Wwise Sound Banks (<code>sounds/*.bnk</code> + <code>sounds/*.decl</code>)</h4>
    <p>Name each sound declaration for its Wwise event: <code>sounds/heavy_rifle_bolt.decl</code> triggers <code>play_heavy_rifle_bolt</code> inside your <code>sounds/*.bnk</code> bank. Snapmap+ salt-isolates every mod bank and event ID automatically so names never clash with DOOM 2016 or other mods, and <strong>Refresh</strong> warns if a sound decl names an event missing from your banks.</p>
  </div>
  <div class="guide-card">
    <h4>Zero-Wwise Plain Audio (<code>sounds/*.wav</code> or <code>audio/*.wav</code>)</h4>
    <p>Drop standard PCM <code>.wav</code> files into <code>sounds/</code> or <code>audio/</code> with zero Wwise project setup. Scripts play them through Snapmap+'s 32-voice software PCM mixer in 2D or 3D entity-attached space with live volume, pitch, and distance attenuation controls.</p>
  </div>
</div>

```lua
-- 1. Wwise event or sound shader decl (entity-attached or world-positioned):
audio.post_event("play_heavy_rifle_bolt", ply)
local handle = audio.play_at("heavy_rifle_bolt", muzzle_pos, { min_distance = 120, max_distance = 2400 })

-- 2. Plain .wav file played in 3D space following the firing player:
audio.play_wav("rifle_mag_out.wav", {
  entity = ply,
  volume = 0.9,
  pitch = 1.0,
  min_dist = 80,
  max_dist = 1400,
})
```

If your `type weapon` inherits a stock DOOM `base` weapon whose native fire sound you want to silence or swap dynamically, register `on.before_weapon_sound(key, function(ply, wpn, snd) ... end)`. Return `false` from that filter to mute the stock event, or return a replacement sound declaration name.

---

## Custom Weapon & Player HUDs (`require("hud")`)

Tying a HUD controller to your weapon with `hud.weapon_hud` is the recommended pattern for every weapon pack. Equipping the firearm activates its magazine counter, reload state, custom weapon icon, and source-game crosshair regardless of which Player Skin the player wears. Behind the scenes, `hud.weapon_hud` uses reference-counted per-mod widget suppression (`hud.suppress`) to keep DOOM 2016's stock `weaponinfo` and `reticle` hidden cleanly throughout SnapMap Play while the player is alive and holding a matching weapon, and restores DOOM's native HUD the instant the player switches to a stock weapon, dies, or leaves Play. For whole-map survival overlays or custom health and armor bars, pair or use `hud.player_hud` (which also exposes `ctx.health`, `ctx.max_health`, `ctx.armor`, `ctx.max_armor`, and custom `bindings`).

<figure class="guide-shot">
  <img src="/images/modding-weapons-doom3-hud.jpg" alt="Firing the DOOM 3 Plasma Gun at DOOM 3 demons in a Grid Room with the weapon's 49 digital screen matching the custom bottom-right 49 | 50 Plasma Gun HUD card" loading="lazy">
  <figcaption>The <strong>DOOM 3 Plasma Gun</strong> synchronizes its viewmodel counter (<code>49</code>) with a custom <code>hud.weapon_hud</code> card (<code>49 | 50</code>) while hiding DOOM 2016's stock ammo display and reticle.</figcaption>
</figure>

```lua
-- scripts/heavy_rifle_hud.lua
api = 1
owns("entities/heavy_rifle")

local hud = require("hud")

-- Weapon-scoped HUD card + crosshair: active only while holding heavy_rifle (or its variants).
local rifle_card = hud.weapon_hud({
  key = "heavy_rifle_hud",
  weapons = {
    "heavy_rifle",
    "heavy_rifle_micro_missiles",
    "heavy_rifle_precision_bolt",
  },
  channel = "heavy_rifle",

  -- Replicated from host to remote weapon owners in co-op when state changes:
  extra = function(ply, recipe, active)
    local st = ply:weapon_state() or {}
    return {
      zoomed = (st.zoom_fraction or 0) > 0.5,
      variant = active:find("precision_bolt", 1, true) and "BOLT" or "MISSILE",
    }
  end,

  draw = function(ctx, c)
    local x, y = c:anchor("bottom_right", -232, -92)
    c:rect(x, y, 208, 68, { 0.04, 0.06, 0.09, 0.78 })
    c:outline(x, y, 208, 68, 1, { 0.30, 0.85, 1.00, 0.45 })
    c:text(x + 12, y + 8, "HEAVY CARBINE [" .. (ctx.extra.variant or "STD") .. "]", {
      font = "korataki_rg",
      scale = 0.85,
      color = { 0.72, 0.86, 0.96, 1.0 },
    })

    local readout
    if ctx.reloading then
      readout = "RELOADING"
    else
      local mag = tostring(ctx.loaded or 0)
      if ctx.capacity then mag = mag .. "/" .. tostring(ctx.capacity) end
      readout = ctx.reserve and (mag .. "  |  " .. tostring(ctx.reserve)) or mag
    end
    c:text(x + 12, y + 32, readout, {
      font = "idakagi_semibold",
      scale = 1.35,
      color = ctx.reloading and { 1.0, 0.72, 0.24, 1.0 } or { 0.35, 0.95, 1.0, 1.0 },
    })
  end,

  draw_reticle = function(ctx, c)
    local cx, cy = c:anchor("center")
    local gap = ctx.extra.zoomed and 3 or 8
    local col = { 0.35, 0.95, 1.0, 0.9 }
    c:line(cx - gap - 9, cy, cx - gap, cy, 1.5, col)
    c:line(cx + gap, cy, cx + gap + 9, cy, 1.5, col)
    c:line(cx, cy - gap - 9, cx, cy - gap, 1.5, col)
    c:line(cx, cy + gap, cx, cy + gap + 9, 1.5, col)
    c:circle(cx, cy, 1.5, { color = col, filled = true })
  end,
})

-- Optional map-wide player vitals panel (use in whole-map rule mods):
local vitals_panel = hud.player_hud({
  key = "custom_vitals",
  hide_stock = { "health" },
  bindings = {
    shield_pct = function(ply, ctx)
      if not ctx.max_armor or ctx.max_armor <= 0 then return 0 end
      return math.max(0, math.min(1, (ctx.armor or 0) / ctx.max_armor))
    end,
  },
  draw = function(ctx, c)
    local x, y = c:anchor("bottom_left", 28, -76)
    c:rect(x, y, 196, 52, { 0.04, 0.06, 0.09, 0.78 })
    c:bar(x + 10, y + 10, 176, 12, ctx.shield_pct, { 0.25, 0.80, 1.0, 1.0 }, { 0, 0, 0, 0.55 })
    c:text(x + 10, y + 28, tostring(ctx.health or 0) .. " HP   " .. tostring(ctx.armor or 0) .. " ARMOR", {
      font = "idakagi_semibold",
      scale = 1.0,
    })
  end,
})
```

<div class="guide-callout is-note">
  <p><strong>Built-in card and sight defaults:</strong> Omit <code>draw</code> and pass <code>theme = { title = "HEAVY CARBINE", accent = { 0.3, 1.0, 1.0, 1.0 } }</code> to render the kit's clean default ammo card, or pass <code>reticle = { size = 14, thickness = 1 }</code> (or a <code>material</code> path) instead of <code>draw_reticle</code>. Both handles support <code>:enable()</code>, <code>:disable()</code>, <code>:set_enabled(bool)</code>, <code>:is_enabled()</code>, and <code>:remove()</code>.</p>
</div>

### Drawing on the 720p Aspect-Safe Virtual Canvas

Every `draw(ctx, c, h)` and `draw_reticle(ctx, c, h)` callback receives `c`, an aspect-safe virtual canvas created by `hud.canvas(h, { height = 720, max_aspect = 16 / 9, padding = 0 })`, alongside the raw pixel paint surface `h`. Coordinates on `c` are measured in 720p virtual units: the safe frame narrows proportionally on 16:10 monitors and stays centered without stretching out to the far corners on 21:9 or 32:9 ultrawide displays.

Call `c:anchor(point, dx, dy)` using any of the nine anchor names (`top_left`, `top_center`, `top_right`, `center_left`, `center`, `center_right`, `bottom_left`, `bottom_center`, `bottom_right`), where positive `dx` moves right and positive `dy` moves down. All drawing and text-measurement methods scale thickness and font sizes to the player's actual resolution automatically:

| Canvas Call | Arguments & Behavior |
|---|---|
| `c:rect(x, y, w, h, color)` | Fills a solid rectangle in virtual coordinates using `{ r, g, b, a }` floats (`0..1`). |
| `c:outline(x, y, w, h, thickness, color)` | Strokes a rectangular border with resolution-scaled line thickness. |
| `c:bar(x, y, w, h, fraction, fill, bg)` | Draws a horizontal meter filled from the left by `fraction` (`0..1`). |
| `c:text(x, y, text, opts)` | Renders proportional or fixed text (`scale`, `color`, `align`, and shipped DOOM fonts such as `idakagi_semibold`, `korataki_rg`, `microgrammadbolext`, or `tt_supermolot`). |
| `c:measure(text, opts)` | Returns rendered `width, height` in virtual 720p units for right-aligning or centering dynamic counters. |
| `c:image(x, y, w, h, material, color, uv)` | Draws a mod or stock GUI material quad with optional tint and `{ s1, t1, s2, t2 }` UV crop. |
| `c:image_rot(x, y, w, h, angle_deg, material, color, uv)` | Draws a GUI material rotated by `angle_deg` around its center (ideal for dynamic crosshairs and compasses). |
| `c:line(x1, y1, x2, y2, thickness, color)` | Tessellates a crisp 2D line segment directly into GUI triangles. |
| `c:circle(cx, cy, radius, opts)` | Draws a stroked ring or solid disc (`filled`, `thickness`, `color`, `segments`). |
| `c:arc(cx, cy, radius, start_deg, end_deg, opts)` | Draws a circular heat, charge, or cooldown arc from `start_deg` to `end_deg`. |

When building custom HUD primitives outside `weapon_hud` or `player_hud`, claim stock widget suppression through `hud.suppress(owner_key, { "weaponinfo", "reticle" })` (aliases `"ammo"`, `"crosshair"`, and `"all"` are also accepted), query active kit claims with `hud.is_suppressed(name)`, and release them with `hud.unsuppress(owner_key)` (omitting the widget list releases every claim for that owner). Each mod holds its own suppression mask, Snapmap+ enforces active claims across native HUD updates throughout SnapMap Play, and map end (`on.map_end`) releases every claim automatically. Avoid mixing raw `ui.hide_widget` calls with kit suppression claims on the same widget so multiple controllers share visibility reference counts cleanly.

### Co-op HUD Replication

In co-op sessions, authoritative magazine counts and weapon state live on the host while `on.hud_paint` runs locally on each player's machine. Registering the same `hud.weapon_hud` specification on both host and client peers with a unique stable `channel` (such as `channel = "heavy_rifle"`) enables automatic delta replication over `net` on `"heavy_rifle_state"`.

On each server tick during multiplayer, the host samples `loaded`, `capacity`, `reserve`, `reloading`, and the table returned by `extra(player, recipe, active)` for each remote player holding a matching weapon, sending a packet only when a value changes. Keep `extra(...)` tables small and network-safe (booleans, numbers, strings, and shallow tables up to depth 4), derive smoothly animating timers from timestamps rather than sending per-frame floats, or set `sync = false` when a HUD overlay depends solely on local client state.

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-prev" href="/guides/modding">
    <span class="pager-dir">Previous Page</span>
    <span class="pager-title">1. Overview, Levels 1-3 &amp; Simple Props</span>
  </a>
  <a class="is-next" href="/guides/modding/demons">
    <span class="pager-dir">Next Page</span>
    <span class="pager-title">3. Custom Demons &amp; the Enemy SDK</span>
  </a>
</nav>
