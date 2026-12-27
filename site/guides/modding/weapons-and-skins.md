---
layout: guide
current: modding-guide
title: Custom Weapons, Player Skins & HUDs
description: Building decoupled Player Skins, declarative type weapon families, magazine-fed Player Loadouts, critical headshots, gravity-gun physics capture, and custom source-game HUDs in Snapmap+.
---

# Custom Weapons, Player Skins & HUDs

A player can wear one pack's armor, carry another pack's weapon and choose a third pack's HUD. You can also ship all three in one folder. Start with the piece you want to change.

| To change | Add | Test it with |
|---|---|---|
| Arms or armor | [`player/skins/doom3_marine.decl`](#packaging-player-skins) | **Player Skin** |
| A weapon, pickup and animations | [`entities/heavy_rifle.decl`](#authoring-declarative-weapons-type-weapon) | Its Toybox pickup |
| A reload button or weapon modes | [`scripts/heavy_rifle.lua`](#native-reload-with-weaponclass) | A partly empty magazine or a mode switch |
| The HUD or aiming reticle | [`player/huds/doom3_visor.decl` and `player/crosshairs/doom3_combat.decl`](#hud-themes-crosshairs-and-fonts) | **Player HUD** |

Keep `mod.json` for the pack's listing and identity. Pick a stable lowercase ID for each file. Keep the game-ready meshes, animations, materials, fonts and scripts in their own [asset folders](/guides/modding#top-level-mod-folders). With the pack **Enabled**, place or select one item and check **Map > Installed Mods**. The map carries that choice and the files it needs.

---

## Packaging Player Skins

This outfit has both first-person arms and a third-person body. You can supply just one side and choose a stock fallback for the other. The example expects `meshes/skins/doom3_marine/fp_hands.md6.decl` and the body declaration below.

```decl player/skins/doom3_marine.decl
{
    type player_skin
    name "DOOM 3 Marine"
    description "Mars City armor and tactical gloves."
    first_person "meshes/skins/doom3_marine/fp_hands.md6"
    third_person "entities/skins/doom3_marine/tp_body"
    fallback default
}
```

| Field | Required | Accepted Values & Rules |
|---|---|---|
| Filename | Required | `doom3_marine.decl` gives the skin its ID, `doom3_marine`. Use lowercase letters, digits, hyphens and underscores. |
| `name` | **Yes** | Display label shown in the **Player Skin** node's **Skin** property picker inside DOOM and Studio. |
| `description` | Optional | Short summary displayed in property help text and Workshop details. |
| `first_person` | At least one side | Mod-relative `md6Def` path (without `.decl`) weighted to DOOM 2016's first-person hands skeleton. |
| `third_person` | At least one side | Mod-relative `entityDef` inheriting `player_tp_body_mp`, or a compatible third-person `md6Def` path. |
| `fallback` | Optional | Stock rig used for an omitted side: `"default"` (default multiplayer armor), `"bare_hands"`, or `"praetor"`. |

### Skeleton, Mesh & Character Material Requirements

Choose meshes that follow the stock skeletons. First-person arms need to line up with the weapon. The body must also work in co-op, third-person cameras and synchronized animations.

- **First person** (`first_person`) points to a model definition such as `meshes/skins/doom3_marine/fp_hands.md6`. Weight the mesh to the hands skeleton in `player/fp_hands.md6`. Check the finger, wrist, forearm and `righthandattach` joints with a stock weapon and a custom one.
- **Third person** (`third_person`) can use an entity definition that inherits `player_tp_body_mp` or a compatible model. Include a head and torso rigged to the multiplayer sync skeleton. Try a Glory Kill and check the outfit from a teammate’s view.
- **Character materials** use `skinvmtr` for hands and armor. Match the surface type to the part of the mesh, such as `surftype_metal` for armor. See [character materials](/guides/modding/converters-and-graphics) for virtual textures and recolouring.

```decl entities/skins/doom3_marine/tp_body.decl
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

Choose **DOOM 3 Marine** and wire an event to **Apply**. The map records the selected outfit. You can change the display name without renaming the file.

<figure class="guide-shot">
  <img src="/images/player-skin-ingame.jpg" alt="Selecting a Player Skin on the *Custom > Player Skin logic node in DOOM" loading="lazy">
  <figcaption>Selecting a modded outfit on the <strong>*Custom &gt; Player Skin</strong> logic node inside DOOM's SnapMap editor.</figcaption>
</figure>

**Check the pack one item at a time.** Place a weapon and leave the skin on its stock setting. Verify that the unused outfit stays out of the map. Then choose the custom skin and check your own hands in Play and the third-person body from another player's view.

<figure class="guide-shot">
  <img src="/images/modding-weapons-waw-wonder.jpg" alt="Firing blue lightning arcs from the World at War Wunderwaffe DG-2 into a Cosmic Baron with Marine Raider hands and a custom 1 | 15 ammo card" loading="lazy">
  <figcaption>A <strong>World at War Marine Raider</strong> Player Skin paired with the <strong>Wunderwaffe DG-2</strong> Wonder Weapon, custom 4-tick reticle, and bottom-right <code>1 | 15</code> ammo card.</figcaption>
</figure>

### Inspecting & Switching Skins in Lua

Use a **Player Skin** node for a mapper's choice. The following alternative deliberately applies the outfit on every spawn. It is a shared entry in a pack intended to use this skin throughout the map. Omit this script when players should be able to use just the weapons.

```lua scripts/suit_check.lua
api = 1

on.player_spawn("suit_check", function(ply)
  -- The host applies the selected outfit to the spawning player.
  -- Use the ID from this mod's skin filename.
  -- Stock keys "default", "bare_hands", and "praetor" are always available.
  if not ply:set_skin("doom3_marine") then
    ply:reset_skin()
  end
end)
```

If an unknown key is passed to `ply:set_skin`, the call returns `false` and keeps the player's current appearance intact. When a player is mid-sync or mid-action, the host records the new skin immediately and swaps the native model as soon as the current action permits.

---

## Authoring Declarative Weapons (`type weapon`)

Use one `type weapon` file for the weapon, its pickup and its tile. Omit `family` to get an independent family based on the mod identity and full declaration ID. Use a shared symbolic name such as `family "outpost_rifles"` to group related weapons. Low numeric values can select a stock weapon mask.

This example assumes a compatible parent weapon, your own `decls/ammo/rifle_rounds.decl` and two MD6 model definitions. The short `viewmodel` form is useful with an existing hands graph. For the example's custom firing and reload actions, replace that line with the [clip block](#viewmodel-clips-and-frame-cues) below.

```decl entities/heavy_rifle.decl
{
    type weapon
    name "Heavy Assault Carbine"
    description "Thirty rounds per magazine."
    category "UAC Armory"
    base "weapon/player/coop/loadout/heavy_assault_rifle_mp_base"
    viewmodel "meshes/weapons/heavy_rifle/view.md6"
    worldmodel "meshes/weapons/heavy_rifle/world.md6"
    ammo "decls/ammo/rifle_rounds"
    clip 30
    fire_interval 95
    starting_ammo 90
    slot 3
    secondary none
}
```

Press **Refresh** to build the primary weapon, inventory item, pickup and drop, placeable spawner, Toybox row and display strings. Optional child modes inherit the primary weapon's settings. Pick up the carbine in Play and check its initial ammo before adding Lua.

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
| `viewmodel` | `handsModelMD6` | First-person `.md6` reference or a block with a model, rig and clips. |
| `worldmodel` | `thirdPersonMD6` | Third-person weapon `md6Def` path carried by the player body. |
| `pickup_model` | `renderModelToUse` & pickup `model` | World mesh (`.lwo`, `.bmodel`, or `.md6`) displayed on pickups and Toybox previews; falls back to `worldmodel` when omitted. |
| `subweb` | `subweb_normal` | Name of a hand-authored graph when using the short `viewmodel` form. A structured rig generates its own. |
| `ammo` | `initialAmmoDecl` & `validAmmoClips[0]` | Ammo declaration consumed by the weapon. |
| `clip` | `validAmmoClips[0]` | Positive whole number of rounds per magazine. Requires `ammo`. One round per shot and a full magazine per reload. |
| `fire_interval` | `firingInterval` | Positive shot interval in milliseconds (for example `95` for ~630 RPM). |
| `slot` | `weaponSelectionGroup` | Integer `0` through `9`, emitted as `"WEAPONSELECTIONGROUP_<slot>"`. |
| `family` | `snapWeaponFamily` | Omit for an independent family or supply a shared symbolic name. Older numeric values remain readable. |
| `secondary` | `secondaryFireDecl` | Secondary fire `weapon` decl name, or `none` / `NULL` to clear an inherited stock alt-fire. |
| `fx` / `fx_3rd` | `weaponFX` / `thirdPersonWeaponFX` | First-person and third-person muzzle, shell, and idle `fx` declarations (see [Converters & the Graphics SDK](/guides/modding/converters-and-graphics)). |
| `reticle` | `reticle` | Native `weaponReticle` decl name (leave unset when drawing a scripted crosshair with `require("weapon")` or `require("hud")`). |
| `icon` | `icon`, `iconDetails`, `previewImage` | Material path used for inventory slots and the Toybox tile icon. |
| `play_pickup_animation` / `play_intro` | `useIntroBringUp` & `sh_props` | `true`/`false`; toggles the first-time pickup inspect animation on both the weapon decl and spawner. |
| `starting_ammo` | `sh_props.starting_ammo` | Integer `-1` (weapon default) or `0..1000000` overriding ammo granted on pickup. |
| `edit { ... }` | Merged into `weapon` `edit` | Arbitrary nested `idDeclWeapon` fields (`ironSightZoom`, `fireModeSingle`, `spread`, `kick`, `sh_props`), usable at top level and inside `mod <id>`. |
| `mod <id> { ... }` | Child `<weapon>_<id>` decls | Compiles a child variant inheriting the primary weapon; accepts `name`/`label`, `description`, `secondary`, `fx`, `fx_3rd`, `reticle`, `icon`, `toybox`, `play_pickup_animation`/`play_intro`, `starting_ammo`, and `edit { ... }`. |

### Viewmodel clips and frame cues

Replace just the `viewmodel` line in the carbine declaration with this block. The file label shows where to put it. Keep the outer `type weapon` and its other fields. The example uses custom hand and body models, an animated bolt, a magazine submesh named `mag` and a sound named `decls/sound/rifle_shot`. Omit `hands` and `body` to use the default bases with compatible clips.

```decl entities/heavy_rifle.decl
viewmodel {
    model "meshes/weapons/heavy_rifle/view.md6"
    hands "meshes/weapons/heavy_rifle/hands_carrier.md6"
    body "meshes/weapons/heavy_rifle/body.md6"
    attach righthandattach
    muzzle tag_flash
    clip idle {
        animation "animations/heavy_rifle/idle.md6anim"
        loop yes
    }
    clip shoot {
        animation "animations/heavy_rifle/fire.md6anim"
        view_animation "animations/heavy_rifle/bolt.md6anim"
        fps 30
        at 1 sound "decls/sound/rifle_shot"
        at 1 fire
    }
    clip reload {
        animation "animations/heavy_rifle/reload.md6anim"
        fps 30
        loop no
        at 3 hide mag
        at 7 show mag
        at 8 reload
        at 9 event done
    }
}
```

1. Use [`doomforge convert md6` and `animation`](/guides/modding/converters-and-graphics#common-cli-workflow-examples) to check the attachment joints, action names and clip lengths. The reference `animations/heavy_rifle/fire.md6anim` points to `animations/heavy_rifle/fire.bmd6anim` on disk.
2. Count frames from **1**. At 30 fps, `at 8 reload` transfers ammo about 0.23 seconds into the action. The reload clip in this example needs at least nine frames. **Refresh** checks the clip, positive frame rate and available cooked frame bounds. The compiler converts frames to native indices.
3. Put cues in playback order. `sound`, `fire`, `reload` and `event` run on the hands track. `hide` and `show` take a mesh name. For an effect, use a condition such as `at 2 fx FX_CINEMATIC_5`. If you provide a separate `view_animation` for a state, it receives the visual cues.
4. Test the pickup alone. **Refresh** builds the hands graph, attachment tags and frame events for this weapon. It also finds local graph fragments and carrier models referenced by hand-authored weapons. Keep all three registration lists out of `mod.json` when building a new rig.

### Magazine Reserve Ammo, Player Loadouts & Critical Headshots

Keep the ammo and weapon in the same mod for native magazine handling. In `decls/ammo/rifle_rounds.decl` start with ammo suitable for the weapon's projectile. Set `count` for the reserve grant, `maxCount` for its limit and `sharedAmmoPoolDecl = NULL` to give it a separate pool. Keep projectile, damage and low-ammo settings in the corresponding declarations.

The weapon's `clip 30` sets magazine capacity. `starting_ammo 90` sets the pickup grant. Neither is a timer. Test a pickup and a **Player Loadout** separately, then check an empty magazine and a partial reload with less than a full clip left in reserve.

For different damage on direct and splash hits, keep their damage declarations separate. Connect each one to the appropriate damage path on your projectile. The following examples give the direct hit an additional headshot multiplier and leave splash damage unchanged.

```decl decls/damage/heavy_rifle_direct.decl
{
    inherit = "damage/player/coop/loadout/heavy_assault_rifle_mp_base";
    edit = {
        damageParms = {
            minDamage = 28;
            maxDamage = 28;
            headshotAddDamageScale = 1;
        }
    }
}
```

```decl decls/damage/heavy_rifle_splash.decl
{
    inherit = "damage/player/coop/loadout/rocket_launcher_mp_base_splash";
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

Choose one controller per weapon. Use `weapon.class` for a single weapon with a native magazine. Use `weapon.register` for custom modes, heat or charge meters. Both supply basic HUD data automatically.

### Native reload with `weapon.class`

The carbine already has a magazine and a reload clip. Add an entry to handle the input and observe the native reload.

```lua scripts/heavy_rifle.lua
api = 1
owns("entities/heavy_rifle")

local weapon = require("weapon")
local rifle = weapon.class({
  reload = true,
  on_reload = function(ply, phase, mode, gun)
    if phase == "finish" then
      local loaded, capacity, reserve = ply:weapon_magazine()
      if loaded then print("Carbine", loaded, capacity, reserve) end
    end
  end,
}):bind("heavy_rifle")
```

`owns` keeps the entry with the placed weapon. `:bind` attaches the controller to its ID. Fire a few shots, press **RELOAD** once and check the magazine and reserve in the HUD. The kit requests the hands action and forwards input from a co-op client. The host receives `"start"` and `"finish"`. Native code moves the rounds on the reload cue. Leave inventory changes out of the callback.

### A separate projectile weapon with a melee alt-fire

This example uses `entities/grenade_rifle.decl`, a `bullets/rifle_grenade` projectile and a melee action. Its secondary action is a bayonet strike. Use the preceding class for the carbine's reload.

```lua scripts/grenade_rifle.lua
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

  -- Play the local animation. The host applies the hit.
  alt_fire = function(ply)
    if ply == player.local_player() then
      ply:hands_play_action("*/melee", { interrupt_path = 2, interrupt_blend = 1 })
    end
    if net.is_client() then return end
    local _, fwd = ply:weapon_muzzle_pos()
    if not fwd then return end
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
  <figcaption>A custom hands graph drives a first-person <strong>PPSh-41</strong> drum reload over a World at War US Marine skin while the bottom-right card tracks <code>53 | 355</code>.</figcaption>
</figure>

### Alternate modes and submeshes

For a carbine with two alternate firing modes, add these child declarations inside `entities/heavy_rifle.decl` before its closing brace. The example assumes a model with `mod_missiles` and `mod_scope` submeshes and a `mod_swap` action. Supply your own action or omit `hands_action` if the rig has no mode-switch clip.

```decl entities/heavy_rifle.decl
mod micro_missiles {
    name "Carbine (Micro Missiles)"
    toybox no
}
mod precision_bolt {
    name "Carbine (Precision Bolt)"
    toybox no
    edit {
        firingInterval = 420;
    }
}
```

Replace the single-mode script with the following controller. **ALTFIRE** uses the current mode. **ZOOM** cycles modes on a weapon with no separate zoom function. Choose a different free control if you use sights. Leave **RELOAD** free. This example handles mode changes and meters only. For custom manual reload handling, provide that input separately.

```lua scripts/heavy_rifle.lua
api = 1
owns("entities/heavy_rifle")

local weapon = require("weapon")

weapon.register("heavy_rifle", {
  mod_swap_button = "ZOOM",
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
        if net.is_client() then return end
        swep:hitscan(ply, { range = 3200, amount = 48 })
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
        if net.is_client() then return end
        swep:hitscan(ply, { range = 8192, amount = 180, radius = 4 })
        ply:set_view_kick({ pitch = -2.4, fov = 3.0 })
      end,
      reticle = { gap = 4, length = 14, dot_radius = 2, ring_radius = 18 },
    },
  },
})
```

`weapon.register` stores cooldowns, active mod indices, button edges, heat, overheat lockouts, and charge fractions in a weak-keyed per-player table so four co-op players wielding the same rifle never share state. Submesh visibility changes made by `ply:weapon_set_submesh` are tracked per player and restored automatically when the map unloads.

### Gravity gun and physics capture (`weapon.tractor_beam`)

Build tractor-beam and gravity-gun weapons (such as DOOM 3: Resurrection of Evil's Ionized Plasma Levitator / Grabber) on the server with `weapon.tractor_beam(options)`. One controller serves every co-op player wielding the weapon while tracking claimed targets internally so two players cannot pull the same object at once.

| Method / Option | Purpose & Built-In Guarantees |
|---|---|
| `beam:find(owner, eye, forward)` | Scans `physics.entities_near`, prioritizes incoming projectiles over physical bodies, and widens projectile acquisition with `projectile_padding` (default `max(padding, 36)`) and `projectile_angle` (default `angle`) to absorb eye-to-chest aim offsets and trace through the firing demon's hull. |
| `beam:catch(owner, target, now)` | Claims a target. Incoming shots matched by `round(proj)` are removed immediately (`e:remove()`) so the enemy's original fuse and attacker can never misfire while held. Props, barrels, and gore corpses wake physics (`e:wake_physics()`) and disable solid collision while held; opted-in light AI (`actor(ai)`) also enters `e:emp_stun(true, { fx = false })`. |
| `beam:hold(grip, eye, forward, now)` | Sweeps the held bounding box with `physics.trace_box` up to `distance` units ahead of `eye`, smoothly pulling `grip.point` at rate `response` without clipping bodies into walls. Returns `nil` if the target dies or gets pinched against geometry. |
| `beam:release(grip, direction)` | Releases the claim. Passing a normalized `direction` launches a caught shot as a fresh player-credited round via `owner:launch(decl, pos, direction * speed)` (without firing the equipped weapon or spending ammo), or restores solidity, clears `emp_stun`, wakes physics, and hurls physical bodies at `direction * speed`. Passing `nil` drops the object cleanly. |

```lua scripts/grabber.lua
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

### Weapon audio with sound banks or WAV files

For Wwise, pair a `sounds/*.bnk` bank with a sound declaration for each event. For example, `sounds/heavy_rifle_bolt.decl` refers to `play_heavy_rifle_bolt`. Snapmap+ gives each mod's banks and events private IDs.

For recorded effects, put a PCM WAV in `audio/` or `sounds/` and call `audio.play_wav`. Use `entity` to follow a moving player or `position` for a fixed sound source.

For a local magazine sound, put `rifle_mag_out.wav` in `audio/`. This entry plays it once when the carbine enters its reload action. Skip it if the animation already triggers the same sound.

```lua scripts/heavy_rifle_audio.lua
api = 1
owns("entities/heavy_rifle")
uses("audio/rifle_mag_out.wav")

local was_reloading = false
on.tick("carbine_audio", function()
  local ply = player.local_player()
  local hands = ply and ply:hands_state()
  local reloading = hands and ply:active_weapon() == ui.hud_material("heavy_rifle")
    and (hands.node or ""):find("reload", 1, true) ~= nil
  if reloading and not was_reloading then
    audio.play_wav("rifle_mag_out.wav", { entity = ply, volume = 0.9 })
  end
  was_reloading = reloading
end)
```

If your `type weapon` inherits a stock DOOM `base` weapon whose native fire sound you want to silence or swap dynamically, register `on.before_weapon_sound(key, function(ply, wpn, snd) ... end)`. Return `false` from that filter to mute the stock event, or return a replacement sound declaration name.

---

## Custom Weapon & Player HUDs (`require("hud")`)

### Choose one HUD publisher

`weapon.class` and `weapon.register` already publish basic weapon data. Try the default HUD first, then switch themes on **Player HUD**. Both themes can read the same magazine, heat or charge values.

For a custom readout, configure `hud` on the controller or set `hud = false` there and use one `hud.publish_weapon` entry. This example takes the second approach for a separate `entities/plasma_gun.decl` with a magazine and a custom icon. Give it a unique `channel` of 1 to 14 characters. The host supplies `state` for each wielder. The local theme decides how to draw it.

```lua scripts/plasma_gun_hud.lua
api = 1
owns("entities/plasma_gun")

local hud = require("hud")

hud.publish_weapon({ ["plasma_gun"] = { name = "PLASMA GUN" } }, {
  channel = "d3_plasma",

  state = function(ply, decl, entry)
    local clip, capacity, reserve = ply:weapon_magazine()
    if not clip then return end
    local hs = ply:hands_state() or {}
    return {
      mode = "magazine",
      title = entry.name,
      icon = "materials/hud/d3_plasma_icon",
      clip = clip,
      clip_size = capacity,
      reserve = reserve or 0,
      reloading = (hs.node or ""):find("^reload") ~= nil,
    }
  end,

  -- Optional: runs locally while held (even with the HUD set to No HUD) to drive viewmodel counters.
  viewmodel = function(ctx)
    -- Update diegetic weapon screen shader params from ctx.packet.clip here.
  end,

  -- Optional: custom weapon sight; set exclusive_cursor = true (or fn(ctx)) to override theme sights.
  cursor = function(ctx, c, tokens)
    local cx, cy = c:anchor("center")
    c:circle(cx, cy, 8, { color = tokens.accent or { 0.35, 0.92, 1.0, 0.9 }, thickness = 1.5 })
  end,
})
```

Every published packet uses one of five canonical `mode` contracts so any HUD theme knows how to render it without weapon-specific code:

| Mode | Required & Optional Fields |
|---|---|
| `magazine` | `clip`, `clip_size`, `reserve`, optionally `reserve_max`, `reloading`, and `reload_frac` (`0..1`). |
| `pool` | `count`, `max`, optionally `infinite`. |
| `heat` | `heat` (`0..1`), `overheated`, `cooldown_frac` (`0..1`). |
| `charge` | `charges`, `max_charges`, `progress` (`0..1`), `active`, `ready`. |
| `none` | `title` and optional `icon` (for melee weapons or unarmed tools). |

- **Status accents & auxiliary meters:** All fractions run `0..1`. The default adapter tints amber at 25% remaining and pulses red at zero or overheat; override with `low`, `empty`, or `status_text`. Add an optional `aux` table (`{ kind = "meter", value = 0.6, label = "CELL" }`, or `kind = "pips"` / `"alt_pool"` with `count` and `max`, plus optional `label`, `icon`, and `state`) for secondary fire modes or underbarrel charges.
- **Cross-mod icon safety:** The publisher automatically resolves `icon` and `aux.icon` through `ui.hud_material(...)` so themes from another mod can pass `s.weapon.icon` straight to `c:image(...)`. Wrap stock DOOM materials in `native("...")` when publishing.
- **Controller settings** can include `hud = { state = fn, title = "...", icon = "...", viewmodel = fn, cursor = fn, exclusive_cursor = true }` on either controller.
- **Cursor precedence:** An explicit **Crosshair** selection on the **Player HUD** node always takes priority over weapon cursors. Otherwise, a weapon's `cursor(ctx, c, tokens)` runs when the theme has no `crosshair` slot or when `exclusive_cursor` is `true` (or returns `true` for functional sights such as charge/lock rings).

On **Default (DOOM 2016)**, the kit sends the numbers, alerts and weapon icon to the curved Praetor visor. If the native visor is unavailable, a 2D card takes its place. A custom theme draws the published data in its own `weapon` slot.

<figure class="guide-shot">
  <img src="/images/modding-hud-praetor-visor.jpg" alt="DOOM 3 Plasma Gun displaying 47 / 100 and its silhouette inside DOOM 2016's native 3D curved Praetor weapon visor beside stock bottom-left health and armor" loading="lazy">
  <figcaption>On the <strong>Default (DOOM 2016)</strong> HUD theme, a published <strong>DOOM 3 Plasma Gun</strong> drives DOOM 2016's genuine 3D curved Praetor weapon visor (<code>47 / 100</code>, curved ammo bar, and custom silhouette) automatically via <code>ui.set_native_weapon_hud</code>.</figcaption>
</figure>

### HUD themes, crosshairs and fonts

A mapper can choose the theme and the sight separately on **Player HUD**. Create one file per choice. The ID comes from the filename. Keep the pack name, description, author and tags in `mod.json`.

```decl player/huds/doom3_visor.decl
{
    type hud
    name "DOOM 3 UAC Visor"
    script "scripts/huds/doom3_visor.lua"
    description "Mars City health, armor and weapon displays."
}
```

```decl player/crosshairs/doom3_combat.decl
{
    type crosshair
    name "DOOM 3 Combat Reticle"
    material "materials/d3_combat"
    size 48
}
```

The reticle needs the named material. For a moving sight, replace `material` and `size` with `script "scripts/crosshairs/doom3_combat.lua"`. Begin the script with `api = 1` and check the local selection with `ui.player_hud()` before drawing. The catalog already links each declaration to its entry script. Leave `owns` off those entries. The old `player_skins`, `player_huds` and `crosshairs` arrays still load. Remove a legacy row when moving its ID into `player/`.

For the theme below, put a font you can redistribute at `fonts/consola_bold.ttf`. Press **Refresh** to build the glyph atlas in `.build/`. A `.ttf` or `.otf` file supplies its own ID from the filename. You can also use a stock face or bring a bitmap atlas.

- **Pre-baked bitmap glyph atlases (`fonts/*.json`):** Pair a `.png`, `.tga`, or `.bimage` texture in `fonts/` with a JSON descriptor (`name`, `texture`, `atlas_width`, `atlas_height`, `line_height`, `baseline`, `glyphs` keyed by character or decimal Unicode codepoint with `x`, `y`, `w`, `h`, `advance`, optional `x_off`/`y_off`, and optional `kerning` `[cp_a, cp_b, adjust_px]` arrays).
- **10 resident DOOM 2016 stock font keys:** Scripts can use any local font `id`, a pinned cross-mod path `mods/<salt>/fonts/<id>`, or one of DOOM 2016's 10 resident SnapMap faces: `tt_supermolot`, `tt_supermolot_bold`, `tt_supermolot_light`, `tt_supermolot_thin`, `tt_supermolot_thin_mono`, `eurostileconreg`, `square721_cn_tl`, `square721_ex_tl`, `pragmatica_book`, and `venacti_rg` (legacy keys such as `korataki_rg`, `idakagi_semibold`, `microgrammadbolext`, `uniwars_rg`, and `zero_threes` alias cleanly to resident faces). Set `allow_override = false` on a `text` call to keep a specific face when a map picks a **HUD Font** override.

### Authoring Full HUD Themes (`hud.register_theme`), Abilities & Overlays

Register a theme script with `hud.register_theme(id, spec)`. The kit matches `id` and your mod's salt against the local **Player HUD** selection, initializes private per-theme `state`, routes frame impulses to `on_event` before `update(dt, s, state)`, and automatically hides only the stock DOOM widgets replaced by the `slots` you provide (restoring them cleanly on theme change).

```lua scripts/huds/doom3_visor.lua
api = 1
local hud = require("hud")

hud.register_theme("doom3_visor", {
  virtual_size = { 1280, 720 },
  safe_frame_16_9 = true,
  safe_insets = { left = 18, right = 18, top = 14, bottom = 14 },
  tokens = {
    accent = { 0.32, 0.86, 0.96, 1.0 },
    panel = { 0.03, 0.08, 0.11, 0.78 },
  },

  init = function(state)
    state.flash = 0
  end,

  -- Impulses delivered before update(): damage_taken, hit_confirmed, weapon_pickup, pickup,
  -- kill_feed, notification, speaker_start, speaker_stop, transmission, popup_message,
  -- codex_notify, callout (timestamps in milliseconds).
  on_event = function(ev, s, state)
    if ev.kind == "weapon_pickup" or ev.kind == "pickup" then
      state.flash = 0.35
    end
  end,

  update = function(dt, s, state)
    state.flash = math.max(0, state.flash - dt)
  end,

  -- Implement any subset of the 9 modular slots:
  -- vitals, weapon, abilities, objectives, poi, match, comms, crosshair, weapon_wheel.
  slots = {
    vitals = function(c, s, state)
      local x, y = c:anchor("bottom_left", 0, -56)
      c:quad({ x, y + 6, x + 216, y, x + 210, y + 50, x - 6, y + 56 }, c.tokens.panel)
      c:text(x + 12, y + 12, tostring(s.vitals.health) .. " HP   " .. tostring(s.vitals.armor) .. " AP", {
        font = "consola_bold", scale = 0.72, shear_x = 0.12, tracking = 1, shadow = true,
      })
    end,

    weapon = function(c, s, state)
      local w = s.weapon
      local x, y = c:anchor("bottom_right", -228, -64)
      c:quad({ x + 6, y, x + 228, y + 6, x + 222, y + 62, x, y + 56 }, c.tokens.panel)
      if w.icon then c:image(x + 12, y + 14, 56, 28, w.icon) end
      local count = w.mode == "magazine" and (tostring(w.clip) .. " / " .. tostring(w.reserve))
        or w.mode == "heat" and (tostring(math.floor((1 - w.heat) * 100 + 0.5)) .. "%")
        or tostring(w.count or 0)
      c:text(x + 212, y + 14, count, {
        font = "consola_bold", align = "right", scale = 0.95 + state.flash * 0.25,
        color = c.tokens.accent, shear_x = -0.12, shadow = true,
      })
    end,
  },
})
```

The interactive stock Weapon Wheel stays visible unless your theme implements `slots.weapon_wheel` and draws while `s.weapon.wheel.open` is true. Map 3D **World Text** and the modal **Codex** remain vanilla and independent across all themes.

<figure class="guide-shot">
  <img src="/images/modding-hud-doom3-visor.jpg" alt="DOOM 3 UAC Visor HUD theme displaying bottom-left vitals, SGT. KELLY radio waveform and encrypted transmission, NEW OBJECTIVE timer, SCORE / TIME / TEAM SCORE match bars, 3D POI bracket, and weapon readout while 3D World Text stays vanilla" loading="lazy">
  <figcaption>The <strong>DOOM 3 UAC Visor</strong> theme drives vitals, the <code>SGT. KELLY</code> radio waveform and encrypted transmission, <code>NEW OBJECTIVE</code> timer, <code>SCORE</code> / <code>TIME</code> / <code>TEAM SCORE</code> match bars, 3D POI bracket, and weapon readout simultaneously while 3D <strong>World Text</strong> stays vanilla.</figcaption>
</figure>

<figure class="guide-shot">
  <img src="/images/modding-weapons-doom3-hud.jpg" alt="Firing the DOOM 3 Plasma Gun in a Grid Room with the weapon's 48 digital viewmodel screen synchronized to the DOOM 3 UAC Visor 48 / 100 readout" loading="lazy">
  <figcaption>The <strong>DOOM 3 Plasma Gun</strong> synchronizes its digital viewmodel screen (<code>48</code>) with the <strong>DOOM 3 UAC Visor</strong> readout (<code>48 / 100</code>) through a single <code>hud.publish_weapon</code> telemetry stream.</figcaption>
</figure>

Two additional registration calls let gameplay mods extend **every** active HUD theme without knowing which theme the map chose:

- **`hud.register_ability(id, provider)`:** Registers a local gadget or movement ability provider (`provider(ply, s)` returning `{ label, slot, progress, ready, active, icon, mode }` or `nil` while unavailable). Registered abilities appear automatically inside Default Praetor gadget cells and inside custom themes' `abilities` slot.
- **`hud.register_overlay(id, { layer = "world" | "reticle", draw = fn(c, s, tokens) })`:** Draws additive indicators in either `"world"` (painted before theme slots, ideal for 3D markers using `c:world_to_screen`) or `"reticle"` (painted after the active crosshair, ideal for center-screen mechanic arcs). Both `Minimal` and `No HUD` omit overlays cleanly.

This optional entry follows a separate `entities/dash.decl` pickup. Its gameplay script sets `ply:set_net_var("dash_charge", fraction)` on the host with a value from 0 to 1. The overlay draws a ring if the first point of interest is visible.

```lua scripts/dash_hud.lua
api = 1
owns("entities/dash")
local hud = require("hud")

-- Shared across Default Praetor gadget cells and every custom Player HUD theme:
hud.register_ability("dash", function(ply, s)
  local st = ply and ply:net_var("dash_charge")
  if type(st) ~= "number" then return end
  return { label = "DASH", slot = 1, progress = st, ready = st >= 1 }
end)

-- 3D world-space overlay drawn before theme slots:
hud.register_overlay("poi_ring", {
  layer = "world",
  draw = function(c, s, tokens)
    local p = s.pois and s.pois[1]
    if not p or p.occluded then return end
    local x, y, visible = c:world_to_screen(physics.vec3(p.x, p.y, p.z))
    if visible then
      c:circle(x, y, 10, { color = tokens.accent or { 1, 1, 1, 0.9 }, thickness = 1.5 })
    end
  end,
})
```

### Retained Weapon Cards & Scoped Overlays (`hud.weapon_hud` & `hud.player_hud`)

Use `hud.weapon_hud` for a weapon-specific card or `hud.player_hud` for a map overlay. These controllers can synchronize their own data in co-op and hide the stock widgets they replace. For the carbine below, turn off the controller's automatic card with `hud = false` and leave out any separate publisher. Choose this option when you want to draw the card yourself.

```lua scripts/heavy_rifle_hud.lua
api = 1
owns("entities/heavy_rifle")

local hud = require("hud")

-- Weapon-scoped retained card + crosshair: active only while holding heavy_rifle (or its variants).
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
      variant = active:find("precision_bolt", 1, true) and "BOLT"
        or active:find("micro_missiles", 1, true) and "MISSILE" or "STD",
    }
  end,

  draw = function(ctx, c)
    local x, y = c:anchor("bottom_right", -232, -92)
    c:rect(x, y, 208, 68, { 0.04, 0.06, 0.09, 0.78 })
    c:outline(x, y, 208, 68, 1, { 0.30, 0.85, 1.00, 0.45 })
    c:text(x + 12, y + 8, "HEAVY CARBINE [" .. (ctx.extra.variant or "STD") .. "]", {
      font = "tt_supermolot",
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
      font = "tt_supermolot_bold",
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
      font = "tt_supermolot_bold",
      scale = 1.0,
    })
  end,
})
```

<div class="guide-callout is-note">
  <p><strong>Built-in card and sight defaults:</strong> Omit <code>draw</code> and pass <code>theme = { title = "HEAVY CARBINE", accent = { 0.3, 1.0, 1.0, 1.0 } }</code> to render the kit's clean default ammo card, or pass <code>reticle = { size = 14, thickness = 1 }</code> (or a <code>material</code> path) instead of <code>draw_reticle</code>. All theme, ability, overlay, publisher, and controller handles support <code>:remove()</code> (and controllers also expose <code>:enable()</code>, <code>:disable()</code>, <code>:set_enabled(bool)</code>, and <code>:is_enabled()</code>).</p>
</div>

### Drawing on the Aspect-Safe Virtual Canvas

Theme slots, overlays and controller `draw` callbacks receive a virtual canvas `c`. By default it is 720 units high. Its width follows the display, with the safe frame capped at 16:9. Set `virtual_size = { 1280, 720 }` for an explicit design size. On wider displays, anchor text and counters in the safe frame. For a full-screen vignette, draw from `-c.ox` to `c.full_width - c.ox` and `-c.oy` to `c.full_height - c.oy`.

Call `c:anchor(point, dx, dy)` using any of the nine anchor names (`top_left`, `top_center`, `top_right`, `center_left`, `center`, `center_right`, `bottom_left`, `bottom_center`, `bottom_right`), where positive `dx` moves right and positive `dy` moves down. All drawing and text-measurement methods scale thickness and font sizes to the player's actual resolution automatically:

| Canvas Call | Arguments & Behavior |
|---|---|
| `c:rect(x, y, w, h, color)` | Fills a solid rectangle in virtual coordinates using `{ r, g, b, a }` floats (`0..1`). |
| `c:quad(points, color, opts)` | Draws a solid or textured 4-corner quadrilateral (`{ x1, y1, x2, y2, x3, y3, x4, y4 }` clockwise from top-left; optional `opts.material` and `opts.uv`) for slanted visor plates and perspective cards. |
| `c:outline(x, y, w, h, thickness, color)` | Strokes a rectangular border with resolution-scaled line thickness. |
| `c:bar(x, y, w, h, fraction, fill, bg)` | Draws a horizontal meter filled from the left by `fraction` (`0..1`). |
| `c:text(x, y, text, opts)` | Renders proportional or fixed text (`scale`, `color`, `align`, resident stock fonts such as `tt_supermolot_bold` / `tt_supermolot` / `eurostileconreg` or custom mod fonts, plus `shear_x`, `shear_y`, `tracking`, `shadow`, and `allow_override`). |
| `c:measure(text, opts)` | Returns rendered `width, height` in virtual units (including `tracking`) for right-aligning or centering dynamic counters. |
| `c:image(x, y, w, h, material, color, uv)` | Draws a mod or stock GUI material quad with optional tint and `{ s1, t1, s2, t2 }` UV crop. |
| `c:image_rot(x, y, w, h, angle_deg, material, color, uv)` | Draws a GUI material rotated by `angle_deg` around its center (ideal for dynamic crosshairs and compasses). |
| `c:line(x1, y1, x2, y2, thickness, color)` | Tessellates a crisp 2D line segment directly into GUI triangles. |
| `c:circle(cx, cy, radius, opts)` | Draws a stroked ring or solid disc (`filled`, `thickness`, `color`, `segments`). |
| `c:arc(cx, cy, radius, start_deg, end_deg, opts)` | Draws a circular heat, charge, or cooldown arc from `start_deg` to `end_deg`. |
| `c:world_to_screen(pos)` | Projects a 3D world `vec3` into virtual canvas coordinates `x, y, visible` (returns `nil` when behind the camera). |

When building custom HUD primitives outside `register_theme`, `weapon_hud`, or `player_hud`, claim stock widget suppression through `hud.suppress(owner_key, { "weaponinfo", "reticle" })` (aliases `"ammo"`, `"crosshair"`, and `"all"` are also accepted), query active kit claims with `hud.is_suppressed(name)`, and release them with `hud.unsuppress(owner_key)` (omitting the widget list releases every claim for that owner). Each mod holds its own suppression mask, Snapmap+ enforces active claims across native HUD updates throughout SnapMap Play, and map end (`on.map_end`) releases every claim automatically. Avoid mixing raw `ui.hide_widget` calls with kit suppression claims on the same widget so multiple controllers share visibility reference counts cleanly.

### Co-op HUD Replication

In co-op sessions, authoritative magazine counts and weapon state live on the host while `on.hud_paint` runs locally on each player's machine. Registering the same `hud.publish_weapon` or `hud.weapon_hud` specification on both host and client peers with a unique stable `channel` (1 to 14 characters for `publish_weapon`, such as `"d3_plasma"`) enables automatic delta replication over `net` to each remote wielder.

On each server tick during multiplayer, the host samples changed weapon telemetry (including `extra`) for each remote player holding a matching weapon and transmits only when a value changes. Keep packets and `extra` tables small and network-safe (booleans, numbers, strings, and shallow tables up to depth 4), derive smoothly animating counters from timestamps rather than sending per-frame floats, or set `sync = false` when a display depends solely on local client state. Selections applied through the **`*Custom` > `Player HUD`** logic node replicate automatically from the host to all connected players and late joiners.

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
