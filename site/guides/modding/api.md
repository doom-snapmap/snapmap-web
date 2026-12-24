---
layout: guide
current: modding-guide
title: Lua Engine API & Domain Kits
description: Complete reference for Snapmap+ Lua 5.4 scripting, VS Code autocomplete, realms, hooks, teardown guarantees, the 15 embedded Domain Kits, and all 13 Engine API modules.
---

# Lua Engine API & Domain Kits

## Lua 5.4 Runtime, Autocomplete & Map Isolation

Snapmap+ runs Lua 5.4 on Vulkan and OpenGL. Put scripts in the mod folder alongside the declarations they control. Each mod runs in its own sandbox during Play.

| Path | How it loads |
|---|---|
| `scripts/<id>.lua` | An entry file starts with `api = 1`. Use a separate entry for each placeable object or independent behavior. |
| `scripts/huds/<id>.lua` and `scripts/crosshairs/<id>.lua` | Start with `api = 1` and point the matching `player/huds/` or `player/crosshairs/` declaration's `script` field here. The selected **Player HUD** entry brings the script into the map. |
| `scripts/lib/<id>.lua` | A helper loads on demand through `require("id")`. Use letters, digits, underscores or hyphens. A local library takes priority over a built-in kit with the same name. |

For example, give the [starter crate](/guides/modding#level-1-walkthrough-building-a-simple-props-mod) a brief orange glow when it takes damage. The hook uses the short ID from the declaration filename.

```lua scripts/example_crate.lua
api = 1
owns("entities/example_crate")

on.damage("example_crate", function(crate, hit)
  crate:glow(1.0, 0.45, 0.1, 0.3)
end)
```

Inside the sandbox, scripts have the standard Lua 5.4 `base`, `string`, `table`, `math`, `utf8`, and `coroutine` libraries, `read_data(path)` for reading files packaged inside the mod, and `store.*` for saving persistent data under `%LOCALAPPDATA%\snapmap-plus\`. Filesystem, process, network-socket, and raw-bytecode primitives (`io`, `os`, `debug`, `package`, `dofile`, `loadfile`, `load`, `string.dump`) are omitted so downloaded community maps cannot touch files or processes outside the sandbox.

### Autocomplete for Lua 5.4

Install the [Lua extension for VS Code](https://marketplace.visualstudio.com/items?itemName=sumneko.lua). Copy [`src/sdk/lua/types/`](https://github.com/doom-snapmap/snapmap-plus/tree/main/src/sdk/lua/types) from the matching Snapmap+ version into a workspace folder such as `stubs/types`. Keep the `kits/` subfolder. Its `.d.lua` files describe all 15 modules loaded with `require`, including `weapon.class`. The files alongside it describe engine globals, handles and hooks.

Here the workspace has two neighboring folders, `stubs` and your mod. Open the mod folder and save this configuration there. If you prefer a single file for the kits, replace only `kits/` with [`snapmap-plus.d.lua`](https://github.com/doom-snapmap/snapmap-plus/blob/main/docs/snapmap-plus.d.lua). Loading both copies gives duplicate definitions.

```json .luarc.json
{
  "$schema": "https://raw.githubusercontent.com/LuaLS/vscode-lua/master/setting/schema.json",
  "runtime.version": "Lua 5.4",
  "workspace.checkThirdParty": false,
  "workspace.library": [
    "../stubs/types"
  ]
}
```

### Strict Map Isolation, Watchdog & Teardown

Every scripted mod active in a map runs inside its own isolated Lua 5.4 VM (up to 64 MiB of Lua memory per mod) with three runtime guarantees:

- **Per-mod fault and loop watchdog:** Each callback or entry delivery is guarded by a **5-second wall-clock watchdog** (sampled across VM instructions, string-pattern steps, and table sorts, and non-catchable by `pcall` or `xpcall`). If a script enters an infinite loop, exceeds its memory ceiling, or makes an invalid typed call, Snapmap+ stops only that mod's script VM for the rest of the map, withdraws its hook bindings, and logs `Script stopped: <mod>, scripts\<file>.lua line <n>: ...` to **Mods > Console** and the game console. DOOM and every other mod in the match keep running.
- **Zero idle overhead outside modded Play:** Hook detours track active registrations through atomic counters. When no running script listens to a hook, the detour takes its fast fallthrough path without entering Lua.
- **Automatic map-end teardown:** When Play ends or a map unloads, Snapmap+ runs `on.map_end` handlers, closes every mod VM, removes all `on.*` hooks, flushes the 2D HUD paint queue, retained HUD elements, SWF movies, cursor state, and 3D debug lines, releases camera overrides and third-person `drawviewer` state, stops every Wwise playing ID, spatial sound, custom Wwise game object, and software-mixed PCM/speech voice, restores console variables and lighting environments, and reverts reflected `decl:set` and `handle:set` edits.

---

## Core Concepts: Realms, Handles, Hooks & Slice Directives

### Co-op Split Realms (`server`, `client`, `shared`)

In solo play and on a 4-player co-op listen-host, DOOM runs world simulation and local presentation in the same process. On a remote co-op player's PC, DOOM runs as a presentation client while the host owns entity simulation. Every Engine API call and hook declares its realm:

| Realm | Where it runs | What it covers |
|---|---|---|
| `server` | Solo play and the co-op host (plus remote clients when marked **client-callable**) | Authoritative world simulation: spawning, AI orders, damage, inventory, scoring, and entity state. Rows marked `server` (client-callable) in the module tables below can also be called on remote co-op clients to read replicated state or apply local model overrides. |
| `client` | Every machine with a local player (solo, listen-host, and remote co-op clients) | Local presentation: 2D HUD painting, custom cameras, screen fades, local input events, Wwise events, spatial sounds, and software-mixed PCM/speech voices. |
| `shared` | Every machine identically | Pure math and vector utilities, game clocks, timers and coroutines, localization lookups, local data stores, and co-op networking primitives. |

A `server` row marked **client-callable** has `client_callable = true` in the API definition. There are 213 such calls. A remote player can use those specific calls for operations such as reading replicated state. The host still decides damage, inventory and spawns. A server hook registered on a remote client has no effect.

In shared callbacks such as `on.tick`, use `if net.is_client() then return end` before a host-only action. For state that other players need, use the [networking API](#module-net).

- **Replicated map and entity variables:** Call `net.set_var(key, value)` or `e:set_net_var(key, value)` on the host; read them anywhere with `net.var(key)` / `e:net_var(key)` or react to updates on every peer (including late joiners) with `net.on_var(key, fn)` and `on.net_var(entity, key, fn)`.
- **Typed, directed channels:** Send structured payloads over vanilla-safe wire byte `0x32` with `net.send(target, channel, ...)` and validate incoming argument types and sender direction (`from = "host"` or `from = "client"`) with `net.on(channel, fn, opts)`.

### Script ownership

Which file should travel when someone places just one item from your pack? Put that item's literal path in `owns`. The builder follows the original declaration and the objects it generates. For example, a weapon pickup can lead back to `entities/rifle.decl` even in a pack without skins.

| Directive or call | Purpose |
|---|---|
| `api = 1` | Selects the scripting API at the start of every entry file. |
| `owns("entities/rifle")` or `owns("map-modules/hall")` | Associates the entry with a source. Repeat for several owners. Check the file and line reported on **Refresh** if the name can't be resolved. |
| `uses("audio/shot.wav")` | Keeps an asset the scanner might miss in a computed call. Use a literal prefix such as `uses("effects/boss_")` for a family of assets. It adds dependencies without choosing the script's owner. |
| `decl("<kind>", "<name>")` | Opens a declaration handle (`entitydef`, `damage`, `weapon`, etc.) for `decl:get` / `decl:set` reflection. Literal mod paths passed to `decl(...)` and other asset calls are traced automatically into the map's slice. |
| `native("<doom_path>")` | Wraps a stock DOOM 2016 declaration name as a `game_name` so API calls resolve DOOM's shipped asset even when its path starts with `effects/` or `particles/`. |

**Binding behavior.** A kit's `:bind("guard")` installs callbacks at runtime. The builder can also infer ownership from a literal ID and a direct, unshadowed kit call. It recognizes `enemy.class` and the ground, flight, stationary, turret and boss class constructors followed by `:bind`, `weapon.class(...):bind("rifle")`, `weapon.register("rifle", spec)` and `world.register_module("hall", spec)`. A simple local such as `local weapon_kit = require("weapon")` works too.

**Keeping the selection precise.** Prefer explicit `owns` when wrapping a constructor, computing an ID, rebinding a variable or using global hooks for one item. Literal owners take priority over inference. An entry with no clear owner can travel as shared support. A map-wide rule can intentionally use this behavior.

**Checking a HUD pack.** Give the theme and crosshair separate scripts and point each catalog file at its own entry. Select only the theme on **Player HUD**, then check the map's file list. The theme and its helpers should be present. Switch to just the crosshair and check again. A listener for a particular rifle inside the theme does not make that rifle a map dependency. Each peer should use its own `ui.player_hud()` selection when painting.

### Hook Bus (`on.<hook>` & `on.unhook`)

All callbacks register through the global `on` namespace while your script loads or runs, and tear down automatically at map end:

- **String keys on the engine bus (`on.<hook>(key, fn [, opts])`):** `key` is a string name owned by your mod (such as `"boss_hud"` or `"parry_filter"`). Registering a second time with the same `(hook, key)` replaces the earlier function; passing `nil` instead of `fn` or calling `on.unhook(hook, key)` removes it. Engine-bus hooks accept an optional trailing `opts` table for handler priority or `class` / `def` filtering.
- **Entity-scoped keys (`on.<hook>(entity, fn [, opts])`):** Passing a live entity handle as `key` prepends that entity to the callback parameters and **automatically unhooks** the listener when that entity leaves the map.
- **EntityDef lifecycle hooks (`on.<event>(entitydef, fn)`):** Entity-bus hooks (`on.spawn`, `on.think`, `on.damage`, `on.death`, `on.remove`, `on.pain`, `on.projectile`, `on.hit`, `on.wound`, `on.animation`, `on.frame_event`) run for every live instance spawned from your mod's `entities/<name>.decl`. Calling `on.enemy(entitydef)` returns a dedicated registration table scoped to that enemy's scripted brain.

When multiple active mods in the same map register handlers for the same engine hook, Snapmap+ composes them according to the hook's combine mode:

| Combine mode | How handlers across mods compose |
|---|---|
| `notify` | Every registered handler runs in order; return values are ignored. |
| `filter` | Handlers run in order; each sees the modifications made by earlier handlers and can mutate values or return `false` to cancel the action and skip remaining handlers. |
| `exclusive` | Exactly one handler supplies the answer (`on.camera`, `on.player_anim`, `on.player_move`, `on.weapon_fire`). If two active mods in a map claim the same exclusive hook, **Map > Installed Mods > Choices between mods** (or `sh_mods choose`) lets the map author pick which mod wins first; returning `nil` falls through to the next mod in map order. |

### Typed Entity & Engine Handles (`27` Handle Kinds)

Every handle knows its runtime kind and inherits all methods of its ancestor kinds:

- **Universal methods (`handle:<name>`):** Methods written `handle:exists()`, `handle:class()`, `handle:get(path)`, `handle:set(path, value)`, `handle:fields(path)`, `handle:run_event(name, ...)`, and `handle:queue_event(name, ...)` work on every root handle unless an entry notes `Not on ...`.
- **Entity inheritance tree (`14` kinds):** `entity` -> `animated` -> (`actor` -> `ai`, `player`; plus `mover`, `projectile`), and `entity` -> `camera`, `effect`, `light`, `snapmap_camera`, `speaker`, `timeline`, `trigger`.
- **Engine & resource handles (`13` kinds):** `item` -> `weapon` and `view` -> `damage_view`, alongside standalone roots `ai_manager`, `game_local`, `hands`, `hud_element`, `movie`, `peer`, `physics_body`, `sound`, and `status_effect`.
- **Strict runtime type checks:** Calling a method on the wrong handle kind stops the script with one clear sentence naming the valid kinds and actual engine class, such as `"gravity" is a player and projectile call; this is an idAI2`.

| Kind | Written as | Inherits from | Engine class | What it is |
|---|---|---|---|---|
| `entity` | `e` | root (`idEntity`) | `idEntity` | Any entity in the current map. |
| `animated` | `animated` | `entity` | `idAnimatedEntity` | An entity with an animation stack and a skeletal model. |
| `actor` | `act` | `animated` | `idActor` | A character such as a player or a demon. |
| `ai` | `ai` | `actor` | `idAI2` | A demon or any other AI actor. |
| `player` | `ply` | `actor` | `idPlayer` | A player. |
| `mover` | `mv` | `animated` | `idMover` | A moving platform, lift or other animated mover. |
| `projectile` | `p` | `animated` | `idProjectile` | A projectile in flight. |
| `camera` | `cam` | `entity` | `idCamera` | A map camera that can take control of the local view. |
| `effect` | `fx` | `entity` | `idEntityFx` | A native effect entity identified by its spawn ID. |
| `light` | `lt` | `entity` | `idLight` | A map light, including a SnapMap dynamic point or spot light. |
| `snapmap_camera` | `snapcam` | `entity` | `idSnapMapGameEntity_Camera` | A placed SnapMap camera that supplies its own view. |
| `speaker` | `spk` | `entity` | `idSpeaker` | An entity that plays a sound shader on its voice channel. |
| `timeline` | `tl` | `entity` | `idTarget_Timeline` | A SnapMap Timeline. |
| `trigger` | `trig` | `entity` | `idTrigger` | A trigger that can be enabled or disabled. |
| `ai_manager` | `manager` | root (non-entity) | `idAIManager` | The current map AI manager. |
| `game_local` | `world` | root (non-entity) | `idGameLocal` | The active map and its embedded managers. |
| `hands` | `hands` | root (non-entity) | `idHands` | The first-person hands of a live player. |
| `hud_element` | `elem` | root (non-entity) | `idPlayerHud_ScriptElement` | A retained text or material on the local player HUD. |
| `item` | `i` | root (non-entity) | `idInventoryItem` | An item in the live inventory of its owner. |
| `weapon` | `w` | `item` | `idWeapon` | An inventory weapon, including its inherited item methods. |
| `movie` | `mv` | root (non-entity) | `idSWF` | A private ActionScript movie loaded for this mod. |
| `peer` | `peer` | root (non-entity) | `lobbyUser_t` | A person tracked by lobby user ID for one stay in the session, with a new handle on each return even if the connection or player slot is reused. |
| `physics_body` | `body` | root (non-entity) | `idPhysics` | A zero-based body of an entity, valid while the owner and index still exist. |
| `sound` | `snd` | root (non-entity) | `idSoundWorld_SoundHandle` | One spatial sound started by audio.play_at, valid while the sound world owns its emitter. |
| `status_effect` | `fx` | root (non-entity) | `idStatusEffect` | A condition in the active effect list of a player. |
| `view` | `view` | root (non-entity) | `idClass` | A reflected object valid only while its event handler runs. |
| `damage_view` | `parms` | `view` | `idClass` | Read-only damage parameters valid during the callback. |

### Teardown Classes

Every row in the module tables below declares what state it leaves behind in the **Leaves** column. Map end automatically cleans up every teardown class:

| Class | Meaning & map-end cleanup |
|---|---|
| `none` | Pure query or immediate action; leaves no persistent state behind once it returns. |
| `entity` | Spawns or mutates an entity, inventory item, mover, or SnapMap logic state owned by the running map and destroyed with it. |
| `cvar` | Modifies a console variable; restored to its pre-map value on map end. |
| `decl` | Edits a declaration field (`decl:set`), creates a runtime declaration (`create_decl`), or writes a reflected engine field (`handle:set`); reverted at map end. |
| `audio` | Starts a Wwise event, spatial sound, or software PCM/speech voice, registers a custom Wwise object, or adjusts mixer/bus state; stopped and unregistered at map end. |
| `hud` | Queues 2D HUD shapes/text, 3D debug geometry, retained HUD elements, SWF movies, cursor overrides, stock HUD hide masks, or controller rumble; flushed and restored at map end. |
| `camera` | Overrides the local camera, screen fade, letterbox bars, first-person hands visibility, or first-person tracer visibility; released at map end. |
| `time` | Schedules `after` / `every` / `run` timers, delays `next_think`, pauses solo simulation, or changes time scale / slow motion; cancelled and reset to `1.0` at map end. |
| `hooks` | Registers an `on.*` hook listener or `fsm.*` state-machine callback; unhooked and zeroed at map end. |
| `environment` | Applies a global or box-scoped lighting environment, portal state, or local render parameter; cleared at map end. |
| `net` | Sends a co-op message, replicates a map or entity variable, or registers a `net.on` / `net.on_var` listener; cleared at map end. |
| `command` | Registers a console command or map-local console variable prefixed with the mod's salt; answers that its mod is inactive once the map ends. |

---

## Embedded Lua Domain Kits (`require`)

Snapmap+ compiles **15 Domain Kits** straight into the runtime DLL (6 top-level kits plus 9 Enemy SDK submodules, including the `enemy_placement` alias for `enemy_snapmap`). Load any kit with `require("<name>")`.

<div class="guide-callout is-note">
  <p>Use names like <code>player_kit</code> and <code>weapon_kit</code> for required modules to keep the engine globals <code>player</code> and <code>weapon</code> visible. In a paint callback, <code>hud</code> usually names the drawing surface passed in by <code>on.hud_paint</code>.</p>
</div>

### `require("world")`: Placed Rooms, Mechanisms, Volumes, Lights & Slow Motion

High-level world interaction and placed-module controllers over per-instance Blueprint room frames (`0..7` rotations including mirrors), network-replicated solid movers, synchronous KD-tree spatial queries, dynamic lights, triggers, and simulation time. For complete Blueprint module and world-scripting walkthroughs, see [Custom Modules & World Creation](/guides/modding/modules-and-worlds).

- **Placed Blueprint room controllers & local coordinate transforms:**
  - `world.register_module(name, spec)`: Instantiates an independent `room` controller for every placed copy of `name` (`"arena"`, `"map-modules/arena"`, or full `maps/modules/...decl`) across `on.modules_ready` and `on.modules_end`. Supports `on_ready(room)`, `on_enter(room, actor)`, `on_first_enter(room, ply)`, `on_exit(room, actor, reason)`, `on_empty(room)`, `on_tick(room, dt)` (with optional fixed `interval`), `on_lockdown(room, locked, reason)`, `on_present(room, state)` on co-op clients, `on_remove(room, reason)`, and optional local `cells` or named `zones`. Returns a registration handle with `:remove()` / `:unregister()`.
  - `world.modules([name])`: Lists active placements in build order (`index` zero-based, `name`, `origin`, `rotation` `0..7`, `yaw`, `mirrored`, `basis`, `local_min`, `local_max`, `bounds_min`, `bounds_max`, `instance_id`, `generation`).
  - `room` methods: `room:point(local_pos)`, `room:local_point(world_pos)`, `room:dir(local_vec)`, `room:angles(local_ang)` (reflecting handedness automatically on mirrored rotations `4..7`), `room:box(lo, hi)`, `room:contains(world_pos [, zone])`, `room:entities([filter])`, `room:entity(id_or_name)`, and `room:lockdown(locked [, reason])`.
- **Co-op-replicated room mechanisms, volumes & ambience (`(room, spec)` for room-local coordinates or `(nil, spec)` for world space):**
  - **Solid movers:** `world.mover(room, spec)` (multi-stop `stops` / `path` with `speed` or `duration`, `accel`, `decel`, `loop`, `ping_pong`, `blocked = "stop" | "reverse"`, `:go(i)`, `:start()`, `:stop()`, `:reverse()`), `world.elevator(room, spec)` (queued floor calls up to `queue_limit`, `:go(i)`, `:next()`, `:current_stop()`), `world.door(room, spec)` (single entity or paired `leaves`, `open_offset` / `open_angles`, `auto_open_radius`, `hold_time`, `portal_sound_door`, `:open()`, `:close()`, `:toggle()`, `:set_locked(bool)`), and `world.rotator(room, spec)` (continuous or bounded `axis` + `deg_per_sec` / `angles` spin across 360-degree boundaries).
  - **Travel, hazards, Use & ambience:** `world.hazard_volume(room, spec)` (`damage`, `interval`, `grace`, `actors`, `knockback`, `fx`, `sound`), `world.jump_pad(room, spec)` (trajectory-swept `target` + `flight_time` or `velocity` launch), `world.teleporter(room, spec)` (hull-checked `physics.try_travel` to a world point, callback, or `{ module = "...", instance = i, anchor = {...}, yaw = ... }` across disconnected 0-portal rooms with frame-rotated momentum and arrival re-entry guards), `world.interactable(room, spec)` (authoritative host `USE` check with `reach`, `los`, `hold_time`, `cooldown`, `prompt`, `signal`, `on_use`), and `world.ambience(room, spec)` (room-scoped `environment_area`, `lights` fade/flicker, and sound-BSP `reverb` bus with automatic teardown restore).

- **Event-driven spatial volumes & queries:**
  - `world.volume_watcher(center_or_trigger, half_extents, callbacks)`: Watches either a placed trigger entity (via touch/untouch) or an arbitrary coordinate AABB (via spawn and physics-move checks, including entities already inside at startup). Options in `callbacks`: `on_enter(ent, watcher)`, `on_stay(ent, dt, watcher)`, `on_exit(ent, watcher)`, `filter(ent)`, `interval` (stay tick in seconds, default `0.05`), `content_mask`, `ignore`, `max_results`, `active`, and `exit_on_remove`. Returns a handle with `:is_active()`, `:set_active(enabled)`, `:contains(ent)`, `:inside()`, `:step()`, `:set_bounds(center, half)`, `:pause()`, `:resume()`, and `:remove()`.
  - `world.entities_in_box(center, half_extents [, opts])` and `world.entities_in_sphere(center, radius [, opts])`: Synchronous overlap queries with optional `opts.filter(ent)`, `content_mask`, `ignore`, and `max_results`.
- **Dynamic lights:** `world.set_light_color(ent, r, g, b)` (accepts three numbers or an RGB table), `world.set_light_intensity(ent, intensity)`, `world.set_light_radius(ent, rx [, ry, rz])`, `world.light_on(ent [, fade_time])`, `world.light_off(ent [, fade_time])`, and `world.light_toggle(ent [, fade_time])`.
- **Physics, movers & event filters:** `world.impulse(ent, vec [, point])` (routes players to `ply:add_impulse` and rigid bodies to `e:apply_impulse`), `world.set_velocity(ent, vec)`, `world.set_angular_velocity(ent, vec)`, `world.ragdoll(ent)`, `world.activate(ent [, activator])`, `world.trigger(ent [, activator])`, `world.open(ent [, user])`, `world.close(ent [, user])`, `world.move_to(ent, pos [, duration_s, accel_s, decel_s])`, `world.set_visible(ent, visible)`, `world.on_activate(target, fn)`, and `world.on_touch(target, fn)`.
- **Time, FX & environments:** `world.time_scale([scale])`, `world.slow_mo(scale [, duration_s [, opts]])` (returns a handle with `:stop([immediate])` and auto-restores after `duration_s`), `world.reset_time()`, `world.play_fx(target, where, ...)`, `world.stop_fx(target [, condition])`, `world.set_environment(name [, opts])`, `world.clear_environment()`, and `world.environment_area(name, corner_a, corner_b)`.

This healing zone belongs to a whole-map gameplay pack. It uses fixed world coordinates, so the entry deliberately has no placement owner. Choose **Apply to map** in the pack's **Overview**. To rotate a zone with a Blueprint room, use a [room controller](/guides/modding/modules-and-worlds) instead.

```lua scripts/heal_zone.lua
api = 1
local world = require("world")
local heal_zone

on.map_start(function()
  if net.is_client() then return end
  heal_zone = world.volume_watcher(physics.vec3(0, 0, 48), physics.vec3(96, 96, 48), {
    filter = function(e) return e:is_player() and e:alive() end,
    on_enter = function(ply) ply:glow(0.2, 0.85, 1.0, 0.4) end,
    on_stay = function(ply, dt)
      ply:set_health(math.min(ply:max_health(), ply:health() + 15 * dt))
    end,
    interval = 0.2,
  })
end)

on.map_end(function()
  if heal_zone then heal_zone:remove() end
end)
```

### `require("hud")`: Themes, Weapon Telemetry, Canvases & Retained Widgets

Modular **Player HUD** themes, universal weapon/ability telemetry publishers, resolution-independent 2D/3D virtual canvases, reference-counted stock HUD hiding, and retained screen/world widgets. For complete HUD theme and weapon telemetry walkthroughs, see [Weapons, Player Skins & Custom HUDs](/guides/modding/weapons-and-skins).

- **HUD Modding Framework (themes, telemetry, abilities & overlays):**
  - `hud_kit.register_theme(id, spec)`: Registers a modular **Player HUD** theme matched against the local selection (`virtual_size`, `safe_frame_16_9`, `safe_insets`, `tokens`, `init(state)`, `on_event(ev, s, state)`, `update(dt, s, state)`, and `slots` for `vitals`, `weapon`, `abilities`, `objectives`, `poi`, `match`, `comms`, `crosshair`, and optional `weapon_wheel`). Automatically suppresses and releases stock widgets per implemented slot; returns a handle with `:remove()` / `:unregister()`.
  - `hud_kit.publish_weapon(weapons, spec)` supplies a channel of 1 to 14 characters and a `state(ply, active, entry)` callback that returns the weapon's display data. Use a mode of `"magazine"`, `"pool"`, `"heat"`, `"charge"` or `"none"`. Optional fields include `aux`, `viewmodel(ctx)` and `cursor(ctx, c, tokens)`. The publisher sends changes to the remote owner unless `sync = false`. The default full HUD drives the native Praetor visor. A custom theme draws its own weapon display. The returned handle supports `:is_enabled()`, `:set_enabled(v)`, `:remove()` and `:unregister()`.
  - `hud_kit.register_ability(id, provider)`: Registers a local ability/gadget provider (`provider(ply, s)` returning `{ label, slot, progress, ready, active, icon, mode }` or `nil`) shared with both Default Praetor gadget cells and custom themes; returns `:remove()` / `:unregister()`.
  - `hud_kit.register_overlay(id, spec)`: Registers a `"world"` (painted before theme slots) or `"reticle"` (painted after the active crosshair) overlay `{ layer = "world" | "reticle", draw = fn(c, s, tokens) }`; returns `:remove()` / `:unregister()`.
- **Scoped retained controllers:**
  - `hud_kit.weapon_hud(spec)`: Activates automatically whenever the local player holds a matching weapon (`weapon`, `weapons`, or `resolve(ply, active)`), samples magazine/capacity/reserve/reload state plus optional `extra(ply, recipe, active)` data, replicates changes to remote co-op peers automatically (unless `sync = false`), suppresses stock `weaponinfo` (and `reticle` when drawing a sight), yields its weapon panel when a theme or `publish_weapon` supplies one, and calls `draw(ctx, canvas, h)` and `reticle` / `draw_reticle`. Returns a controller handle with `:enable()`, `:disable()`, `:set_enabled(v)`, `:is_enabled()`, and `:remove()`.
  - `hud_kit.player_hud(spec)`: Full-time local player HUD controller sampling `health`, `max_health`, `armor`, `max_armor`, active weapon state, and custom `bindings = { name = fn(ply, ctx) }`.
- **Virtual canvas & anchors:**
  - `hud_kit.canvas(h [, opts])`: Wraps the `on.hud_paint` surface in a virtual coordinate space (optional `virtual_size`, width follows the display aspect by default, `height` default `720`, `max_aspect` default `16/9`, `safe_frame_16_9`, `safe_insets`, `padding` default `0`) with resolution-scaled methods `:rect`, `:quad`, `:bar`, `:image`, `:image_rot`, `:outline`, `:line`, `:text`, `:measure`, `:circle`, `:arc`, and `:world_to_screen`.
  - `hud_kit.anchor(canvas, point [, dx, dy])` (also `canvas:anchor(...)`): Computes safe-frame coordinates for `top_left`, `top_center`, `top_right`, `center_left`, `center`, `center_right`, `bottom_left`, `bottom_center`, or `bottom_right`.
- **Shared stock widget suppression:** `hud_kit.suppress(owner, widgets)`, `hud_kit.unsuppress(owner [, widgets])`, `hud_kit.is_suppressed(widgets)`, and `hud_kit.WIDGETS` provide owner-counted hiding of stock HUD widgets (`"reticle"` / `"crosshair"`, `"weaponinfo"` / `"ammo"`, `"health"`, `"objectives"`, `"all"`, etc.) so multiple HUD widgets or weapons never clobber each other's restore state.
- **Retained HUD primitives & cursor hit-testing:**
  - `hud_kit.panel(spec)`: Retained rectangular card with background, border, live string/function `title`, custom `draw(h, self)`, and `:hovered()` / `:contains(px, py)` / `:set_rect(...)` / `:remove()`.
  - `hud_kit.bar(spec)`: Retained progress/health/charge bar driven by `fraction` (number or callback) or `value` / `max`, with centered text `label` and border.
  - `hud_kit.reticle(spec)` (aliased as `hud_kit.crosshair`): Centered 4-arm crosshair with dynamic `gap`, center `dot_radius`, outer `ring_radius`, 360-degree charge `arc_fraction`, rotated `material` sprite, `predicate` gating, and `hide_stock = true`.
  - `hud_kit.world_marker(spec)`: Projects a 3D entity, `vec3`, or position callback onto the HUD via `ui.world_to_screen` with optional floating health bar, label, and `clamp_edge = true` off-screen clamping.
  - `hud_kit.stock_element(ply, name [, spec])`: Retained wrapper around `ply:hud_element(name)` (`:set_position`, `:set_uv`, `:set_color`, `:set_material`, `:set_text`, `:set_text_scale`, `:show`, `:destroy`).
  - `hud_kit.cursor_hit_test(x, y, w, h [, cx, cy])` and `hud_kit.cursor_in_circle(cx0, cy0, radius [, cx, cy])`: Hit-tests screen rectangles and circles against `ui.cursor()`.

### `require("combat")`: Damage Archetypes, Gore & Melee Arcs

Weapon-agnostic hit delivery and synchronous melee sweep helpers that trigger native DOOM 2016 demon pain, falter, stagger, weakpoint, and gore reactions without editing stock damage declarations:

- `combat.damage_hit(target, opts)`: Calls `target:damage_hit(opts)` after resolving named damage and gore presets. Options: `amount`, `archetype` (default `"melee"`), `damage` / `damage_decl`, `gore` (preset name, decl path, or `false` / `"none"`), `impulse`, `falter`, `force_gib`, `scale`, `attacker`, `inflictor`, `dir`, and `point`.
- `combat.resolve_archetype(name)` & `combat.archetypes`: Maps preset names (`melee`, `heavy_melee`, `shotgun`, `super_shotgun`, `plasma`, `plasma_stun`, `rocket`, `gauss`, `chainsaw`, `explosive`, `fire`, `bfg`, `rifle` / `har`, `chaingun`, `pistol`) to stock co-op `idDeclDamage` paths.
- `combat.resolve_gore(name)` & `combat.gore_presets`: Maps gore preset names (`none`, `default`, `melee`, `heavy_melee`, `shotgun`, `super_shotgun`, `plasma`, `rocket`, `gauss`, `chainsaw`, `explosive`, `bfg`) to stock `idDeclGoreBehavior` paths.
- `combat.cone_hits(origin, forward, range, half_angle_deg [, opts])`: Finds entities inside a 3D forward cone via `physics.overlap_sphere`, with optional `los = true` line-of-sight trace filtering, returning `{ entity, distance, dot, point }` sorted nearest first.
- `combat.swing(attacker [, opts])`: Runs a synchronous melee capsule sweep (or `half_angle` cone slash) from the attacker's view/facing and applies `combat.damage_hit` to each hit entity, supporting `range` (`96`), `radius` (`24`), `height` (`48`), `hit_set` (multi-frame swing deduplication table), `predicate(ent, hit)`, and `on_hit(rec, landed)`.
- `combat.is_bfg_tendril(hit)`: Returns `true` when a damage record or declaration name comes from a stock BFG tendril arc.

### `require("player")`: Third-Person Camera, Swimming & Action-RPG Kit

Client/server player movement, camera, swimming, and third-person melee combat controllers (bind as `local player_kit = require("player")`):

- `player_kit.third_person_camera([opts])`camera. Collision-traced over-the-shoulder camera over `on.camera` (`distance = 135`, `right = 24`, `up = 16`, `fov`, `wall_pad = 12`, `predicate(ply, view)`, `enabled = true`; enables `drawviewer = true`). Returns `camera.enable()`, `camera.disable()`, `camera.is_enabled()`, `camera.set(patch)`, and `camera.remove()`.
- `player_kit.water_volume(spec)`volume. Axis-aligned 3D swimming and diving volume (`mins`, `maxs`, `surface_band = 1.6`, `on_enter`, `on_exit`) driving native `ply:set_water_level` transitions; returns `volume.is_inside([ply])` and `volume.remove()`.
- `player_kit.dodge([spec])`dodge. Quick directional impulse dodge (`impulse = 9.5`, `lift = 1.5`, `iframes = 0.35`, `cooldown = 0.8`) with `on.before_damage` invulnerability frames; returns `dodge.trigger(ply [, dir_xy])`, `dodge.in_iframes([ply])`, and `dodge.remove()`.
- `player_kit.omni_roll(ply [, dir_yaw [, opts]])` & `player_kit.input_dir_yaw(cam_yaw_deg, forward, right)`: Full 360-degree roll decoupling third-person body yaw (`ply:set_body_yaw`), playing an optional MD6 root-motion clip (`anim`, `root_motion`, `blend_in`, `blend_out`, `rate`) or smooth ease-out velocity curve fallback, enforcing `[iframe_start, iframe_end]` damage immunity, spending optional stamina, and locking fire/move inputs during recovery.
- `player_kit.lock_on(ply [, opts])`lock. Target lock-on controller (`max_range = 700`, `break_range = 875`, `max_angle = 65`, `los`, `face_target = true`, `marker = true`) solving third-person target framing and HUD lock reticles; returns `lock.acquire()`, `lock.clear()`, `lock.toggle()`, `lock.switch(dir)` (`-1` left, `+1` right), `lock.target()`, `lock.is_locked()`, and `lock.remove()`.
- `player_kit.parry_window(ply [, opts])`parry. Timed melee parry window (`startup`, `duration = 0.25`, `riposte_window = 1.2`, `max_range`, `half_angle`, `anim`, `stun_damage`, `stun_archetype`, `on_parry`, `on_miss`) that cancels an incoming hit, falters the attacker, and tracks riposte eligibility via `parry.can_riposte([target])` and `parry.riposte_target()`.
- `player_kit.action_controller(ply [, spec])`: Finite-state `idle` / `roll` / `attack` / `parry` / `stagger` controller with input buffering (`buffer_window = 0.22`), cancel windows (`cancel_after`), and automatic stamina regeneration (`:request(name [, payload])`, `:force_stagger([duration])`, `:state()`, `:is_busy()`, `:stamina()`, `:spend_stamina(cost)`, `:remove()`).

### `require("weapon")`: Scripted Weapons (SWEP), Multi-Mod Switching & Tractor Beam

Co-op-safe scripted weapon controller supporting single-mode custom weapons, multi-mod weapons with variant swaps, submesh toggles, heat/charge meters, custom reticles, and server-side gravity-gun capture (bind as `local weapon_kit = require("weapon")`). For end-to-end weapon declaration and viewmodel recipes, see [Weapons, Player Skins & Custom HUDs](/guides/modding/weapons-and-skins).

- `weapon_kit.class(spec):bind("rifle")` returns a registration handle for one weapon. With `reload = true` a fresh **RELOAD** press requests the reload action. Put the magazine size and ammo in the [weapon declaration](/guides/modding/weapons-and-skins). Native code transfers rounds. The host receives `on_reload(ply, phase, mode, gun)` at `"start"` and `"finish"`. Returning `false` from `on_fire(ply, name, info, gun)` replaces the normal shot.
- Both `class` and `register` supply HUD telemetry. Set `hud = false` if you provide a separate publisher. Call `:unregister()` to remove a registration.
- `weapon_kit.register(def_name, spec)`: Binds deploy, holster, primary fire, secondary/alt-fire, mod-swap input, per-player heat/overheat and charge meters, and custom HUD reticle drawing for `def_name` (and any child `mods[i].decl` variants):
  - **Core callbacks & timing:** `cooldown`, `alt_cooldown`, `alt_button` (default `"ALTFIRE"`), `suppress_alt`, `on_deploy(ply, name, swep)`, `on_variant_deploy(ply, name, swep)`, `on_holster(ply, name, next_name, swep)`, `primary_fire(ply, name, info, swep)` (return `false` to replace the native shot), `alt_fire(ply, name, cmd, swep)` / `secondary_fire`, and `draw_hud(hud, ply, active, swep)`.
  - **Heat, charge, HUD telemetry & reticle:** `heat_per_shot`, `heat_decay`, `overheat_threshold`, `overheat_cooldown`, `overheat_recover`, `on_overheat(ply, swep)`, `charge_rate`, `charge_decay`, `hud` (publishes basic weapon telemetry automatically via `hud.publish_weapon`; pass `{ state = fn, title, icon, channel, viewmodel, cursor, exclusive_cursor }` to customize or `hud = false` to opt out), `reticle` (`true`, config table, or `fn(hud, ply, ctx, swep)`), and `hide_stock_reticle` (auto-enabled when a custom reticle is set).
  - **Multi-mod `mods = { ... }` entries:** `mod_swap_button` (for example `"ZOOM"` on a weapon without zoom, leaving **RELOAD** free), `mod_swap_cooldown`, `initial_mod`, and per-mod tables `{ name, label, decl, submeshes, hands_action, archetype, gore, cooldown, alt_cooldown, heat_per_shot, charge_rate, primary_fire, alt_fire, reticle, on_enter, on_exit }`.
  - **Returned SWEP handle methods:** `:mod([ply])`, `:mod_index([ply])`, `:mod_name([ply])`, `:set_mod(ply, index_or_name)`, `:next_mod(ply)`, `:heat([ply])`, `:set_heat(v [, ply])`, `:add_heat(dv [, ply])`, `:is_overheated([ply])`, `:charge([ply])`, `:set_charge(v [, ply])`, `:add_charge(dv [, ply])`, `:update_meters(dt, charging [, ply])`, `:cooldown_fraction([ply])`, `:damage_hit(ply, target [, opts])`, `:hitscan(ply [, opts])`, and `:unregister()`.
- `weapon_kit.tractor_beam([options])`: Server-side gravity-gun controller (one instance per weapon, shared across wielders) that catches pushable props, opted-in AI actors, and incoming projectiles. Options: `range` (`512`), `distance` (`96`), `speed` (`1200`), `angle` (`10`), `padding` (`4`), `projectile_angle`, `projectile_padding` (at least `36`), `radius` (`96`), `max_speed`, `response` (`18`), `round(entity)` (converts a caught projectile into a relaunchable projectile decl, consuming the original shot immediately), `actor(entity)` (opts in AI targets), `prop(entity)` (overrides `is_pushable()`), and `filter(entity, owner)`. Returns a controller with:
  - `:find(owner, eye, forward)`: Ranks candidate projectiles, props, and opted-in actors in the capture cone with line-of-sight verification.
  - `:catch(owner, target, now)`: Claims the target, removing a caught projectile immediately or waking, zeroing velocity, disabling solidity, and applying silent `emp_stun` on caught AI actors.
  - `:hold(grip, eye, forward, now)`: Box-sweeps ahead of the wielder and smoothly pulls the held object to the clear hold point each tick.
  - `:release(grip [, direction])`: Drops or fires the held object, launching caught rounds via `owner:launch(round, point, direction * speed)` or restoring solidity, clearing `emp_stun`, and applying `set_velocity(direction * speed)` to props and actors.
- `weapon_kit.damage_hit(target, opts)`: Convenience re-export of `combat.damage_hit`.

### `require("enemy")`: Enemy SDK & 9 Submodules

Complete server-authoritative demon brain lifecycle, declarative combat parents, SnapMap encounter integration, DOOM 2016 social-relation targeting, wall/ceiling perching, native weapon fire control, status/pain arbitration, multi-phase boss transitions, and structured telemetry. For full demon porting and custom AI tutorials, see [Custom Demons & AI Brains](/guides/modding/demons).

- **`require("enemy")` (Core lifecycle & combat parent classes):**
  - `enemy.class(spec)` (`:extend(overrides)`, `:bind(def)`, `:state(actor)`) and `enemy.bind(def, spec)`: Binds a scripted brain to `entities/<def>.decl` (skipping brain logic on remote co-op clients while running optional `spec.client` presentation listeners). Lifecycle callbacks: `bind(def)`, `init(actor, state)`, `spawn(actor, state)`, `on_phase(actor, index, state)`, `combat_think(actor, dt, target, state)`, `idle_think(actor, dt, state)` (or unified `think(actor, dt, state)`), `leave_combat(actor, state)`, `suspend(actor, reason, state)`, `resume(actor, previous, state)`, `damage(actor, hit, state)`, `hit(actor, victim, hit, state)`, `pain(actor, reaction, damage, attacker, state)`, `projectile(actor, shot, decl, origin, dir, state)`, `frame(actor, channel, args, state)`, `death(actor, hit, state)`, and `remove(actor, state)`.
  - **Combat parent classes:** `enemy.ground_class(spec)`, `enemy.flight_class(spec)`, `enemy.stationary_class(spec)` (aliased as `enemy.turret_class`), and `enemy.boss_class(spec)` provide ready-to-extend movement, directional `shield = { half_angle, scale, when }`, health `phases`, optional `rotate_attacks = true` (cycles least-recently-used eligible attacks at equal priority), optional `death_anim`, and declarative `attacks = { ... }` rows supporting `priority` (defaults to `1` for `melee`, `0` otherwise), `hull = true` (3D bounding-box separation range/reach), `contact = true` (defers a moving attack's hit until within `reach`), uneven multi-hit `frames` + `fps` with per-hit `hits` tables, and attack kinds `melee`, `charge`, `leap`, `dive`, `projectile` (direct `ai:fire` or ballistic `gravity`/`speed`/`arc` = `"low"` | `"high"`/`lead`/`spread` via `act:launch` + `p:set_gravity`), `bullet` / `hitscan` (hitscan `decl` with optional `spread`, or Lua-traced `pellets` with `spread`, `reach`, `amount` or `damage`, `archetype`, `tracer`, `decal`, and `sound`), `trigger`, `shockwave`, `summon`, and `custom`.
  - **Helpers & utilities:** `enemy.on_spawn(def, fn)` (attaches extra server setup even on inline map-actor behaviors), `enemy.state(actor)`, `enemy.scale_damage(actor, amount)`, `enemy.suspended(actor)`, summoned minion ownership `enemy.own(owner, child [, target])` (optional `target` propagates initial hostility via `enemy_snapmap.inherit_target`), `enemy.disown(owner, child)`, `enemy.helper_ids(owner)` (waits for active sync kills before retiring children), `enemy.phase`, and `enemy.FRAME_EVENTS`.

| Enemy SDK Submodule | Key Exports & Responsibilities |
|---|---|
| `require("enemy_archetype")` | Presence and combat controllers: `ground(spec)`, `flight(spec)` (`fly_offset`, `hover_band`, `orbit`, `clearance`, `fall_gravity`, `death_damage`), `stationary(spec)` / `turret(spec)` (`yaw_limit`, `pitch_limit`, `track_range`, optional `ambush`), `boss(spec)`, `ambush_stationary(adapter, spec)` (`hidden` -> `emerging` -> `active` -> `retracting` burrow/turret state machine with `:provoke(e)`, `:is_active(e)`, `:is_hidden(e)`), and `solve_ballistic_arc(from, to, speed, gravity [, high_arc])` (solves launch velocity `vec3` and flight time in seconds for direct low-arc or mortar `high_arc` trajectories). Drives declarative `attacks` (`melee`, `charge`, `leap`, `dive`, `projectile`, `bullet` / `hitscan`, `trigger`, `shockwave`, `summon`, `custom`) with `priority`, `rotate_attacks`, `hull`, `contact`, `frames`/`hits`, and `death_anim`. |
| `require("enemy_locomotion")` | Pluggable locomotion and wall/ceiling perching: `new(adapter, spec)`, `register(mode, provider)`, `perch_spots(...)`, `flight_goal(adapter, actor, desired, clearance)`, `surface_angles(normal, toward)`, `kind_of(normal)`, and controller methods `:find`, `:find_all`, `:go`, `:tick`, `:arrived`, `:leave`, `:reserve`, `:release`, `:forget`, `:mount`, `:face`, and `:cooldown_left`. |
| `require("enemy_snapmap")` & `require("enemy_placement")` | SnapMap encounter rules and order handoff (`enemy_placement` is an embedded alias returning `enemy_snapmap` so both share the map's encounter index): `of(actor)` (reads live `behavior`, `home`, `health_mod`, `damage_mod`, `damage_scale`, `stagger`, `stagger_at`, `glory_kill_only`, and tile `props`), `placeable(actor)`, `inherit_target(actor, target)`, `acquire(adapter, actor)`, `order_goal(adapter, actor)`, `return_home(actor)` (512-unit `defend` leash), `face_body`, `pursue`, `reclaim`, `teleporting`, and `install(adapter)`. |
| `require("enemy_target")` | Native DOOM 2016 social-relation and team-aware targeting: `relations(adapter, actor, cond)`, `pick(list [, observer])`, `available(adapter, actor, cond)`, `holds(adapter, actor, target, cond)`, `hostile(actor, other)`, `is_ally(actor, other)`, `aimed_at(adapter, actor, target [, cone_deg])`, `aimed_duration(...)`, `weapon_tags(target)`, and `has_offensive_capabilities(target, require_str, exclude_str)` (reads stock weapons or custom `sh_props.offensive_capabilities`). |
| `require("enemy_weapon")` | Engine fire-control wrapper: `equip(actor, item)`, `fire_mode(actor [, mode])` (`MODES`: `HOLDFIRE`, `WEAPON_EXPLICIT_RELEASE`, `WEAPON`, `FIREWHENREADY`, `SPRAYWHENREADY`), `pull(actor [, check])`, `release(actor)`, `trigger(actor, on [, check])`, `pulled(actor)`, `ready(actor)`, `on_target(actor [, test])`, `focus(actor, target [, aim_point])`, `hold(actor [, turn])`, `state(actor)`, `tick(actor, dt)`, `suspend(actor)`, and `clear(actor)`. |
| `require("enemy_status")` | Shared interrupt, BFG tendril stun, and native pain/sync ownership bus: `of(actor)`, `native_control(adapter, actor)`, `native_reason(adapter, actor)`, `policy(actor [, attacker])`, `is_reserved_native(reaction)`, `on_pain(actor, reaction [, duration])`, `apply(actor, kind, duration)`, `cancel(actor, kind)`, `has(actor, kind)`, `active_list(actor)`, `set_cooldown` / `on_cooldown`, `interrupt_reason`, `is_interrupted`, and `can_attack(adapter, actor)`. |
| `require("enemy_phase")` | Ordered per-spawn phase transitions gated on health `below`, open gore `wounds`, `condition(actor, state)`, and completed `sync` interactions: `begin(actor, steps)`, `of(actor)`, `peek(actor)`, `mark(actor, wound_name)`, `below(actor, fraction)`, `busy(actor)`, `update(actor)`, `nonlethal(actor)`, `sync_start(actor, player, sync [, name])`, `sync_end(actor, player, sync [, cancelled])`, `cancel(actor)`, and `clear(actor)`. |
| `require("enemy_probe")` | Structured telemetry wrapper logging pose, tag positions, fire-control state, shots, damage, pain, frame cues, and deaths: `wrap(brain [, opts])` (text `probe ...` lines), `wrap_json(brain [, opts])` (`PROBE_JSON {...}` records), `snapshot(actor)`, and `emit(out, kind, fields [, actor])`. |

---

## Complete Engine API Module Reference (All 13 Modules)

Every call, handle method, and hook in Snapmap+ (`api = 1`) is listed below across all **13 Engine API modules** (**694** calls and **90** hooks — **784** entries across **49** parts). Arguments in `[square brackets]` are optional. Calls written `handle:<name>` work on any handle (unless noted `Not on ...`); calls written `e:`, `ply:`, `ai:`, `w:`, or another prefix from the [handle kinds table](#typed-entity-engine-handles-27-handle-kinds) require a handle of that kind (or a subtype). Rows marked `server` (client-callable) also run on remote 4-player co-op clients.

<div class="guide-cards">
  <div class="guide-card">
    <h4><a href="#module-core"><code>core</code></a> (53 calls, 19 hooks)</h4>
    <p>Clocks, timers, coroutines, reflection, decls, console variables, hooks, and persistent local data stores. Parts: <code>base</code>, <code>event_bus</code>, <code>game</code>, <code>reflect</code>, <code>runtime</code>, <code>store</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-entity"><code>entity</code></a> (41 calls, 9 hooks)</h4>
    <p>Spawning, transforms, health, teams, triggers, usability, damage hits, and entity lifecycle hooks. Parts: <code>actors</code>, <code>combat</code>, <code>entity</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-player"><code>player</code></a> (51 calls, 14 hooks)</h4>
    <p>View cameras, letterbox/fades, player skins, physics impulses, third-person body clips, and per-frame input. Parts: <code>camera</code>, <code>player</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-weapon"><code>weapon</code></a> (69 calls, 19 hooks)</h4>
    <p>Inventory weapons, variants, ammo, submeshes, first-person hands actions, projectiles, burns, and fire hooks. Parts: <code>combat</code>, <code>weapon</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-ai"><code>ai</code></a> (100 calls, 3 hooks)</h4>
    <p>Demon movement, pursuit, targeting, fire control, lasers, flight, gore wounds, bots, navmesh queries, and FSMs. Parts: <code>ai</code>, <code>body</code>, <code>bot</code>, <code>combat</code>, <code>fsm</code>, <code>nav</code>, <code>perception</code>, <code>summon</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-anim"><code>anim</code></a> (28 calls, 0 hooks)</h4>
    <p>Skeletal animation layers, joint queries, surface visibility, damage skins, ragdolls, and shared pose programs. Parts: <code>body</code>, <code>channel</code>, <code>combat</code>, <code>model</code>, <code>pose</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-physics"><code>physics</code></a> (91 calls, 2 hooks)</h4>
    <p>Entity attachments, rigid/articulated bodies, ray/box/capsule traces, KD-tree overlaps, safe actor travel, mover pushers, masks, and vector math. Parts: <code>bind</code>, <code>body</code>, <code>clip</code>, <code>math</code>, <code>world</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-render"><code>render</code></a> (54 calls, 1 hook)</h4>
    <p>Effects, ribbons, beams, world decals, dynamic lights, environment volumes, POI markers, and 3D debug draws. Parts: <code>bind</code>, <code>combat</code>, <code>environment</code>, <code>hud</code>, <code>world</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-ui"><code>ui</code></a> (64 calls, 4 hooks)</h4>
    <p>Immediate 2D HUD painting, Player HUD configs, native 3D Praetor visor control, HUD snapshots/events, stock widget masks, software cursor, key queries, ActionScript SWF movies, and rumble. Parts: <code>hud</code>, <code>input</code>, <code>movie</code>, <code>player</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-audio"><code>audio</code></a> (53 calls, 1 hook)</h4>
    <p>Wwise events, RTPCs, switches, spatial sound handles, sound BSP areas and portals, and 32-voice software PCM / baked speech. Parts: <code>audio</code>, <code>world</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-snapmap"><code>snapmap</code></a> (18 calls, 8 hooks)</h4>
    <p>Custom logic node pins and properties, map variables, Custom Events, Timelines, signals, placed Blueprint modules, and restore points. Parts: <code>node</code>, <code>snapmap</code>, <code>world</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-game"><code>game</code></a> (31 calls, 4 hooks)</h4>
    <p>Difficulty, map settings, match and player states, scoring, simulation clocks, pause, and slow motion. Parts: <code>rules</code>, <code>time</code>.</p>
  </div>
  <div class="guide-card">
    <h4><a href="#module-net"><code>net</code></a> (41 calls, 6 hooks)</h4>
    <p>Co-op realm queries, peer handles, stock SnapMap broadcasts, typed custom channels, and replicated variables. Parts: <code>net</code>, <code>peer</code>.</p>
  </div>
</div>

### Module: core

Clocks, timers, coroutines, reflection, decls, console variables, hooks, and persistent local data stores. (6 parts: `core/base`, `core/event_bus`, `core/game`, `core/reflect`, `core/runtime`, `core/store`; **53** calls, **19** hooks).

#### core/base

The game clock, references to DOOM's own decls, and timers and coroutines that run a script's code later.

`timer`: A handle for work scheduled by after, every or run; keep it to cancel the work.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `now()` | `number` | `shared` | `none` | Returns the game time in seconds since the map started. |
| `native(name)` | `game_name` | `shared` | `none` | Refers to one of DOOM's own decls by name, as opposed to a name from this mod. |
| `uses(prefix)` |  | `shared` | `none` | Says that the script builds names beginning with a prefix while it runs, so a published map carries every file of the mod under that prefix; calling it does nothing. |
| `owns(name)` |  | `shared` | `none` | Tells the builder to include this script with every map that places the named object. |
| `after(seconds, fn)` | `timer` | `shared` | `time` | Calls a function once, after a number of game seconds. |
| `every(seconds, fn)` | `timer` | `shared` | `time` | Calls a function again and again, every number of game seconds, until the timer is cancelled. |
| `run(fn)` | `timer` | `shared` | `time` | Starts a function that can pause itself with wait and carry on later. |
| `wait([seconds])` | `boolean` | `shared` | `time` | Pauses the function started by run for a number of game seconds; calling it anywhere else raises an error. |
| `timer:cancel()` | `boolean` | `shared` | `time` | Cancels the work a timer is waiting to do; cancelling twice does nothing. |
| `timer:active()` | `boolean` | `shared` | `none` | Reports whether this timer still has work scheduled. |
| `clock()` | `number` | `shared` | `none` | Returns monotonic real seconds since this script state started, independent of game speed. |
| `print(...)` |  | `shared` | `none` | Writes a line to this mod's script log and the game console. |
| `warn(...)` |  | `shared` | `none` | Writes a warning with the source location when available to the script log and game console. |
| `text(key)` | `string\|nil` | `shared` | `none` | Looks up a localization key in the game dictionary and then in this mod's strings. |
| `platform()` | `table` | `shared` | `none` | Returns the renderer, game build and active language. |
| `read_data(path)` | `string\|nil` | `shared` | `none` | Reads a file shipped in this mod's package. |

#### core/event_bus

Observes and filters approved events and notices on their receivers.

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.event(name, key, fn [, opts])` |  | `notify` | `shared` | Observes an engine event without changing delivery. |
| `on.before_event(name, key, fn [, opts])` | `boolean\|nil` Return false to stop delivery. | `filter` | `shared` | Filters a cancellable engine event before delivery. |

#### core/game

Calls that reach the whole game: engine and SnapMap events, console variables, map settings, decls and the entity list.

`decl`: The object decl(type, name) returns, with calls to read and write one decl.

`console`: Reads and changes approved map settings and registers commands for this mod.

`events`: Describes engine events and their access rules.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `handle:run_event(name [, ...])` | `any` | `server` | `entity`, `time` | Runs a named engine event on the receiver at once and returns its answer. |
| `handle:queue_event(name [, ...])` | `boolean\|nil` | `server` | `entity`, `time` | Queues a named engine event on the receiver to run later. |
| `events.info(name)` | `table\|nil` | `server` (client-callable) | `none` | Describes the arguments, result, documentation and permitted operations of an engine event. |
| `decl(type, name)` | `decl` | `server` (client-callable) | `none` | Looks up a decl by type and name and returns an object to read and write it. |
| `decl:get([path])` | `any` | `server` (client-callable) | `none` | Reads one of the decl's fields by name. |
| `decl:set(path, value)` | `boolean` | `server` | `decl` | Writes one of the decl's fields by name; the change is put back when the map ends. |
| `decl:fields([path])` | `table` | `server` (client-callable) | `none` | Lists the fields the decl (or the object at a path in it) has. |
| `decl:name()` | `string\|nil` | `server` (client-callable) | `none` | Returns the decl's name. |
| `decl:type()` | `string` | `server` (client-callable) | `none` | Returns the decl's type, as it was named in the call that made it. |
| `decl:exists()` | `boolean` | `server` (client-callable) | `none` | Returns true while the declaration is registered under its original name. |
| `decl:class()` | `string\|nil` | `server` (client-callable) | `none` | Returns the declaration's reflected class when the registry describes it. |
| `console.get(name)` | `number\|string\|boolean\|nil` | `shared` | `none` | Reads this mod's variable or an offered game variable by name. |
| `console.set(name, value)` | `boolean` | `shared` | `cvar` | Changes this mod's variable or a writable game setting for the current map. |
| `console.command(name, fn [, help])` | `boolean` | `shared` | `command` | Registers a command under the mod salt and calls its handler with an array of arguments next tick. |
| `console.run(text)` | `boolean` | `shared` | `none` | Queues one allowed command or one of this mod's own commands. |
| `create_decl(type, name, text_or_table)` | `decl\|nil` | `shared` | `decl` | Creates a fileless declaration under this mod or reuses its own declaration after reload. |
| `decl:list(type [, prefix_or_opts])` | `table` | `server` (client-callable) | `none` | Lists loaded names with decl.list(type, prefix_or_opts), optionally filtering by prefix and mod. |
| `decl:precache(type, name)` | `boolean` | `server` | `none` | Loads an offered decl ahead of use with decl.precache(type, name). |
| `console.variable(name, default_value [, opts])` | `boolean` | `server` | `command` | Registers a map-local variable read or set by name with console.get and console.set, or by typing <salt>_<name> with an optional value in the console. Options: `type` (string) number, integer, string or boolean, inferred from the default when omitted; `min` (number) Inclusive lower limit for numbers; `max` (number) Inclusive upper limit for numbers; `description` (string) One line of console help. |

#### core/reflect

Reading and writing the game's own fields by name, and its enumerations.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `handle:get([path])` | `any` | `server` (client-callable) | `none` | Reads one of the handle's engine fields by name. |
| `handle:set(path, value)` | `boolean` | `server` | `decl` | Writes one of the handle's engine fields by name. |
| `handle:fields([path])` | `table\|nil` | `server` (client-callable) | `none` | Lists the engine fields the entity (or the object at a path in it) has. |
| `handle:class()` | `string\|nil` | `server` (client-callable) | `none` | Returns the name of the handle's engine class. |
| `e:bounds()` | `vec3\|nil, vec3\|nil` | `server` (client-callable) | `none` | Returns the corners of the entity's bounding box, or nil when it cannot be read. |
| `enum(name)` | `table` | `server` (client-callable) | `none` | Returns a game enumeration as a table from member name to number. |

#### core/runtime

How a script registers what it handles: per-entityDef events, Script node inputs, SnapMap signals, map start and end, the hook bus and AI state-machine classes.

`on`: Registers the functions a script wants the game to call. Registrations are made while the script loads and last until the map ends.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `on.enemy(entitydef)` | `on, boolean` | `server` | `none` | Returns registration calls bound to one enemy's scripted behavior, so its handlers belong to that enemy alone. |
| `on.add(hook, key [, handler [, opts]])` | `boolean` | `server` (client-callable) | `hooks` | Registers a handler on a named hook, the same as calling on.<hook>(key, fn); a second call with the same key replaces the first. |
| `on.unhook(hook, key [, event_key])` | `boolean` | `server` (client-callable) | `hooks` | Removes a hook by key, or both event registrations with on.unhook("event", name, key). |
| `on.list()` | `table` | `shared` | `none` | Lists this mod's registrations on the hook bus and the entity bus, for diagnosis. |
| `handle:exists()` | `boolean` | `shared` | `none` | Returns true while this handle still resolves to its object. |
| `e:data()` | `table\|nil` | `shared` | `none` | Returns a table private to this mod where the script keeps its own values for the entity, dropped with the entity. |
| `e:next_think(seconds)` | `boolean` | `server` | `time` | Delays the next on.think call of an entity this mod's on.think drives, after which it thinks every frame again and its dt is the game time since its previous think. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.spawn(entitydef, fn(self))` |  | `notify` | `server` | Calls the handler when an entity of the named entityDef appears in the map. |
| `on.think(entitydef, fn(self, dt))` |  | `notify` | `server` | Calls the handler every frame for each live entity of the named entityDef. |
| `on.remove(entitydef, fn(self))` |  | `notify` | `server` | Calls the handler after an entity of the named entityDef has left the map. |
| `on.damage(entitydef, fn(self, hit))` |  | `notify` | `server` | Calls the handler after an entity of the named entityDef has taken damage. |
| `on.death(entitydef, fn(self, hit))` |  | `notify` | `server` | Calls the handler when an entity of the named entityDef dies. |
| `on.animation(entitydef, notify, fn(self))` |  | `notify` | `server` | Calls the handler when an animation of the named entityDef reaches an ae_notify row with the given text. |
| `on.pain(entitydef, fn(self, reaction, damage, attacker))` |  | `notify` | `server` | Calls the handler when a demon of the named entityDef starts a pain reaction. |
| `on.projectile(entitydef, fn(self, projectile, decl, origin, direction))` |  | `notify` | `server` | Calls the handler when an entity of the named entityDef launches a projectile. |
| `on.frame_event(entitydef, command, fn(self, args))` |  | `notify` | `server` | Calls the handler when an animation of the named entityDef reaches an ae_notify row "command:a:b" with the given command. |
| `on.hit(entitydef, fn(self, victim, hit))` |  | `notify` | `server` | Calls the handler after an entity of the named entityDef has damaged another entity. |
| `on.wound(entitydef, fn(self, wound))` |  | `notify` | `server` | Calls the handler when a demon of the named entityDef opens a wound; it needs the game's wound display, and registering raises an error where that is unavailable. |
| `on.input(node, fn(node, activator))` |  | `notify` | `server` | Calls the handler whenever the map triggers the Script node of that name. |
| `on.signal(event, fn(self, activator))` |  | `notify` | `server` | Calls the handler whenever any entity of the map fires that SnapMap event. |
| `on.map_start(fn())` |  | `notify` | `shared` | Calls the handler once, when the map's scripts start. |
| `on.map_end(fn())` |  | `notify` | `shared` | Calls the handler once, when the map ends and before the script is shut down. |
| `on.tick(key, fn(dt, time) [, opts])` |  | `notify` | `shared` | Runs after entity updates while the current map is still active. |
| `on.pre_tick(key, fn(dt, time) [, opts])` |  | `notify` | `shared` | Runs at frame entry before entity updates, when the game may still be publishing its world. |

#### core/store

A mod's saved data, kept between plays on this computer: store.mod for every map, store.map for the map being played and store.player for this machine's own player.

`store`: The three stores of the calling mod, each written to its own file under the Snapmap+ data folder at map end. It carries `store.mod` (store_scope: This mod's data in every map, at most 262144 bytes), `store.map` (store_scope: This mod's data in the map being played, at most 65536 bytes; a map with no saved or published identity keeps it until the map ends), `store.player` (store_scope: This mod's data for this machine's own player, kept on this machine only, at most 262144 bytes).

`store_scope`: One store (store.mod, store.map or store.player): keys of at most 64 printable ASCII characters holding nil, booleans, numbers, strings and tables of these up to 8 deep.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `store_scope:get(key [, default])` | `any` | `shared` | `none` | Reads a saved value; a table comes back as a new table each call, so changing it saves nothing until set. |
| `store_scope:set(key, value)` | `boolean, string\|nil` | `shared` | `none` | Saves a value under a key; the file is written by a worker thread at map end and every 60 seconds while it has changes. |
| `store_scope:remove(key)` | `boolean` | `shared` | `none` | Removes a key and its value from the store. |
| `store_scope:keys()` | `string[]` | `shared` | `none` | Lists the store's keys. |
| `store_scope:usage()` | `integer, integer` | `shared` | `none` | Reports how much of its size the store uses. |

---

### Module: entity

Spawning, transforms, health, teams, triggers, usability, damage hits, and entity lifecycle hooks. (3 parts: `entity/actors`, `entity/combat`, `entity/entity`; **41** calls, **9** hooks).

#### entity/actors

Actor health and combat notifications.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `act:health_fraction()` | `number\|nil` | `server` (client-callable) | `none` | Returns current health divided by maximum health, or nil without a positive maximum. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.before_damage(key, fn(victim, hit) [, opts])` | `boolean\|number\|table\|nil` nil or true leaves the damage; false, 0 or a negative number cancels it; a positive number multiplies the scale; a table { cancel = boolean, scale = number (replaces the scale), target = entity (hits that entity instead) } does each of those | `filter` | `server` | Runs before damage to a damageable entity and can cancel, scale or redirect the hit. |
| `on.after_damage(key, fn(victim, hit) [, opts])` |  | `notify` | `server` | Calls the handler after an entity has taken damage, with what was applied. |
| `on.kill(key, fn(victim, info) [, opts])` |  | `notify` | `server` | Calls the handler once whenever any actor dies in the map, whether stock or modded. |

#### entity/combat

Damage from a declaration or an individual hit.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:damage(damage [, attacker [, from]])` | `boolean` | `server` | `none` | Deals damage from a damage decl to this entity, credited to the attacker. |
| `e:damage_hit(options)` | `boolean` | `server` | `none` | Applies weapon-agnostic damage mapped to a stock damage archetype and optional gore, impulse and falter overrides to this entity without mutating any decl. |

#### entity/entity

Entity queries, transforms, physics, interaction and lifetime notifications.

`entity`: Find entities in the current map and spawn new instances.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `entity.spawn(definition, position [, yaw_or_opts [, opts]])` | `entity\|nil` | `server` | `entity` | Creates an instance owned by the calling mod and applies its edits before spawn callbacks run. Options: `yaw` (number) Overrides positional yaw, in degrees; `angles` (vec3) Full pitch, yaw and roll in degrees, overriding yaw; `scale` (number\|vec3) Positive uniform scale or scale on each model axis; `args` (table) Writable inline edit properties by reflected path, with boolean, numeric or enum values. Invalid edits reject the whole spawn. |
| `e:position()` | `vec3\|nil` | `server` (client-callable) | `none` | Returns the entity's position in game units. |
| `e:set_position(position)` | `boolean` | `server` | `entity` | Moves the entity to a position, keeping its facing. |
| `e:yaw()` | `number\|nil` | `server` (client-callable) | `none` | Returns the direction the entity faces, in degrees around the vertical axis. |
| `e:set_yaw(yaw)` | `boolean` | `server` | `entity` | Turns the entity to face a direction in degrees around the vertical axis, keeping its position. |
| `e:face_body(target [, blend [, min_angle]])` | `boolean` | `server` | `entity` | Turns the entity's body part of the way toward a target in its own plane, so calling it each frame eases it around. |
| `e:axis()` | `table\|nil` | `server` (client-callable) | `none` | Returns the entity's orientation as its forward, left and up direction vectors. |
| `e:velocity()` | `vec3\|nil` | `server` (client-callable) | `none` | Returns the entity's velocity. |
| `e:set_velocity(velocity)` | `boolean` | `server` | `entity` | Sets the entity's velocity. |
| `e:health()` | `number\|nil` | `server` (client-callable) | `none` | Returns the entity's current health. |
| `e:spawn_id()` | `integer\|nil, boolean\|nil` | `server` | `none` | Identifies one lifetime and reports ownership so scripts can track their own helpers. |
| `e:sh_props()` | `table\|nil` | `server` | `none` | Reads this mod's declared Object Properties switches from the placement. |
| `e:max_health()` | `number\|nil` | `server` (client-callable) | `none` | Returns the maximum health of a player or demon. |
| `e:set_health(health)` | `boolean` | `server` | `entity` | Sets a demon's health (at least 1), or heals a player up to their maximum; it cannot hurt a player or kill. |
| `e:alive()` | `boolean` | `server` (client-callable) | `none` | Tells whether the entity still exists and, for a demon or player, has health left. |
| `e:definition()` | `string\|nil` | `server` (client-callable) | `none` | Returns the name of the entity definition the entity was made from, as a script writes it. |
| `e:distance(to)` | `number\|nil` | `server` (client-callable) | `none` | Returns the straight-line distance from the entity to a position or another entity. |
| `e:is_player()` | `boolean` | `server` (client-callable) | `none` | Tells whether the entity is a player. |
| `e:remove()` | `boolean` | `server` | `entity` | Removes the entity from the map. |
| `e:view_angle_to(target [, from_eye [, include_weapon_kick]])` | `number\|nil` | `server` (client-callable) | `none` | Returns the angle in degrees between where the entity (or its player's view) is facing and the direction to a target. |
| `e:animation_state(node [, via])` | `boolean` | `server` | `entity` | Asks the entity to change to an animWeb animation node, optionally passing through another node first. |
| `e:force_animation(node [, blend])` | `boolean` | `server` | `entity` | Forces the entity into an animWeb animation node, blending over a number of seconds. |
| `e:animation_finished()` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the animation last requested with animation_state or force_animation has finished. |
| `e:current_animation()` | `string\|nil` | `server` (client-callable) | `none` | Returns the animWeb node a demon is currently playing, or nil for any other entity. |
| `e:animation_event(event)` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether a stage of a demon's requested animation has been reached; nil for any other entity. |
| `e:tint(red, green, blue [, seconds])` | `boolean\|nil` | `server` | `entity` | Tints the entity's colour, fading over a number of seconds. |
| `e:glow(red, green, blue [, seconds [, strength]])` | `boolean\|nil` | `server` | `entity` | Makes the entity glow in a colour, fading over a number of seconds. |
| `entity.all([filter_or_opts])` | `entity[]` | `server` (client-callable) | `none` | Lists live map entities in slot order, including subclasses and matching all supplied filters. |
| `e:responds_to(event_name [, base_only])` | `boolean` | `server` (client-callable) | `none` | Tests whether the entity handles a named event, optionally using the base event predicate. |
| `e:team()` | `enum:gameTeam_t\|nil` | `server` (client-callable) | `none` | Returns the team member name, or nil for a gone handle or unknown team. |
| `e:set_team(team)` | `boolean` | `server` | `none` | Changes team through the game so it can issue the team change notice. |
| `trig:is_enabled()` | `boolean` | `server` (client-callable) | `none` | Tests whether this trigger is currently enabled. |
| `trig:set_enabled(enabled)` | `boolean` | `server` | `none` | Sends the enable or disable event to the trigger. |
| `e:add_force(force [, point [, opts]])` | `boolean` | `server` | `none` | Applies a world-space force at the given point or at the entity origin. Options: `body` (integer) Physics body index, default zero; `source` (entity) Entity exerting the force, omitted for the world. |
| `e:wake_physics()` | `boolean` | `server` | `none` | Wakes the physics object. |
| `e:sleep_physics()` | `boolean` | `server` | `none` | Puts the physics object to rest. |
| `e:is_usable([by])` | `boolean` | `server` | `none` | Checks interaction eligibility with an origin-to-origin focus trace, including the native player restriction, defaulting to the local player. |
| `e:use([activator_or_opts [, opts]])` | `boolean` | `server` | `none` | Uses the entity directly or requests a specific interaction and returns its result. Options: `activator` (entity) Who is using the entity, default the local player; `mode` (string) Omit for direct use, default for the default action, try to check eligibility first, or purchase for a station; `secondary` (boolean) Use the secondary purchase menu. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.touch(key, fn [, opts])` |  | `notify` | `server` | Observes touch through on.event, sharing its keys and filters and ignoring all callback returns. |
| `on.untouch(key, fn [, opts])` |  | `notify` | `server` | Observes untouch through on.event, sharing its keys and filters and ignoring all callback returns. |
| `on.start_touch(key, fn [, opts])` |  | `notify` | `server` | Observes start touch through on.event, sharing its keys and filters and ignoring all callback returns. |
| `on.activate(key, fn [, opts])` |  | `notify` | `server` | Observes activate through on.event, sharing its keys and filters and ignoring all callback returns. |
| `on.entity_created(key, fn(subject) [, opts])` |  | `notify` | `server` | Observes completed spawns and replays existing map entities at the first tick. |
| `on.entity_removed(key, fn(subject) [, opts])` |  | `notify` | `server` | Observes a live entity before destruction or return to its pool. |

---

### Module: player

View cameras, letterbox/fades, player skins, physics impulses, third-person body clips, and per-frame input. (2 parts: `player/camera`, `player/player`; **51** calls, **14** hooks).

#### player/camera

The player's view: camera override, third-person body and animation, first-person hands, cinematic cameras, fades and letterbox.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ply:third_person_body()` | `entity\|nil` | `client` | `none` | Returns the entity that is the player's third-person body. |
| `ply:set_fp_hands(enable [, opts])` | `boolean` | `client` | `camera` | Changes the local first-person hands visibility for one reason while respecting other active reasons. Options: `transition` (integer) 0 instant (default), 1 animated, 2 intro, 3 accent intro, 4 extra slow; `reason` (integer) Visibility reason to change, 4 game flow (default), 2 perk switch or 8 energy shield. |
| `ply:set_camera([camera])` | `boolean` | `client` | `camera` | Makes the player's view come from a camera entity, or back from the player's own eyes when given none. |
| `ply:release_camera([camera])` | `boolean` | `client` | `camera` | Releases a camera entity so the player's view comes from the player again. |
| `ply:fade_screen(duration [, opts])` | `boolean` | `client` | `camera` | Fades the player's screen from one colour to another over a number of seconds. Options: `from` (color) Starting RGBA, opaque black by default; `to` (color) Ending RGBA, opaque black by default; `hold` (number) Seconds to hold the end color, zero by default; `priority` (integer) Native fade priority, zero by default. |
| `ply:fade_letterbox(duration, from_ratio, to_ratio)` | `boolean` | `client` | `camera` | Fades the cinematic letterbox bars from one size to another over a number of seconds. |
| `ply:fp_hands()` | `boolean\|nil, integer` | `client` | `none` | Returns whether first-person hands are enabled and the active disable mask, or nil without a local player. |
| `ply:camera()` | `camera\|snapmap_camera\|nil` | `client` | `none` | Returns the camera controlling this local player or nil for the normal view. |
| `cam:view()` | `table\|nil` | `client` | `none` | Returns the last local frame with origin, forward, left, up, fov and fov_y, or nil until this camera renders. |
| `cam:fov()` | `number\|nil, number` | `client` | `none` | Returns horizontal and vertical fields of view in degrees, or nil until this camera renders locally. |
| `cam:activate([viewer])` | `boolean` | `client` | `camera` | Switches the specified local player or this machine's player to this camera. |
| `cam:deactivate([viewer])` | `boolean` | `client` | `camera` | Releases this camera for the specified local player or this machine's player. |
| `snapcam:view()` | `table\|nil` | `client` | `none` | Returns the last local frame with origin, forward, left, up, fov and fov_y, or nil until this camera renders. |
| `snapcam:fov()` | `number\|nil, number` | `client` | `none` | Returns horizontal and vertical fields of view in degrees, or nil until this camera renders locally. |
| `snapcam:activate([viewer])` | `boolean` | `client` | `camera` | Switches the specified local player or this machine's player to this camera. |
| `snapcam:deactivate([viewer])` | `boolean` | `client` | `camera` | Releases this camera for the specified local player or this machine's player. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.camera(key, fn(player, view) [, opts])` | `table\|nil` A table with any of origin, angles, hands_angles (an additive first-person model rotation for this frame), hands_offset (a camera-local {x, y, z} additive first-person model translation for this frame), fov (10 to 170 degrees) and drawviewer to replace those parts of the view; nil leaves the view alone and asks the next handler. | `exclusive` | `client` | Calls the handler each frame with the player's view so it can replace the camera position, angles, field of view or third-person drawing. |
| `on.player_anim(key, fn(player, body) [, opts])` | `boolean\|nil` false skips the game's own third-person animation update this frame and stops later handlers; anything else lets it run. | `exclusive` | `client` | Calls the handler before the game updates the player's third-person animation; returning false takes over that animation. |

#### player/player

Player physics, movement mode, view angles and the input record that on.before_player_input hands to scripts.

`cmd`: The player's input record for one frame, passed to on.before_player_input handlers; changes to it are applied to the player's input. It carries `cmd.forward` (integer: Forward (positive) or backward (negative) movement, clamped to -127..127 when applied), `cmd.right` (integer: Strafe right (positive) or left (negative), clamped to -127..127 when applied), `cmd.up` (integer: Up (positive) or down (negative) movement, clamped to -127..127 when applied), `cmd.buttons` (integer: Bitmask of the buttons held this frame; use cmd:held, cmd:set_button and cmd:clear_button to test and change single buttons), `cmd.pressed_buttons` (integer: Bitmask of the buttons newly pressed on this frame; use cmd:pressed to test a single button), `cmd.released_buttons` (integer: Bitmask of the buttons released on this frame; use cmd:released to test a single button), `cmd.inhibited` (boolean: True when the game is ignoring the player's input this frame).

`player`: Lists players and identifies the player on this machine.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `player.skins()` | `table[]` | `server` | `none` | Lists stock skins and the skins available to this map. |
| `ply:skin()` | `string\|nil` | `server` | `none` | Reads this player's selected skin. |
| `ply:set_skin(skin)` | `boolean` | `server` | `entity` | Replicates a stock key (default, bare_hands or praetor), mods/<salt>/player_skins/<id> or this mod's id or player_skins/<id>, keeping the current skin on failure. |
| `ply:reset_skin()` | `boolean` | `server` | `entity` | Restores multiplayer armor and replicates the choice to peers. |
| `player.all([opts])` | `player[]` | `server` (client-callable) | `none` | Returns a list of the players currently in the map. Options: `alive` (boolean) Filter by positive health, or omit for both living and dead players; `local_only` (boolean) Only the player on this machine, false by default. |
| `player.local_player()` | `player\|nil` | `shared` | `none` | Returns this machine's local player, or nil when none is in the map. |
| `ply:add_impulse(impulse [, opts])` | `boolean` | `server` | `entity` | Pushes the player with a one-off impulse, changing its velocity. Options: `point` (vec3) World point where the impulse acts, defaulting to the player origin; `body` (integer) Physics body index, zero by default. |
| `ply:set_gravity(gravity)` | `boolean` | `server` | `entity` | Sets the player's gravity, as a scale factor or as a vector. |
| `ply:water_level()` | `number` | `server` (client-callable) | `none` | Returns how deep the player is in water. |
| `ply:set_water_level(level)` | `boolean` | `server` | `entity` | Sets how deep the player is in water; above 0.425 the player swims and above 0.74 dives. |
| `ply:move_type()` | `string\|nil` | `server` (client-callable) | `none` | Returns the player's movement mode. |
| `ply:set_move_type(mode)` | `boolean` | `server` | `entity` | Puts the player in noclip or back in normal movement, from the game's next movement update on; an unknown mode name raises an error. |
| `ply:is_crouching()` | `boolean` | `server` (client-callable) | `none` | Returns true while the player is crouching. |
| `ply:is_on_ground()` | `boolean` | `server` (client-callable) | `none` | Returns true while the player is standing on the ground. |
| `ply:view_angles()` | `angles\|nil` | `server` (client-callable) | `none` | Returns the direction the player is looking, in degrees. |
| `ply:set_view_angles(pitch [, yaw [, roll]])` | `boolean` | `server` | `entity` | Turns the player's view to the given angles, in degrees, with the game's own setViewAngles event. |
| `ply:view_kick()` | `table\|nil` | `server` (client-callable) | `none` | Returns the player's active native weapon kick offsets. |
| `ply:set_view_kick([opts])` | `boolean` | `server` (client-callable) | `entity` | Applies per-frame weapon kick to the view and aim, or clears it when the options are omitted. Options: `pitch` (number) Offset in degrees, zero by default and clamped to +/-89; `yaw` (number) Offset in degrees, zero by default and clamped to +/-89; `roll` (number) Offset in degrees, zero by default and clamped to +/-89; `fov` (number) Offset in degrees, zero by default and clamped to +/-60. |
| `ply:gravity()` | `vec3\|nil, number` | `server` (client-callable) | `none` | Returns the gravity vector and scale for this player. |
| `ply:play_third_person_anim(anim [, opts])` | `boolean` | `server` | `entity` | Plays a native third-person body animation clip on the player, optionally driving player movement through native root-motion collision. Options: `blend_in` (number) Blend time in seconds, 4/60 by default; `rate` (number) Speed multiplier, 1 by default; `loop` (boolean) Repeat the clip, false by default; `duration` (number) Override the clip duration in seconds; `root_motion` (boolean) Apply collision-aware root motion, false by default; `yaw` (number) Body facing in degrees, unchanged by default; `flags` (integer) Additional native motion flags, zero by default. |
| `ply:stop_third_person_anim([blend_out])` | `boolean` | `server` | `entity` | Stops scripted third-person body clip playback on the player and restores normal locomotion state. |
| `ply:third_person_anim_state()` | `table\|nil` | `server` (client-callable) | `none` | Returns the current third-person clip playback, root-motion and decoupled body-yaw state for the player. |
| `ply:set_body_yaw(yaw)` | `boolean` | `server` | `entity` | Decouples the player's third-person body facing yaw from the camera view direction. |
| `ply:clear_body_yaw()` | `boolean` | `server` | `entity` | Restores the player's third-person body facing yaw to follow the camera view direction. |
| `cmd:held(button)` | `boolean` | `server` (client-callable) | `none` | Returns true when the button is held in this frame's input. |
| `cmd:pressed(button)` | `boolean` | `server` (client-callable) | `none` | Returns true on the rising edge when the button is newly pressed this frame. |
| `cmd:released(button)` | `boolean` | `server` (client-callable) | `none` | Returns true on the falling edge when the button is released this frame. |
| `cmd:set_button(button)` |  | `server` (client-callable) | `none` | Presses the button in this frame's input. |
| `cmd:clear_button(button)` |  | `server` (client-callable) | `none` | Releases the button in this frame's input. |
| `cmd:clear_move()` |  | `server` (client-callable) | `none` | Zeroes the forward, right and up movement in this frame's input. |
| `cmd:key_held(key)` | `boolean` | `server` (client-callable) | `none` | Returns true while the named physical key is held by the player owning this input frame, allowing scripts to bind actions to keys outside stock SnapMap bindsets. |
| `ply:body_yaw()` | `number\|nil` | `server` (client-callable) | `none` | Returns the independent body yaw in degrees or nil when the body follows the view. |
| `ply:is_invulnerable()` | `boolean\|nil` | `server` (client-callable) | `none` | Returns whether the timer protects this player, false for a gone player or nil if the state cannot be read. |
| `ply:set_invulnerable(duration)` | `boolean` | `server` | `entity` | Protects this player for a duration in seconds or until cleared with false or zero. |
| `cmd:button(button)` | `integer` | `server` (client-callable) | `none` | Returns the selected button bits still set in this frame after preceding edits. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.before_player_input(key, fn(player, cmd) [, opts])` |  | `filter` | `shared` | Calls the handler every frame with the player's input, after the game filled it and before it is used; the handler may change it. |
| `on.player_move(key, fn(player, move) [, opts])` | `boolean\|nil` true skips the game's own movement for this step and stops later handlers; anything else lets it run. | `exclusive` | `server` | Calls the handler before the game moves the player each step; returning true replaces that movement. |
| `on.player_spawn(key, fn(player, info) [, opts])` |  | `notify` | `server` | Reports each player at first observation and after each completed respawn. |
| `on.before_player_use(key, fn(player, target) [, opts])` | `boolean\|nil` Return false to cancel the action. | `filter` | `server` | Runs before an attempt to use the focused entity. |
| `on.before_player_equipment(key, fn(player, item, action) [, opts])` | `boolean\|nil` Return false to cancel the action. | `filter` | `server` | Runs before an equipment use, including a SnapMap quick-item throw, or a pickup. |
| `on.player_use(key, fn(player, target) [, opts])` |  | `notify` | `server` | Reports successful use of the focused entity. |
| `on.player_equipment(key, fn(player, item, action) [, opts])` |  | `notify` | `server` | Reports successful equipment use, including a SnapMap quick-item throw, and pickup. |
| `on.player_jump(key, fn(player) [, opts])` |  | `notify` | `server` | Reports the physics jump callback for a player. |
| `on.player_land(key, fn(player, fall) [, opts])` |  | `notify` | `server` | Reports ground contact after a fall, whose damage can be changed in on.before_damage when hit.fall is present. |
| `on.player_inventory(key, fn(player, item, action, count, flag_a, flag_b) [, opts])` |  | `notify` | `server` | Reports inventory changes before the engine handles the notification. |
| `on.sync_start(key, fn(player, partner, sync) [, opts])` |  | `notify` | `server` | Reports the start of a synchronized interaction. |
| `on.sync_end(key, fn(player, partner, flag_a, flag_b, sync) [, opts])` |  | `notify` | `server` | Reports the end of a synchronized interaction before the partner is released. |

---

### Module: weapon

Inventory weapons, variants, ammo, submeshes, first-person hands actions, projectiles, burns, and fire hooks. (2 parts: `weapon/combat`, `weapon/weapon`; **69** calls, **19** hooks).

#### weapon/combat

Script-dealt damage, hitscans, projectiles, effects, sounds, tags and the pain a demon is in.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `weapon.radius_damage(center, damage [, attacker])` | `boolean` | `server` | `none` | Deals area damage around a point as the damage decl describes, credited to the attacker. |
| `weapon.explode(position, damage [, effect [, attacker]])` | `entity\|nil` | `server` | `entity` | Deals area damage at a point and optionally spawns an effect entity there. |
| `e:emp_stun([enable [, opts]])` | `boolean` | `server` | `none` | Starts or stops the native EMP electrocution stun loop and optional stock arcing visual FX on this AI entity. Options: `fx` (boolean) Play plasma effects by default. |
| `act:set_burn([enable [, opts]])` | `boolean` | `server` | `entity` | Starts, updates or extinguishes native idFireManager burn FX tiers (FX_BURN_1/2/3_START and FX_BURN_ACQUIRE/LOST) on this AI entity. Options: `intensity` (number) Initial burn intensity from 0 to 1; `rate` (number) Change in intensity per second; `force_lower` (boolean) Allow a lower tier to replace a higher one; `attacker` (entity) Actor credited with the burn. |
| `ai:fire(projectile, origin, target [, spread])` | `projectile\|boolean\|nil` | `server` | `entity` | Fires a projectile or hitscan bullet decl from a demon toward an entity or a position. |
| `act:launch(projectile, origin, velocity)` | `projectile\|nil` | `server` | `entity` | Launches a fresh projectile credited to the player or demon at the supplied velocity without firing the equipped weapon or consuming ammo. |
| `e:is_projectile()` | `boolean` | `server` | `none` | Checks whether the entity is a projectile, including shots fired by other actors. |
| `e:incoming_projectiles(size)` | `table` | `server` (client-callable) | `none` | Lists the projectiles other than this entity's own that are flying toward a box around it, with seconds until they arrive. |
| `p:steer(target [, speed])` | `boolean\|nil` | `server` | `entity` | Turns a projectile launched for this mod toward a target. |
| `p:explode()` | `boolean\|nil` | `server` | `none` | Immediately detonates a projectile launched for this mod. |
| `p:gravity()` | `number\|nil` | `server` | `none` | Returns the last gravity set on this projectile in game units per second squared, or nil if unset. |
| `p:set_gravity(gravity)` | `boolean` | `server` | `entity` | Sets the downward acceleration of a projectile launched for this mod. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.weapon_projectile(key, fn(player, projectile, decl) [, opts])` |  | `notify` | `server` | Reports a live player shot owned by this mod just after native launch on an idle game thread, deferring nested or worker launches until the queue drains if both handles survive. |
| `on.projectile_impact(key, fn(projectile, info) [, opts])` |  | `notify` | `server` | Calls the handler when a projectile collides with geometry or an entity, skipping sky and no-impact surfaces. |

#### weapon/weapon

A player's weapons and first-person hands: equipping, variant swaps, ammo reflection, named submesh visibility, muzzle pose, 1P hands actions and hooks around deploying, holstering and firing.

`weapon`: Explosions, area damage and per-weapon presentation settings.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `weapon.set_first_person_weapon_tracers(weapon, visible)` | `boolean` | `shared` | `camera` | Controls hitscan tracer visibility in the firing player's first-person camera. |
| `weapon.set_weapon_spread_response(weapon, crouch_range, crouch_recovery_ticks [, movement_rate [, movement_threshold]])` | `boolean` | `shared` | `entity` | Applies constant-rate hip spread recovery and stance-specific limits to this weapon. |
| `ply:active_weapon()` | `string\|nil` | `server` (client-callable) | `none` | Returns the name of the weapon the player has equipped. |
| `ply:give_weapon(weapon [, opts])` | `boolean` | `server` | `entity` | Adds a weapon to the player's inventory, optionally playing its pickup intro animation, selecting it, or setting starting ammo. Options: `play_intro` (boolean) Force or suppress the pickup introduction; `select` (boolean) Equip immediately, by default when playing the introduction; `ammo` (integer) Override the starting ammo count with a nonnegative amount. |
| `ply:select_weapon(weapon)` | `boolean` | `server` | `entity` | Makes the player switch to a weapon. |
| `ply:has_weapon(weapon)` | `boolean` | `server` (client-callable) | `none` | Returns whether the player has a given weapon in inventory. |
| `ply:weapons()` | `string[]` | `server` (client-callable) | `none` | Returns all weapon decl names currently in the player's inventory. |
| `ply:take_weapon(weapon)` | `boolean` | `server` | `entity` | Removes a weapon from the player's inventory. |
| `ply:has_perk(perk)` | `boolean` | `server` (client-callable) | `none` | Returns whether the player has a given perk unlocked or available. |
| `ply:perk_active(perk)` | `boolean` | `server` (client-callable) | `none` | Returns whether a given perk is currently active on the player. |
| `ply:hands_play_action(action [, opts])` | `boolean` | `client` | `entity` | Triggers a first-person idHands action, custom animation or animWeb state transition. Options: `subweb` (string) Name of the animation subweb; `interrupt_path` (integer) Path interruption mode, 0 none, 1 allowed, 2 immediate; `interrupt_blend` (integer) Blend interruption mode, 0 none, 1 allowed, 2 multiple; `return_to_idle` (boolean) Return to idle by default; `custom_anim` (integer) Custom hands animation index; `custom_weapon_anim` (integer) Custom weapon animation index; `clear` (boolean) Clear a pending hands action. |
| `ply:hands_state()` | `table\|nil` | `shared` | `none` | Returns the player's current first-person hands state, pending action, animWeb node and active weapon. |
| `ply:weapon_set_submesh(mesh_name, visible [, slot])` | `boolean` | `client` | `entity` | Shows or hides a named submesh on the player's first-person weapon or hands model, tracked for automatic map-end restore. |
| `ply:weapon_ammo([ammo_name])` | `integer\|nil, integer\|nil, integer\|nil` | `server` (client-callable) | `none` | Reads clip or reserve ammo on the player's equipped weapon or inventory. |
| `ply:weapon_magazine()` | `integer\|nil, integer\|nil, integer\|nil` | `server` (client-callable) | `none` | Reads the equipped weapon's magazine count, magazine capacity and separate reserve. |
| `ply:set_weapon_ammo(amount [, ammo_name])` | `boolean` | `server` | `entity` | Writes clip or reserve ammo on the player's equipped weapon or inventory. |
| `ply:swap_weapon_variant(weapon [, opts])` | `boolean` | `server` | `entity` | Swaps the player's active weapon to a variant or mod weapon decl, optionally preserving ammo, applying submeshes and running a 1P hands action. Options: `preserve_ammo` (boolean) Carry ammo over by default; `instant` (boolean) Skip the switch animation, default false; `give` (boolean) Give the variant if absent, default true; `take_old` (boolean) Remove the previous variant, default false; `action` (string\|integer) Play this hands action on selection; `submeshes` (table) Named submeshes and their visibility. |
| `ply:retime_weapon_zoom(enter_ms, exit_ms)` | `boolean` | `client` | `entity` | Call each camera frame while your weapon is active to retime this player's field-of-view and hands transition. |
| `ply:weapon_muzzle_pos([slot])` | `vec3\|nil, vec3\|nil` | `shared` | `none` | Returns the world-space muzzle position and forward direction of the player's active first-person weapon. |
| `ply:weapon_state()` | `table\|nil` | `shared` | `none` | Returns the live state of the player's equipped weapon, including fire mode, zoom, heat, charge and spin. |
| `ply:weapon_prop(key [, weapon])` | `any` | `server` (client-callable) | `none` | Reads a custom sh_props value captured when the weapon was picked up or granted, preserved across weapon variant swaps. |
| `ply:weapon_props([weapon])` | `table` | `server` (client-callable) | `none` | Returns all custom sh_props values captured when the weapon was picked up or granted. |
| `ply:weapon_spin_impulse(dps [, target_degs])` | `boolean` | `server` (client-callable) | `entity` | Applies an angular velocity or target-angle spin impulse to the equipped weapon's animatedSpinnyThing barrel. |
| `ply:weapon_set_render_parm(parm, value [, opts])` | `boolean` | `client` | `entity` | Sets a render parameter on a first-person model for this player. Options: `slot` (string) The right weapon by default, or left, head or hands. |
| `weapon.first_person_weapon_tracers(weapon)` | `boolean` | `shared` | `none` | Returns whether the weapon shows tracers in first person. |
| `weapon.weapon_spread_response(weapon)` | `table\|nil` | `shared` | `none` | Returns the configured crouch range, recovery ticks, movement rate and threshold or nil for stock behavior. |
| `ply:items()` | `item[]` | `server` (client-callable) | `none` | Lists the carried items in inventory order. |
| `ply:item(decl)` | `item\|nil` | `server` (client-callable) | `none` | Finds a carried item by its inventory declaration. |
| `ply:weapon([decl_or_slot])` | `weapon\|nil` | `server` (client-callable) | `none` | Returns the equipped weapon or finds a carried weapon by declaration or quick slot. |
| `ply:hands()` | `hands\|nil` | `server` (client-callable) | `none` | Returns the player's first-person hands. |
| `act:status_effects()` | `status_effect[]` | `server` (client-callable) | `none` | Lists occupied status slots, empty for actors without a status component. |
| `i:owner()` | `player\|nil` | `server` (client-callable) | `none` | Returns the player who owns this handle, or nil when gone. |
| `i:decl()` | `string\|nil` | `server` (client-callable) | `none` | Returns the full declaration name, or nil when gone. |
| `hands:owner()` | `player\|nil` | `server` (client-callable) | `none` | Returns the player who owns this handle, or nil when gone. |
| `fx:owner()` | `player\|nil` | `server` (client-callable) | `none` | Returns the player who owns this handle, or nil when gone. |
| `fx:decl()` | `string\|nil` | `server` (client-callable) | `none` | Returns the full declaration name, or nil when gone. |
| `act:burn()` | `table\|nil` | `server` (client-callable) | `none` | Returns the active burn intensity, rate and attacker or nil when extinguished. |
| `act:is_burning()` | `boolean\|nil` | `server` (client-callable) | `none` | Checks whether the fire manager currently tracks this actor. |
| `act:add_status_effect(decl [, opts])` | `status_effect\|nil` | `server` | `entity` | Adds an effect on an actor with a player status component or returns nil when unavailable. Options: `slot` (integer) Vacant slot 0 to 9, or -1 for the first free slot by default; `apply` (boolean) Apply immediately by default; `refresh` (boolean) Use the native refresh rules with automatic placement and immediate application. |
| `fx:remove()` | `boolean` | `server` | `entity` | Removes this effect through its native override. |
| `ply:weapon_fire_mode()` | `integer\|nil` | `server` (client-callable) | `none` | Returns the current fire mode, 0 or 1. |
| `ply:set_weapon_fire_mode(mode [, opts])` | `boolean` | `server` | `entity` | Selects the requested fire mode. Options: `force` (boolean) Reapply even if already selected, default false. |
| `ply:weapon_charge()` | `number\|nil` | `server` (client-callable) | `none` | Returns the charge fraction. |
| `ply:set_weapon_charge(fraction)` | `boolean` | `server` | `entity` | Sets the charge fraction and uses the full-charge transition at one. |
| `ply:discharge_weapon_charge([opts])` | `boolean` | `server` | `entity` | Begins discharging the weapon. Options: `force` (boolean) Request a forced discharge, default false. |
| `ply:weapon_mod()` | `string\|nil` | `server` (client-callable) | `none` | Returns the active upgrade declaration name or nil. |
| `ply:set_weapon_mod(upgrade)` | `boolean` | `server` | `entity` | Activates an upgrade or deactivates the current upgrade with nil. |
| `ply:weapon_can_fire([mode])` | `boolean\|nil` | `server` (client-callable) | `none` | Checks whether the weapon can fire in the selected or current mode. |
| `w:weapon_fire_mode()` | `integer\|nil` | `server` (client-callable) | `none` | Returns the current fire mode, 0 or 1. |
| `w:set_weapon_fire_mode(mode [, opts])` | `boolean` | `server` | `entity` | Selects the requested fire mode. Options: `force` (boolean) Reapply even if already selected, default false. |
| `w:weapon_charge()` | `number\|nil` | `server` (client-callable) | `none` | Returns the charge fraction. |
| `w:set_weapon_charge(fraction)` | `boolean` | `server` | `entity` | Sets the charge fraction and uses the full-charge transition at one. |
| `w:discharge_weapon_charge([opts])` | `boolean` | `server` | `entity` | Begins discharging the weapon. Options: `force` (boolean) Request a forced discharge, default false. |
| `w:weapon_mod()` | `string\|nil` | `server` (client-callable) | `none` | Returns the active upgrade declaration name or nil. |
| `w:set_weapon_mod(upgrade)` | `boolean` | `server` | `entity` | Activates an upgrade or deactivates the current upgrade with nil. |
| `w:weapon_can_fire([mode])` | `boolean\|nil` | `server` (client-callable) | `none` | Checks whether the weapon can fire in the selected or current mode. |
| `parms:location()` | `integer\|nil` | `server` (client-callable) | `none` | Returns the traced body ID or nil when the hit has no contact record. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.weapon_deploy(key, fn(player, weapon) [, opts])` |  | `notify` | `server` | Calls the handler after the player has switched to a weapon. |
| `on.before_weapon_holster(key, fn(player, weapon, next) [, opts])` | `boolean\|nil` false blocks the weapon switch and stops later handlers; anything else lets it go ahead. | `filter` | `server` | Calls the handler before the player switches away from a weapon; returning false blocks the switch. |
| `on.weapon_fire(key, fn(player, weapon, info) [, opts])` | `boolean\|nil` false stops the weapon's own firing and later handlers; anything else lets it fire. | `exclusive` | `server` | Calls the handler each time a player's weapon fires; returning false replaces the stock shot with your own. |
| `on.weapon_think(key, fn(player, weapon) [, opts])` |  | `notify` | `server` | Runs when the engine updates a carried weapon. |
| `on.before_weapon_alt_fire(key, fn(player, weapon, mode, force) [, opts])` | `boolean\|nil` False cancels this action and skips later handlers. | `filter` | `server` | Filters an alternate trigger action with its fire mode and force flag. |
| `on.before_pickup(key, fn(player, pickup) [, opts])` | `boolean\|nil` False cancels this action and skips later handlers. | `filter` | `server` | Filters pickup use before the native checks. |
| `on.before_hitscan(key, fn(attacker, weapon, projectile, shot) [, opts])` | `boolean\|table\|nil` False cancels this action and skips later handlers. | `filter` | `server` | Filters a shot before tracing its pellets, accepting a table with start, direction, range, scale and spread or false to cancel. |
| `on.weapon_alt_fire(key, fn(player, weapon, mode, force) [, opts])` |  | `notify` | `server` | Reports an alternate trigger action with its fire mode and force flag. |
| `on.pickup(key, fn(player, pickup) [, opts])` |  | `notify` | `server` | Reports a successful pickup. |
| `on.hitscan_shot(key, fn(attacker, weapon, projectile, shot) [, opts])` |  | `notify` | `server` | Reports a traced shot with its origin, direction, range, scale, spread and pellet count. |
| `on.weapon_reload(key, fn(player, weapon, mode, phase) [, opts])` |  | `notify` | `server` | Reports the start and finish of a native reload as phases start and finish. |
| `on.status_effect(key, fn(owner, effect, phase) [, opts])` |  | `notify` | `server` | Reports apply and remove transitions while the status slot is available. |
| `on.before_loot_drop(key, fn(victim, killer, reason) [, opts])` | `boolean\|nil` False cancels this action and skips later handlers. | `filter` | `server` | Filters a loot drop before the engine selects items. |
| `on.projectile_explode(key, fn(projectile, hit) [, opts])` |  | `notify` | `server` | Reports a projectile explosion and the entity struck, if any. |
| `on.before_melee(key, fn(player, force) [, opts])` | `boolean\|nil` False cancels this action and skips later handlers. | `filter` | `server` | Filters a first-person melee action. |
| `on.before_throw_item(key, fn(player, item, slot, speed) [, opts])` | `boolean\|nil` False cancels this action and skips later handlers. | `filter` | `server` | Filters an equipment throw with its hand slot and speed. |
| `on.before_weapon_sound(key, fn(player, weapon, sound) [, opts])` | `boolean\|string\|nil` False cancels this action and skips later handlers. | `filter` | `shared` | Filters a local weapon sound, returning a sound declaration name to replace it or false to silence it. |

---

### Module: ai

Demon movement, pursuit, targeting, fire control, lasers, flight, gore wounds, bots, navmesh queries, and FSMs. (8 parts: `ai/ai`, `ai/body`, `ai/bot`, `ai/combat`, `ai/fsm`, `ai/nav`, `ai/perception`, `ai/summon`; **100** calls, **3** hooks).

#### ai/ai

Calls that give a script control of a demon: movement orders, aim, weapons, animation, pain, flight and wound display.

`ai`: Demon management and destructible definitions.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ai.destructible(entitydef, spec)` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Registers how each piece of the named entityDef is thrown when it breaks until map end, with no effect on clients. |
| `ai:move_to(pos [, tolerance [, opts]])` | `boolean` | `server` | `entity` | Orders the demon to walk or run to a position and takes it under script control. Options: `run` (boolean) Run to the target; `strafe` (boolean) Move sideways; `aim_while_moving` (boolean) Aim while following. |
| `ai:move_to_entity(target [, tolerance [, opts]])` | `boolean` | `server` | `entity` | Orders the demon to move to where an entity stands now, reissuing the order only when the entity has moved a fair distance since the last one. Options: `run` (boolean) Run to the target; `strafe` (boolean) Move sideways; `aim_while_moving` (boolean) Aim while following; `replan` (number) Minimum target movement before reissuing an active order, default 32 game units or the arrival distance if greater. |
| `ai:pursue(target [, opts])` | `boolean` | `server` | `entity` | Orders the demon to follow a moving entity using the game's own pursuit of an entity goal. Options: `radius` (number) Distance in game units (inches) at which it counts as arrived, 0 to 4096; `run` (boolean) Run to the target; `strafe` (boolean) Move sideways; `aim_while_moving` (boolean) Aim while following; `stop_at_target` (boolean) True to stop on arrival; default false, which keeps following. |
| `ai:stop()` | `boolean` | `server` | `entity` | Cancels the demon's current move and makes it stand idle. |
| `ai:move_done()` | `boolean\|nil, boolean\|nil` | `server` (client-callable) | `none` | Reports whether the demon's last move order has finished and whether it failed. |
| `ai:face(target [, opts])` | `boolean` | `server` | `entity` | Turns the demon to face an entity or a position, using a turn animation when it needs one. Options: `travel` (number) Maximum turn step in game units. |
| `ai:aim_at([target])` | `boolean` | `server` | `entity` | Aims the demon's weapon at an entity, or stops aiming when given nil. |
| `ai:set_enemy([enemy [, opts]])` | `boolean` | `server` | `entity` | Sets the enemy, selects a player when omitted, or clears combat targeting with nil and {clear=true}. Options: `clear` (boolean) With nil, drop the enemy, pursuit and focus without selecting a player; `lock` (boolean) Lock an explicit enemy, default true; `player` (integer) When enemy is nil, select closest (0), farthest (1), lowest health (2) or highest health (3). |
| `ai:combat_mods()` | `number\|nil, number\|nil, boolean\|nil` | `server` | `none` | Reads live glory kill policy and the damage factor already applied to hits and scripted launches. |
| `ai:stagger_policy()` | `number\|nil, boolean\|nil` | `server` | `none` | Reads the conductor's current stagger settings, including changes from logic wires. |
| `ai:enemy()` | `entity\|nil` | `server` (client-callable) | `none` | Returns the demon's current enemy, or nil when it has none. |
| `ai:can_see(target [, opts])` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the demon's senses saw the entity within the last second and no world geometry blocks its view. Options: `raise` (number) Height above the target point in game units. Defaults to 40. |
| `ai:angle_to(target)` | `number\|nil` | `server` (client-callable) | `none` | Returns the angle in degrees between the demon's facing and an entity or position. |
| `ai:aware()` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the demon is aware of its enemy. |
| `ai:awareness([target])` | `string\|nil` | `server` (client-callable) | `none` | Returns how aware the demon is of an entity, or of its enemy when none is named. |
| `ai:path_length(target)` | `number\|nil, string\|nil` | `server` (client-callable) | `none` | Returns how far the demon would walk to reach an entity or position, asking the game's navigation. |
| `ai:can_reach(target)` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the game's navigation finds a path from the demon to an entity or position. |
| `ai:find_position([opts])` | `vec3\|nil, string\|nil` | `server` (client-callable) | `none` | Finds a reachable standing point around a target at a wanted distance, preferring points that see the target and are close to walk to. Options: `target` (entity\|vec3) Center of the search, default the current enemy; `min` (number) Minimum distance in game units, default zero; `max` (number) Maximum distance in game units, default 2048; `ideal` (number) Preferred distance, default the midpoint; `count` (integer) Candidate count, at least two, default eight; `path_weight` (number) Weight of travel distance, default 0.5; `max_path` (number) Longest walk in game units, default zero for no limit; `visible` (boolean) Require visibility, default true; `raise` (number) Height above target in game units, default 40; `eye_height` (number) Eye height above each candidate in game units, default the current eye height. |
| `ai:trigger(on [, hand])` | `boolean` | `server` | `entity` | Pulls or releases the trigger of the weapon in one of the demon's hands. |
| `ai:trigger_pulled([hand])` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the trigger of the weapon in a hand is held, as during a burst. |
| `ai:equip(item)` | `boolean, string\|nil` | `server` | `entity` | Puts an item from the demon's inventory in its hand. |
| `ai:laser(tag, on)` | `boolean` | `server` | `entity` | Shows or hides the demon's laser targeter lasers at a model tag. |
| `ai:laser_sweep(name)` | `boolean` | `server` | `entity` | Starts a named sweep of the demon's laser targeter. |
| `ai:focus_tag([tag])` | `boolean` | `server` | `entity` | Makes the demon aim from a named model tag, or back from the default when given nil. |
| `ai:turn_done([opts])` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the demon now faces the target of its last face order. Options: `degrees` (number) Maximum facing error from 0 to 180 degrees, default 10. |
| `ai:laser_state(tag, on)` | `boolean` | `server` | `entity` | Shows or hides the lasers at a tag as an attack animation's own frame command does. |
| `ai:recoil(weight)` | `boolean` | `server` | `entity` | Sets how strongly the demon's weapon recoil animation plays. |
| `ai:weapon_ready([hand])` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the weapon in a hand may fire again after its wait between bursts. |
| `ai:weapon_use(name)` | `boolean` | `server` | `entity` | Selects a named weapon use behavior from the demon's behavior decl. |
| `ai:aim_point([pos])` | `boolean` | `server` | `entity` | Aims the demon's weapon at a fixed position, or stops aiming when given nil. |
| `ai:animation_fits(node [, opts])` | `boolean\|nil, integer\|string\|nil` | `server` (client-callable) | `none` | Tests whether an animation of a node would carry the demon somewhere acceptable from where it stands. Options: `tests` (string) Space-separated test words such as "TF_BOUNDS TF_NAV_ENDPOINT"; default VALIDATE_ANIM_DELTA; `side` (integer) One animation of the node to test, 0 to 63; absent tries them all; `seed` (integer) A shuffle seed from 1 for the order the animations are tried. |
| `ai:force_animation_via(dest, via [, blend [, opts]])` | `boolean` | `server` | `entity` | Plays one animation node at once whatever the web is doing, then continues to a destination node. Options: `timeout_frames` (integer) Give up after this many frames without seeing the intermediate node, default 600. |
| `ai:firing_position(settings)` | `vec3\|nil, string\|nil` | `server` (client-callable) | `none` | Asks the game's own position search for a place from which the demon can fire at a target. |
| `ai:path_points(target [, with_length])` | `vec3[]\|nil, number\|string\|nil` | `server` (client-callable) | `none` | Returns the points of the route the demon would walk to an entity or position. |
| `ai:spline_clear(target, spline, seconds [, flags])` | `boolean\|nil, vec3[]` | `server` (client-callable) | `none` | Tests whether a curved path from the demon to where a target will be is free of world geometry. |
| `ai:clear_walk_line(target)` | `boolean\|nil` | `server` (client-callable) | `none` | Tests whether a straight walk from the demon to a point stands on the floor and is clear of world geometry. |
| `ai:reset_motion_correction()` | `boolean` | `server` | `entity` | Clears the game's correction of the demon's animated motion. |
| `ai:is_on_ground()` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the demon is standing on the ground. |
| `ai:flight_enabled([enabled])` | `boolean\|nil` | `server` | `entity` | Reads or sets whether a flying demon's flight controller is on. |
| `ai:flight_traversal()` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether a flying demon is in the middle of a flight traversal. |
| `ai:level_flight()` | `boolean` | `server` (client-callable) | `none` | Tells whether a flying demon is flying level. |
| `ai:flight_bank()` | `number\|nil` | `server` (client-callable) | `none` | Returns how far a flying demon is banked. |
| `ai:flight_traversals_ahead()` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether a flying demon's route still has a traversal ahead. |
| `ai:charge_destination()` | `vec3\|nil` | `server` (client-callable) | `none` | Returns the point a charging demon is heading for. |
| `ai:configure_charge(settings)` | `boolean` | `server` | `entity` | Sets the parameters of a charging demon's charge attack. |
| `ai:detonate()` | `boolean` | `server` | `entity` | Makes a charging demon explode at once. |
| `ai:flight_area(pos [, max_distance])` | `vec3\|nil` | `server` (client-callable) | `none` | Finds the point of a flying demon's flight map nearest to a position. |
| `e:monster_type()` | `string\|nil` | `server` (client-callable) | `none` | Returns the game's monster type of a demon, or nil for any other entity. |
| `ai:pain_string([text])` | `boolean` | `server` | `entity` | Makes the demon pick its pain animations among those tagged with a pain graph string. |
| `ai:block_pain(reaction, seconds)` | `boolean` | `server` | `entity` | Stops the game's damage table from choosing a pain reaction for the demon for a number of seconds. |
| `ai:request_pain(reaction [, damage [, joint]])` | `boolean, string\|nil` | `server` | `entity` | Asks the demon to play a pain reaction as if it had been hit, unless a stronger pain plays or the reaction is blocked. The optional joint is the zero-based index from `joints()`. |
| `ai:fire_mode([mode])` | `boolean, string\|nil, string\|nil` | `server` | `entity` | Sets how the demon's fire control decides to pull the trigger, or reads the fire modes in force when called with no argument. |
| `ai:pull_trigger([check [, hand]])` | `boolean\|nil` | `server` | `entity` | Pulls a weapon's trigger through the demon's fire control. |
| `ai:release_trigger([hand])` | `boolean` | `server` | `entity` | Releases the trigger of the weapon in a hand. |
| `ai:muzzle_on_target([test [, hand]])` | `boolean\|nil, table` | `server` (client-callable) | `none` | Runs the game's test of whether the demon's muzzle points at its aim focus and returns the focus state it read. |
| `ai:focus([target [, aim_point]])` | `boolean\|nil` | `server` | `entity` | Sets the aim focus the demon's fire control needs, so its muzzle test can pass. |
| `ai:hold([turn])` | `boolean\|nil, string\|nil` | `server` | `entity` | Ends the demon's move and holds it idle so its body turns toward the aim focus. |
| `ai:tracking([enabled])` | `boolean\|nil` | `server` | `entity` | Reads or sets the demon's head and aim tracking, which the aim point needs to be valid. |
| `ai:body_rotation([enabled])` | `boolean\|nil` | `server` | `entity` | Reads or sets whether the demon's body may turn in place. |
| `ai:laser_add(tag [, ribbon])` | `boolean, string\|nil` | `server` | `entity` | Gives the demon's laser targeter a laser at a model tag, drawn as a ribbon from the tag to what it hits. |
| `ai:laser_remove(tag)` | `boolean` | `server` | `entity` | Removes the laser at a model tag from the demon's laser targeter. |
| `ai:rear_footsteps(front, rear)` | `boolean, string\|nil` | `server` | `entity` | Plays a different footstep table for the demon's rear feet than for its front feet. |
| `e:wound_hides(wound, meshes)` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Hides the named meshes of a demon or gore entity when the game shows a gore wound. |
| `e:wound_effect(wound, condition)` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Registers an effect that starts when a gore wound actually opens on a demon or gore entity. |
| `ai:wound_disables_hit_group(wound, group)` | `boolean, string\|nil` | `server` | `entity` | Makes a hit group stop taking hits once a gore wound opens on the demon. |
| `ai:held([hand])` | `string\|nil` | `server` (client-callable) | `none` | Returns the item the demon holds in a hand. |
| `ai:posed_legs()` | `boolean, string\|nil` | `server` | `entity` | Lets a demon whose clips pose their own legs drive its leg rig from the blended clips, so added layers carry through; call once after spawn. |
| `ai:fk_reference_pose()` | `boolean, string\|nil` | `server` | `entity` | Makes the demon's fk effectors take their reference pose from their fkGraph's reference animation; call once after spawn. |
| `ai:eternal_interrupts()` | `boolean, string\|nil` | `server` | `entity` | Makes the demon's animation orders blend over a running blend the way DOOM Eternal's do, instead of waiting; call once after spawn. |
| `ai:wound_damage_counts(enabled)` | `boolean, string\|nil` | `server` | `entity` | Makes each gore wound open on the damage that landed in its own spheres instead of on the whole damage group's lost health. |
| `ai:snapmap_order()` | `boolean, table\|nil` | `server` | `entity` | Takes the order SnapMap's Follow action gave the demon, removing it from the demon's memory so the game's own behavior never sees it. |
| `ai:native_follow_path()` | `boolean` | `server` | `entity` | Leaves a SnapMap Follow Path order for the game's own behavior to run and reports whether it still holds the demon. |
| `ai:release([scripted_combat])` | `boolean` | `server` | `entity` | Hands the demon back to its own behavior and drops any held order, forced animation, facing or move, until the script next commands it. |
| `ai:reclaim([scripted_combat])` | `boolean` | `server` | `entity` | Takes script control of the demon's body back from its own behavior and reports whether the body is ready. |
| `ai:anim_variable(name, value)` | `boolean` | `server` | `entity` | Sets a variable of the demon's animation web by name. |
| `ai:relations()` | `table[]\|nil` | `server` (client-callable) | `none` | Returns the demon's relations to the entities it senses, with how aware it is of each. |
| `e:off_limits()` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether the game marks an actor off-limits to the demons around it, as a sync interaction's instigator is. |
| `ai.manager()` | `ai_manager\|nil` | `server` | `none` | The AI manager handle while the game has one, else nil. |

#### ai/body

An entity's sync partners, open wounds and ragdoll constraints and gravity.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:wounds_open()` | `string[]\|nil, string\|nil` | `server` (client-callable) | `none` | Lists the gore nodes where a demon has an open or pending wound. |

#### ai/bot

Computer-controlled players.

`bot`: Computer-controlled players.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `bot.add([bot_def [, opts]])` | `boolean, integer\|nil` | `server` | `entity` | Adds a bot to a session that accepts bots and releases the bot at map end. Options: `team` (integer) Team index from 0 to 3. |
| `bot.remove([client])` | `boolean` | `server` | `entity` | Removes a bot added by this mod. |

#### ai/combat

Script-dealt damage, hitscans, projectiles, effects, sounds, tags and the pain a demon is in.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:pain()` | `string\|nil` | `server` (client-callable) | `none` | Answers the pain reaction a demon is playing now. |
| `ai:twitch_response(rows)` | `boolean` | `server` | `entity` | Sets how strongly a demon's hit-reaction animation answers damage, by damage band or by named damage. |

#### ai/fsm

Registers state machine behavior for this mod.

`fsm`: Registers the classes the game's AI state machines ask a script for: conditions, snippets, transitions and states.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `fsm.condition(name, fn)` | `boolean` | `server` | `hooks` | Registers a condition class that a demon's state machine can test. |
| `fsm.snippet(name, fn)` | `boolean` | `server` | `hooks` | Registers a snippet class, a piece of code a demon's state machine runs. |
| `fsm.transition(name, fn)` | `boolean` | `server` | `hooks` | Registers a transition class that decides whether a demon's state machine moves on and by which link. |
| `fsm.state(name, state)` | `boolean` | `server` | `hooks` | Registers a state class that a demon's state machine can enter, update and leave. |

#### ai/nav

Navigation on the live demon navigation store.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ai:nav_area([position [, opts]])` | `table\|nil` | `server` (client-callable) | `none` | Finds the area under a point on the demon navigation mesh. Options: `area_flags` (integer) Include areas with any matching bit. Defaults to all flags; `exclude_travel` (integer) Exclude areas with any matching travel bit; `tree` (integer) Navigation tree index starting at zero. |
| `ai:nav_areas([opts])` | `table[]\|nil` | `server` (client-callable) | `none` | Lists matching areas in ascending order up to the file count. Options: `area_flags` (integer) Include areas with any matching bit. Defaults to all flags; `exclude_travel` (integer) Exclude areas with any matching travel bit; `require_travel` (integer) Require every specified travel bit; `first` (integer) First area number to consider; `limit` (integer) Maximum number of results. |
| `ai:nav_route(goal [, opts])` | `table\|nil` | `server` (client-callable) | `none` | Looks up a route from the demon to a goal or area center. Options: `area_flags` (integer) Include areas with any matching bit. Defaults to all flags; `exclude_travel` (integer) Exclude areas with any matching travel bit; `tree` (integer) Navigation tree index starting at zero; `travel_flags` (integer) Allowed travel mask. Defaults to the demon mask; `from` (vec3) Start point. Defaults to the demon position; `route_flags` (integer) Routing flags; `user` (integer) Routing user from 0 to 65535; `budget` (integer) Cache miss budget, zero for the default. |
| `ai:nav_trace_to_area(to [, area [, opts]])` | `table\|nil` | `server` (client-callable) | `none` | Traces the floor to the destination area. Options: `area_flags` (integer) Include areas with any matching bit. Defaults to all flags; `exclude_travel` (integer) Exclude areas with any matching travel bit; `tree` (integer) Navigation tree index starting at zero; `travel_flags` (integer) Allowed travel mask. Defaults to the demon mask; `from` (vec3) Start point. Defaults to the demon position; `same_up` (boolean) Require the same up direction; `flat` (boolean) Use a flat floor test; `clip` (boolean) Clip at the destination. Defaults to true. |
| `ai:nav_trace(to [, opts])` | `table\|nil` | `server` (client-callable) | `none` | Traces the floor toward a point. Options: `area_flags` (integer) Include areas with any matching bit. Defaults to all flags; `exclude_travel` (integer) Exclude areas with any matching travel bit; `tree` (integer) Navigation tree index starting at zero; `travel_flags` (integer) Allowed travel mask. Defaults to the demon mask; `from` (vec3) Start point. Defaults to the demon position; `same_up` (boolean) Require the same up direction; `flat` (boolean) Use a flat floor test; `clip` (boolean) Clip at the destination. Defaults to true. |
| `ai:nav_trace_fraction(to [, opts])` | `number\|nil` | `server` (client-callable) | `none` | Measures how far the floor carries a line, returning one for identical horizontal coordinates on a loaded mesh. Options: `area_flags` (integer) Include areas with any matching bit. Defaults to all flags; `exclude_travel` (integer) Exclude areas with any matching travel bit; `tree` (integer) Navigation tree index starting at zero; `travel_flags` (integer) Allowed travel mask. Defaults to the demon mask; `from` (vec3) Start point. Defaults to the demon position. |

#### ai/perception

A demon's perception and current state.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ai:disposition(other)` | `string\|nil, boolean\|nil, boolean\|nil` | `server` (client-callable) | `none` | Checks the targeting relation and the separate hostility test. |
| `ai:eye_position()` | `vec3\|nil` | `server` (client-callable) | `none` | Returns the world position of the eyes. |
| `ai:state([machine])` | `string\|table\|nil` | `server` (client-callable) | `none` | Reads the active states by machine name, including alert_cycle, while preserving your own script data. |
| `ai:send_stimulus(stimulus [, opts])` | `boolean` | `server` | `entity` | Queues a stimulus for this demon using an AI event declaration. Options: `kind` (string) Preset or declaration, default sound; `origin` (vec3) Stimulus position, defaulting to the source position; `source` (entity) Originator, defaulting to the receiver; `instigator` (entity) Instigator, defaulting to the source; `radius` (number) Optional delivery range in game units; `volume` (number) Nonnegative multiplier on the delivery range. Zero silences the event. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.ai_enemy_changed(key, fn(self, enemy, previous, cycle, locked) [, opts])` |  | `notify` | `server` | Reports the requested enemy, previous enemy, alert cycle and lock flag at entry, including repeated requests. |
| `on.ai_stimulus(key, fn(self, declaration, origin, originator, instigator) [, opts])` |  | `notify` | `server` | Reports a stimulus offered to the demon before its acceptance checks. |
| `on.ai_state(key, fn(self, machine, state, previous) [, opts])` |  | `notify` | `server` | Reports alert cycle requests and state machine entries with their previous state. |

#### ai/summon

Summoning a mod's demon from another demon on its side.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:summon(definition, tag [, bind [, use_tag_axis]])` | `entity\|nil, string\|nil` | `server` | `entity` | Spawns one of the mod's demons at a tag of this demon on its team and faction, optionally bound to the joint. |
| `e:release_summon()` | `boolean` | `server` | `entity` | Unbinds a demon that summon bound to its summoner so it moves on its own. |

---

### Module: anim

Skeletal animation layers, joint queries, surface visibility, damage skins, ragdolls, and shared pose programs. (5 parts: `anim/body`, `anim/channel`, `anim/combat`, `anim/model`, `anim/pose`; **28** calls, **0** hooks).

#### anim/body

An entity's sync partners, ragdoll constraints and gravity.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:sync_partner()` | `entity\|nil, entity\|string\|nil, entity\|nil` | `server` (client-callable) | `none` | Answers who the target and the instigator are in the sync this entity takes part in, such as a glory kill. |
| `e:break_constraint(name)` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Removes one named constraint from an entity's ragdoll so the body comes apart there. |
| `e:ragdoll_gravity(factor)` | `boolean, string\|nil` | `server` | `entity` | Scales the gravity on an entity's ragdoll by a factor for as long as the ragdoll runs. |
| `e:ragdoll_gravity_factor()` | `number\|nil, string\|nil` | `server` | `none` | Reads the gravity multiplier configured for this ragdoll, including while it is inactive. |
| `e:ragdoll_constraints()` | `string[]\|nil, string\|nil` | `server` (client-callable) | `none` | Lists the constraints still present on this articulated figure. |

#### anim/channel

Playback, cycle position and root motion for loaded animation clips.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `animated:clip_info(clip)` | `table\|nil, string\|nil` | `server` (client-callable) | `none` | Reads the first compatible loaded variant of an alias or a named clip. |
| `animated:play_animation(clip [, opts])` | `boolean, string\|nil` | `server` | `entity` | Replaces this mod's layer on the entity, which must be local while remote peers are connected because a replicated layer shifts client slots. Options: `loop` (boolean) repeat until stopped, default false; `blend_in` (number) fade time in seconds from 0 to 32.767 at 30 Hz, default 0.2; `blend_out` (number) fade time in seconds from 0 to 32.767, default 0.2; `weight` (number) layer weight from 0 to 1, default 1; `rate` (number) positive playback multiplier, default 1; `start_phase` (number) initial cycle fraction from 0 to 1, default 0; `joint_group` (string) all (default), legs, torso, head, face, mouth, eyelids or user0; `filter_group` (string) weight group used as the blend filter, same choices as joint_group, default all; `blend` (string) BOP_LERP (default), BOP_NO, BOP_REF_LERP, BOP_ADD_LEFT, BOP_ADD_RIGHT, BOP_SUB_LEFT, BOP_SUB_RIGHT, BOP_BLEND or BOP_BLENDA; `origin_blend` (string) root motion from branch (default), left or right. |
| `animated:stop_animation([opts])` | `boolean, string\|nil` | `server` | `entity` | Fades out and removes this mod's animation layer. Options: `blend_out` (number) fade in seconds from 0 to 32.767, default the playback setting, 0 for immediate removal. |
| `animated:animation_phase()` | `number\|nil, string\|nil` | `server` | `none` | Reads the cycle position of this mod's playing layer. |
| `animated:set_animation_phase(fraction)` | `boolean, string\|nil` | `server` | `entity` | Seeks only this mod's playing layer. |

#### anim/combat

Model tag transforms and control of active wound effects.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:stop_gore_fx()` | `boolean` | `server` | `none` | Stops gore effects immediately. Open wounds and the body's death fade stay intact. |
| `e:tag(name)` | `vec3\|nil, vec3\|nil` | `server` (client-callable) | `none` | Answers the world position and facing of a model tag or joint of this entity. |
| `e:tag_frame(name)` | `vec3\|nil, vec3, vec3, vec3` | `server` (client-callable) | `none` | Answers the world position and the full forward, left and up axes of a demon's model tag. |

#### anim/model

The skeleton, published joint transforms and appearance of one animated entity.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `animated:joints()` | `table\|nil, string\|nil` | `server` (client-callable) | `none` | Lists the joints in skeleton order. |
| `animated:joint_transform(joint [, opts])` | `vec3\|nil, vec3\|string, vec3\|nil, vec3\|nil` | `server` (client-callable) | `none` | Reads the origin and axes of a joint from the last published pose. Options: `space` (string) world (default), model or local to the parent joint, with roots local to the model. |
| `animated:surfaces()` | `table\|nil, string\|nil` | `server` (client-callable) | `none` | Lists the model meshes with their effective materials and visibility. |
| `animated:is_surface_visible(surface)` | `boolean\|nil, string\|nil` | `server` (client-callable) | `none` | Checks the mesh visibility bit on this animator. |
| `animated:set_surface_visible(surface, visible)` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Shows or hides one mesh on this entity locally until teardown. |
| `animated:surface_material(surface)` | `string\|nil, boolean\|string` | `server` (client-callable) | `none` | Reads the material selected for a mesh. |
| `animated:set_surface_material(surface, material)` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Overrides one material on this entity locally until teardown. |
| `animated:damage_skin()` | `string\|nil, number\|string, string[]\|nil` | `server` (client-callable) | `none` | Reads the current damage skin, morph weight and available skins. |
| `animated:set_damage_skin(name [, opts])` | `boolean, string\|nil` | `server` (client-callable) | `entity` | Selects the damage skin and morph weight on this entity locally until teardown. Options: `weight` (number) morph weight from 0 to 1, default 1 with a name or 0 without one. |

#### anim/pose

Sharing one demon's skeletal pose and cloth with extra render entities.

`anim`: Programs that share skeletal poses and cloth across render entities.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:joint_snapshot(joints)` | `table\|nil, integer\|string` | `server` (client-callable) | `none` | Reads the final skeletal pose of named joints of an entity. |
| `e:animation_snapshot()` | `table\|nil` | `server` (client-callable) | `none` | Reads the animation blend tree an entity is playing this frame, with clip, frame and weight per leaf. |
| `anim.pose_program(cloth, joint_names, physical_joints, roles [, opts])` | `pose_program` | `server` (client-callable) | `none` | Compiles which source joints and cloth each render entity takes so bind_pose can drive them. Options: `teleport_distance` (number) nonnegative distance in world units beyond which cloth resets at the owner, default 150. |
| `e:bind_pose(program, roles)` | `boolean\|nil, string` | `server` (client-callable) | `entity` | Drives this entity and the listed render entities from one owner's pose, cloth and joints every frame. |
| `e:unbind_pose()` | `boolean\|nil, string` | `server` (client-callable) | `entity` | Ends the shared pose this entity owns and releases its render entities. |
| `e:is_pose_bound()` | `boolean\|nil, string\|nil` | `server` (client-callable) | `none` | Checks whether this entity owns an active shared pose. |

---

### Module: physics

Entity attachments, rigid/articulated bodies, ray/box/capsule traces, KD-tree overlaps, safe actor travel, mover pushers, masks, and vector math. (5 parts: `physics/bind`, `physics/body`, `physics/clip`, `physics/math`, `physics/world`; **91** calls, **2** hooks).

#### physics/bind

Attaching one entity to another, reading the attachments, and the render look of an entity.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:bind(master [, oriented])` | `boolean` | `server` | `entity` | Attaches this entity to another so it follows it. |
| `e:bind_to_joint(master, joint [, oriented])` | `boolean` | `server` | `entity` | Attaches this entity to a joint of another entity. |
| `e:bind_to_tag(master, tag [, oriented])` | `boolean` | `server` | `entity` | Attaches this entity to a named tag of another entity. |
| `e:unbind()` | `boolean` | `server` | `entity` | Detaches this entity from whatever it is attached to. |
| `e:parent()` | `entity\|nil` | `server` (client-callable) | `none` | Returns the entity this one is attached to. |
| `e:children()` | `entity[]` | `server` (client-callable) | `none` | Returns the entities attached to this one. |

#### physics/body

Simulation bodies, contacts, articulated constraints and physics callbacks.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:body_count()` | `integer\|nil` | `server` (client-callable) | `none` | Counts addressable bodies of the active physics object. |
| `e:physics_body([index])` | `physics_body\|nil` | `server` (client-callable) | `none` | Opens the body at a zero-based index, default zero. |
| `body:body_index()` | `integer\|nil` | `server` (client-callable) | `none` | Returns the zero-based body index. |
| `body:owner()` | `entity\|nil` | `server` (client-callable) | `none` | Returns the entity owning this body. |
| `body:body_name()` | `string\|nil` | `server` (client-callable) | `none` | Returns the articulated body name when available. |
| `e:mass()` | `number\|nil` | `server` (client-callable) | `none` | Reads total mass in kilograms, summed across articulated bodies. |
| `body:mass()` | `number\|nil` | `server` (client-callable) | `none` | Reads the mass of this body in kilograms. |
| `e:set_mass(mass)` | `boolean` | `server` | `entity` | Sets total mass in kilograms, preserving articulated mass ratios until map end. |
| `body:set_mass(mass)` | `boolean` | `server` | `entity` | Sets positive mass in kilograms and restores it at map end. |
| `body:position()` | `vec3\|nil` | `server` (client-callable) | `none` | Reads the world position. |
| `body:set_position(value)` | `boolean` | `server` | `entity` | Sets the world position. |
| `body:velocity()` | `vec3\|nil` | `server` (client-callable) | `none` | Reads the linear velocity in units per second. |
| `body:set_velocity(value)` | `boolean` | `server` | `entity` | Sets the linear velocity in units per second. |
| `body:angular_velocity()` | `vec3\|nil` | `server` (client-callable) | `none` | Reads the angular velocity in radians per second. |
| `body:set_angular_velocity(value)` | `boolean` | `server` | `entity` | Sets the angular velocity in radians per second. |
| `e:angles()` | `angles\|nil` | `server` (client-callable) | `none` | Reads the orientation in degrees. |
| `body:angles()` | `angles\|nil` | `server` (client-callable) | `none` | Reads the orientation in degrees. |
| `e:set_angles(value)` | `boolean` | `server` | `entity` | Sets the orientation in degrees. |
| `body:set_angles(value)` | `boolean` | `server` | `entity` | Sets the orientation in degrees. |
| `e:rotate(pivot, axis, degrees)` | `boolean` | `server` | `entity` | Rotates about a world pivot and nonzero axis by an angle in degrees. |
| `body:rotate(pivot, axis, degrees)` | `boolean` | `server` | `entity` | Rotates about a world pivot and nonzero axis by an angle in degrees. |
| `e:impact_info(point)` | `table\|nil` | `server` (client-callable) | `none` | Returns inverse_mass, inverse_inertia, relative position and velocity at a world point. |
| `body:impact_info(point)` | `table\|nil` | `server` (client-callable) | `none` | Returns inverse_mass, inverse_inertia, relative position and velocity at a world point. |
| `e:apply_impulse(impulse [, point])` | `boolean` | `server` | `entity` | Applies an instantaneous impulse at a world point. |
| `body:apply_impulse(impulse [, point])` | `boolean` | `server` | `entity` | Applies an instantaneous impulse at a world point. |
| `body:add_force(force [, point])` | `boolean` | `server` | `entity` | Applies a force for one simulation step at a world point. |
| `body:wake_physics()` | `boolean` | `server` | `entity` | Wakes the physics simulation. |
| `body:sleep_physics()` | `boolean` | `server` | `entity` | Puts the simulation to rest. |
| `e:is_pushable([excluded_flags])` | `boolean\|nil` | `server` (client-callable) | `none` | Checks whether the body can be pushed with the supplied exclusion bits. |
| `e:sweep(displacement [, against])` | `table\|nil` | `server` (client-callable) | `none` | Tests a displacement against the world or just one other clip model. |
| `e:sweep_rotation(pivot, axis, degrees [, against])` | `table\|nil` | `server` (client-callable) | `none` | Tests a rotation against the world or just one other clip model. |
| `e:touching_contents([mask [, against]])` | `integer\|nil` | `server` (client-callable) | `none` | Reads overlapping contents against the world or one other clip model. |
| `e:contacts()` | `table[]\|nil` | `server` (client-callable) | `none` | Lists the current contacts and their surface and feature data. |
| `e:resting_entities()` | `entity[]\|nil` | `server` (client-callable) | `none` | Lists live entities resting against this entity. |
| `e:wake_resting()` | `boolean` | `server` | `entity` | Wakes the entities resting against this entity. |
| `physics.is_on_ground(entity [, other [, clip]])` | `boolean\|nil` | `server` (client-callable) | `none` | Tests for ground contact, optionally restricted to an entity and its clip index. |
| `mv:blocked_by()` | `entity\|nil` | `server` (client-callable) | `none` | Returns the entity blocking this mover or nil. |
| `e:is_solid()` | `boolean\|nil` | `server` (client-callable) | `none` | Reads collision for the whole object. |
| `e:set_solid(enabled)` | `boolean` | `server` | `entity` | Sets collision for the whole object until map end. |
| `e:friction()` | `number\|nil, number\|nil, number\|nil` | `server` (client-callable) | `none` | Reads linear, angular and contact friction from zero to one. |
| `e:set_friction(linear, angular, contact)` | `boolean` | `server` | `entity` | Sets linear, angular and contact friction from zero to one until map end. |
| `e:bounce()` | `number\|nil` | `server` (client-callable) | `none` | Reads bounciness from zero to one. |
| `e:set_bounce(factor)` | `boolean` | `server` | `entity` | Sets bounciness from zero to one until map end. |
| `e:inertia_scale()` | `vec3\|nil` | `server` (client-callable) | `none` | Reads positive inertia scales for the three axes. |
| `e:set_inertia_scale(scale)` | `boolean` | `server` | `entity` | Sets positive inertia scales for the three axes until map end. |
| `e:no_impact()` | `boolean\|nil` | `server` (client-callable) | `none` | Reads suppression of impacts. |
| `e:set_no_impact(enabled)` | `boolean` | `server` | `entity` | Sets suppression of impacts until map end. |
| `e:drop_to_floor([enabled])` | `boolean` | `server` | `entity` | Requests or cancels a drop to the floor on the next rigid body evaluation. |
| `e:is_outside_world()` | `boolean\|nil` | `server` (client-callable) | `none` | Checks whether the physics bounds are outside the world. |
| `e:collision_model()` | `table\|nil` | `server` (client-callable) | `none` | Reads enabled, bounds, world_bounds, contents, trace model count and available model surfaces. |
| `body:collision_model()` | `table\|nil` | `server` (client-callable) | `none` | Reads enabled, bounds, world_bounds, contents, trace model count and available model surfaces. |
| `e:joint_bodies(name)` | `physics_body\|nil, physics_body\|nil, vec3\|nil` | `server` (client-callable) | `none` | Reads both endpoints and the center of a named articulated constraint. |
| `e:set_joint_bodies(name, first [, second])` | `boolean` | `server` | `entity` | Connects a named constraint to two distinct bodies of this entity or to the world until map end. |
| `body:is_on_ground([other [, clip]])` | `boolean\|nil` | `server` (client-callable) | `none` | Tests for ground contact, optionally restricted to an entity and its clip index. |
| `body:friction()` | `number\|nil, number\|nil, number\|nil` | `server` (client-callable) | `none` | Reads linear, angular and contact friction from zero to one. |
| `body:set_friction(linear, angular, contact)` | `boolean` | `server` | `entity` | Sets linear, angular and contact friction from zero to one until map end. |
| `body:bounce()` | `number\|nil` | `server` (client-callable) | `none` | Reads bounciness from zero to one. |
| `body:set_bounce(factor)` | `boolean` | `server` | `entity` | Sets bounciness from zero to one until map end. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.physics_update(key, fn(entity, step, end_time, changed) [, opts])` |  | `notify` | `server` | Reports the owner, step and end time in seconds and change flag after a physics evaluation. |
| `on.collide(key, fn(entity, physics_id, hit, velocity) [, opts])` |  | `notify` | `server` | Reports an entity collision, its physics id, hit and incoming velocity before the engine responds. |

#### physics/clip

Clip model, material and visibility queries.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `physics.trace_box(from, to, mins, maxs [, opts])` | `table\|nil` | `server` (client-callable) | `none` | Sweeps a box with local bounds and optional initial angles. Options: `mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `angles` (angles) Initial box orientation in degrees. |
| `physics.sweep_rotation(start, pivot, axis, degrees [, opts])` | `table\|nil` | `server` (client-callable) | `none` | Sweeps a point or box about a world pivot by an angle in degrees. Options: `mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `mins` (vec3) Local low corner, paired with maxs; `maxs` (vec3) Local high corner, paired with mins; `angles` (angles) Initial box orientation in degrees. |
| `physics.point_contents(point [, opts])` | `integer\|nil` | `server` (client-callable) | `none` | Returns the contents bits at the supplied world point. Options: `mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity. |
| `physics.box_contents(mins, maxs [, opts])` | `integer\|nil` | `server` (client-callable) | `none` | Returns the contents bits at the supplied world bounds. Options: `mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity. |
| `physics.in_pvs(point)` | `boolean\|nil` | `server` (client-callable) | `none` | Tests whether the point lies in the current player visibility set. |
| `physics.material_surface(material_name)` | `table\|nil` | `server` (client-callable) | `none` | Reads content_flags, surface_flags and surface_type from a loaded material parameter block. |
| `physics.world(path)` | `any` | `server` (client-callable) | `none` | Reads a reflected clip or pvs field of the active world by dotted path. |

#### physics/math

Vectors, orientations and coordinate conversions.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `physics.vec3(x, y, z)` | `vec3` | `shared` | `none` | Builds a vector with arithmetic, length, normalized, dot, cross and distance methods. |
| `physics.angle_vectors(angles)` | `vec3, vec3, vec3` | `shared` | `none` | Returns forward, right and up for pitch, yaw and roll in degrees. |
| `physics.to_angles(direction)` | `angles` | `shared` | `none` | Converts a nonzero direction to pitch and yaw in degrees with zero roll. |
| `physics.slerp(from, to, fraction)` | `angles` | `shared` | `none` | Interpolates degree orientations along the shortest quaternion arc for a fraction from zero to one. |
| `physics.box_contains(mins, maxs, point)` | `boolean` | `shared` | `none` | Tests a point against inclusive axis-aligned bounds. |
| `physics.boxes_intersect(mins, maxs, other_mins, other_maxs)` | `boolean` | `shared` | `none` | Tests two axis-aligned boxes including touching faces. |
| `e:to_world(point [, direction])` | `vec3\|nil` | `server` (client-callable) | `none` | Transforms a point to world space, skipping translation for a direction. |
| `e:to_local(point [, direction])` | `vec3\|nil` | `server` (client-callable) | `none` | Transforms a point to local space, skipping translation for a direction. |

#### physics/world

Queries of the world around the script: nearby entities, line traces, the ground, the difficulty and development notes.

`physics`: World collision, contents, visibility and vector math. Exposes build `13954591` integer bitmask constants on `physics.*`: content flags `physics.CONTENTS_SOLID` (`0x00000001`), `physics.CONTENTS_OPAQUE` (`0x00000002`), `physics.CONTENTS_WATER` (`0x00000004`), `physics.CONTENTS_PLAYERCLIP` (`0x00000008`), `physics.CONTENTS_MONSTERCLIP` (`0x00000010`), `physics.CONTENTS_HOLOGRAM` (`0x00000020`), `physics.CONTENTS_MOVEABLECLIP` (`0x00000040`), `physics.CONTENTS_SHOTCLIP` (`0x00000080`), `physics.CONTENTS_IKCLIP` (`0x00000100`), `physics.CONTENTS_AIAWARE` (`0x00000200`), `physics.CONTENTS_AI` (`0x00000400`), `physics.CONTENTS_PROJECTILE` (`0x00000800`), `physics.CONTENTS_CORPSE` (`0x00001000`), `physics.CONTENTS_BREAKABLE` (`0x00002000`), `physics.CONTENTS_TRIGGER` (`0x00004000`), `physics.CONTENTS_PLAYER` (`0x00008000`), `physics.CONTENTS_TEAM_ONE` (`0x00010000`), `physics.CONTENTS_OBSTACLE` (`0x00020000`), `physics.CONTENTS_TEAM_TWO` (`0x00040000`), `physics.CONTENTS_PLAYERCOVERCLIP` (`0x00080000`), `physics.CONTENTS_SOLIDPUSHABLE` (`0x00100000`), `physics.CONTENTS_PLAYERFOCUS` (`0x00200000`), `physics.CONTENTS_PUSHABLE` (`0x00400000`), `physics.CONTENTS_NO_TELEPORT` (`0x00800000`), `physics.CONTENTS_WALL_GRAB_CLIP` (`0x01000000`), `physics.CONTENTS_TEAM_THREE` (`0x02000000`), `physics.CONTENTS_AAS_SOLID` (`0x04000000`), `physics.CONTENTS_AAS_OBSTACLE` (`0x08000000`), `physics.CONTENTS_AAS_CLUSTER_PORTAL` (`0x10000000`), `physics.CONTENTS_TEAM_FOUR` (`0x20000000`), `physics.CONTENTS_NOCOVER` (`0x40000000`), `physics.CONTENTS_DO_NOT_USE` (`0x80000000`), `physics.CONTENTS_REMOVE_UTIL` (`0xEBFFFFFF`); trace masks `physics.MASK_SOLID` (`0x00100001`), `physics.MASK_MONSTERSOLID` (`0x0010A011`), `physics.MASK_PLAYERSOLID` (`0x00108409`), `physics.MASK_PLAYERREPULSOR` (`0x00100409`), `physics.MASK_NPCSOLID` (`0x00100011`), `physics.MASK_PLAYERDEADSOLID` (`0x00100009`), `physics.MASK_WATER` (`0x00000004`), `physics.MASK_OPAQUE` (`0x00100003`), `physics.MASK_PLAYERFOCUS` (`0x0030B8C3`), `physics.MASK_FOCUSTRACKER` (`0x0030A8C3`), `physics.MASK_SHOT` (`0x00103085`), `physics.MASK_PROJECTILE` (`0x00103081`), `physics.MASK_RADIUS_DAMAGE` (`0x00102881`), `physics.MASK_THIRDPERSONCROSSHAIR` (`0x0012A401`), `physics.MASK_AI_TRACE` (`0x00103487`), `physics.MASK_AI_VISIBILITY` (`0x00001403`), `physics.MASK_AI_SOLID` (`0x00100013`), `physics.MASK_BOT_VISIBILITY` (`0x00000083`), `physics.MASK_ALL` (`0xFFFFFFFF`), `physics.MASK_DEMON` (`0x00123095`).

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `physics.entities_near(center, radius)` | `entity[]` | `server` (client-callable) | `none` | Returns the entities within a radius of a point, nearest first. |
| `physics.overlap_box(center, half_extents [, opts])` | `entity[]` | `server` (client-callable) | `none` | Runs a synchronous KD-tree bounds query and returns every distinct entity touching an axis-aligned box. Options: `content_mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name, default all; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `max_results` (integer) Result limit from 1 to 1024, default 256. |
| `physics.overlap_sphere(center, radius [, opts])` | `entity[]` | `server` (client-callable) | `none` | Returns every distinct entity whose clip bounds intersect a sphere, sorted nearest first. Options: `content_mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name, default all; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `max_results` (integer) Result limit from 1 to 1024, default 256. |
| `physics.sweep_capsule(start_pos, end_pos, radius [, opts])` | `table[]` | `server` (client-callable) | `none` | Sweeps a capsule synchronously from start_pos to end_pos and returns every entity hit along the segment in sweep order. Options: `content_mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name, default all; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `max_results` (integer) Result limit from 1 to 1024, default 256. |
| `physics.trace(from, to [, opts])` | `table\|nil` | `server` (client-callable) | `none` | Traces a line, or a thick line, through the world and returns what it first hits. Options: `mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `radius` (number) Rim radius in game units for a thick line, exclusive with box bounds; `samples` (integer) Number of rim rays from 1 to 1024, default 8; `mins` (vec3) Local low corner, paired with maxs; `maxs` (vec3) Local high corner, paired with mins. |
| `e:sweep_body(to)` | `table\|nil` | `server` (client-callable) | `none` | Sweeps a demon's body from where it stands to a point and returns what would stop it. |
| `physics.ground_below(position [, opts])` | `vec3\|nil` | `server` (client-callable) | `none` | Returns the point on the ground below a position, found by tracing straight down. Options: `mask` (integer\|string) A 32-bit mask or a MASK_ or CONTENTS_ name; `ignore` (entity\|entity[]) One entity or an array to skip, defaulting to the start entity; `raise` (number) Distance above the start; `depth` (number) Downward distance in game units; `min_up` (number) Minimum upward normal component from -1 to 1. |
| `physics.noting()` | `boolean` | `shared` | `none` | Tells whether a development tool is listening for notes. |
| `physics.note(text)` |  | `shared` | `none` | Hands one line of text to the development tool listening for notes, and does nothing when none listens. |
| `physics.mask(name)` | `integer` | `shared` | `none` | Resolves a name from enum("contentMask_t") or enum("contentsFlags_t"), MASK_ALL, MASK_DEMON or a 32-bit integer. |
| `physics.try_travel(actor, pos [, opts])` | `boolean, string\|nil` | `server` | `entity` | Sweeps the destination hull and relinks the actor with optional facing and velocity in one call. Options: `angles` (table) Pitch, yaw and roll in degrees; `yaw` (number) Heading in degrees instead of angles; `velocity` (vec3) World velocity after travel. |
| `physics.mover_info(entity)` | `table\|nil` | `server` | `none` | Reads a native mover's live pusher, motion and pose. |

---

### Module: render

Effects, ribbons, beams, world decals, dynamic lights, environment volumes, POI markers, and 3D debug draws. (5 parts: `render/bind`, `render/combat`, `render/environment`, `render/hud`, `render/world`; **54** calls, **1** hook).

#### render/bind

Per-model visibility and shader parameters.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:set_opacity(opacity)` | `boolean` | `server` (client-callable) | `entity` | Sets how see-through the entity is. |
| `e:set_render_parm(name_or_index, value [, opts])` | `boolean` | `server` (client-callable) | `entity` | Sets a shader parameter on the entity's render model. Options: `y` (number) Override the y component; `z` (number) Override the z component; `w` (number) Override the w component. |
| `e:mirror_parent_looks(enable)` | `boolean` | `server` (client-callable) | `entity` | Makes this attached entity copy its parent's opacity and render-parameter changes, such as fades and highlights. |

#### render/combat

Effects, ribbons, line of sight, hitscans and decals.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `render.hitscan(attacker, from, direction, damage [, opts])` | `table\|nil` | `server` | `none` | Traces one ray or a deterministic cone of rays and applies the named damage at each hit. Options: `range` (number) Maximum travel in game units, default 8192; `spread` (number) Cone half-angle in degrees, 0 to 180, default 0; `count` (integer) Number of rays, 1 to 4096, default 1; `decal` (string) Atlas material at each impact; `tracer_decl` (string) Ribbon along each visible ray. |
| `render.play_effect(target, where [, direction_or_joint [, opts]])` | `boolean\|entity\|nil` | `server` | `entity` | Starts a named effect condition on an entity, or spawns one of the mod's effects at a position or on an entity. Options: `colour` (color) RGB tint for SDK effects; `owner` (entity) Parent entity for damage attribution. |
| `render.move_effect(effect, position [, direction])` | `boolean` | `server` | `entity` | Moves, and optionally turns, an effect entity that play_effect spawned at a position. |
| `render.stop_effect(target [, condition])` | `boolean` | `server` | `entity` | Stops an effect condition on an entity, or removes an effect entity spawned at a position. |
| `render.draw_beam(start, finish [, decl_or_opts [, opts]])` | `boolean` | `client` | `hud` | Draws a beam between two world positions this frame using a loaded ribbon declaration. Options: `width` (number) Full width in game units, default from declaration or edge pair; `start_width` (number) Width at the first knot; `end_width` (number) Width at the last knot; `color` (color) RGB or RGBA, default white; `decl` (string) Loaded or mod-created ribbon name, independent of emitter; `ribbon_decl` (string) Ribbon name when decl is absent; `material` (string) Loaded material to use for this draw; `uv_scale` (number) Longitudinal texture scale, default 1; `v_range` (table) Two transverse texture coordinates; `flipbook` (table) Cell from 0 to 255 and blend from 0 to 1 as {cell=...,blend=...}; `view_offset` (table) Shift toward the viewer with {origin=vec3,distance=number}. |
| `render.end_effects_at_once([effect])` | `boolean` | `server` | `entity` | Makes stopped effects of this mod end at once instead of fading out. |
| `render.project_decal(material, position, normal [, opts])` | `boolean\|nil, integer\|nil` | `client` | `entity` | Projects an atlas-backed world decal onto geometry at a position and surface normal, automatically cleaned up on map end. Options: `size` (number\|table) Square size or {width,height}, default 32; `depth` (number) Projection depth, default 16; `angle` (number) Rotation in degrees, random by default; `opacity` (number) Opacity from 0 to 1, default 1; `lifetime` (number) Seconds up to 120, default 15; `fade_out` (number) Seconds up to 120, default 3; `fade_in` (number) Seconds up to 120, default 0; `emissive_lifetime` (number) Seconds up to 120, default 2.5; `emissive_tint` (table) RGB and optional HDR multiplier; `diffuse_tint` (table) RGB and optional HDR multiplier; `priority` (integer) Signed 16-bit priority, default 100; `normal_blend` (number) Normal blending, default -1; `threshold_blend` (number) Threshold blending, default 0; `spec_color` (table) Specular RGBA, default white; `opacity_parms` (table) Four opacity multipliers, default all 1; `cull` (boolean) Allow early culling, without a removal token; `flip_h` (boolean) Mirror horizontally; `flip_v` (boolean) Mirror vertically; `stamped` (boolean) Stamp into the surface; `bake_into_lightmap` (boolean) Allow baking into the lightmap, default true. |
| `render.remove_decal(handle)` | `boolean` | `client` | `none` | Removes a projected world decal by handle. |
| `e:draw_ribbon(points [, color_or_opts [, opts]])` | `boolean` | `client` | `hud` | Draws a ribbon this frame using the emitter or an explicit ribbon declaration. Options: `width` (number) Full width in game units, default from declaration or edge pair; `start_width` (number) Width at the first knot; `end_width` (number) Width at the last knot; `color` (color) RGB or RGBA, default white; `decl` (string) Loaded or mod-created ribbon name, independent of emitter; `ribbon_decl` (string) Ribbon name when decl is absent; `material` (string) Loaded material to use for this draw; `uv_scale` (number) Longitudinal texture scale, default 1; `v_range` (table) Two transverse texture coordinates; `flipbook` (table) Cell from 0 to 255 and blend from 0 to 1 as {cell=...,blend=...}; `view_offset` (table) Shift toward the viewer with {origin=vec3,distance=number}. |
| `e:draw_ribbon_strip(knots, v [, opts])` | `boolean` | `client` | `hud` | Draws a strip from pairs of world-space edge points with explicit texture coordinates. Options: `width` (number) Full width in game units, default from declaration or edge pair; `start_width` (number) Width at the first knot; `end_width` (number) Width at the last knot; `color` (color) RGB or RGBA, default white; `decl` (string) Loaded or mod-created ribbon name, independent of emitter; `ribbon_decl` (string) Ribbon name when decl is absent; `material` (string) Loaded material to use for this draw; `uv_scale` (number) Longitudinal texture scale, default 1; `v_range` (table) Two transverse texture coordinates; `flipbook` (table) Cell from 0 to 255 and blend from 0 to 1 as {cell=...,blend=...}; `view_offset` (table) Shift toward the viewer with {origin=vec3,distance=number}. |
| `e:start_fx(condition)` | `boolean` | `server` | `none` | Starts a native fxCondition_t action on this entity via virtual idEntity::StartFX. |
| `e:stop_fx(condition)` | `boolean` | `server` | `none` | Stops a native fxCondition_t action on this entity via virtual idEntity::StopFX. |
| `e:can_see_from(other, tag [, opts])` | `boolean\|nil` | `server` (client-callable) | `none` | Tells whether a clear line runs from a tag or joint of this entity to another entity. Options: `target_offset` (number\|vec3) Vertical or world offset, default 40 up from origin or zero from a tag; `target_tag` (string) Target tag or joint in place of its origin; `mask` (integer\|string) Trace contents mask or default, demon or all. |
| `fx:is_spawned_effect()` | `boolean` | `server` | `none` | Tests whether this mod spawned this effect at a position and still owns it. |

#### render/environment

Environment emitters, areas and customization colors.

`env_area`: A box of the world lit by one of this mod's environments, as environment_area returns it.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:recolour(colours)` | `boolean\|nil` | `server` | `entity` | Changes the entity's customization colour regions (primary, secondary, pattern, scratches, dirt, glow), optionally fading over a number of seconds. |
| `render.set_environment(name [, opts])` | `boolean\|nil` | `server` | `environment` | Lays one of this mod's environments over the level's own lighting on every player's view, replacing the mod's previous environment. Options: `origin` (vec3) Emitter position, default world origin; `yaw` (number) Emitter heading in degrees, default zero. |
| `render.environment_area(name, corner_a, corner_b)` | `env_area\|nil` | `server` | `environment` | Applies one of this mod's environments inside a box in the world and returns the area, whose remove() ends it. |
| `render.clear_environment()` | `boolean` | `server` | `environment` | Removes the environment set with set_environment, blending the level's own lighting back. |
| `env_area:remove()` | `boolean` | `server` | `environment` | Ends the area so the level's own lighting returns inside its box. |

#### render/hud

Frame painting and world geometry.

`draw3d`: Draws world geometry during on.hud_paint.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `draw3d.line(from, to [, color [, depth_test]])` | `boolean` | `client` | `hud` | Draws a line between two world positions for one frame. |
| `draw3d.box(center, half_extents [, color [, depth_test]])` | `boolean` | `client` | `hud` | Draws the edges of an axis-aligned box in the world for one frame. |
| `draw3d.sphere(center, radius [, opts])` | `boolean` | `client` | `hud` | Draws a wireframe sphere of three rings in the world for one frame. Options: `color` (color) Opaque white when left out; `segments` (integer) Lines per ring, 16 by default; clamped to 6..48; `depth_test` (boolean) true (the default) hides the sphere behind solid geometry; false draws it over everything. |
| `draw3d.arrow(from, to [, color [, depth_test]])` | `boolean` | `client` | `hud` | Draws a line with an arrowhead at its end in the world for one frame. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.hud_paint(key, fn(hud) [, opts])` |  | `notify` | `client` | Calls the handler every frame with a drawing surface for shapes, images and text over the view. |

#### render/world

Light controls, shader parameters, visibility, presentation and objective markers.

`render`: World drawing, lighting, effects and presentation on the current map.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `e:opacity()` | `number\|nil` | `shared` | `none` | Reads the current model opacity or nil when the model is gone. |
| `e:render_parm(name_or_index)` | `table\|nil` | `shared` | `none` | Reads the four components of a numeric model override or nil if none is set. |
| `render.environment()` | `string\|nil` | `server` | `none` | Returns this mod's active environment name or nil when its emitter is gone. |
| `lt:is_on()` | `boolean\|nil` | `shared` | `none` | Reads whether the light is on or nil for a removed light. |
| `lt:set_on(value)` | `boolean` | `server` | `entity` | Changes whether the light is on and schedules a visual update on the host. |
| `lt:intensity()` | `number\|nil` | `shared` | `none` | Reads the non-negative light intensity or nil for a removed light. |
| `lt:set_intensity(value)` | `boolean` | `server` | `entity` | Changes the non-negative light intensity and schedules a visual update on the host. |
| `lt:color()` | `table\|nil` | `shared` | `none` | Reads the red, green, blue and alpha channels or nil for a removed light. |
| `lt:set_color(value)` | `boolean` | `server` | `entity` | Changes the red, green, blue and alpha channels and schedules a visual update on the host. |
| `lt:radius()` | `vec3\|nil` | `shared` | `none` | Reads the light radii in world units or nil for a removed light. |
| `lt:set_radius(value)` | `boolean` | `server` | `entity` | Changes the light radii in world units and schedules a visual update on the host. |
| `e:refresh_visuals()` | `boolean` | `server` | `entity` | Requests presentation after a reflected edit with entity:set on fields the class reads at presentation. |
| `render.parm(name_or_index)` | `table\|nil` | `client` | `none` | Reads four numbers from the local render store before any view-specific environment blend. |
| `render.set_parm(name_or_index, value)` | `boolean` | `client` | `environment` | Sets a numeric parameter on this peer until map end, repeating a scalar across RGB and keeping unspecified components. |
| `render.cvar(name)` | `string\|number\|nil` | `client` | `none` | Reads a map-scoped presentation variable on this machine. |
| `render.set_cvar(name, value)` | `boolean` | `client` | `cvar` | Sets a client presentation variable through the console policy and restores it at map end. |
| `render.area_at(position)` | `integer\|nil` | `shared` | `none` | Returns the local render area containing a point or nil outside the area tree. |
| `render.find_portal(mins, maxs)` | `integer\|nil` | `shared` | `none` | Finds the first portal whose winding bounds overlap the box or nil if none do. |
| `render.portal_state(index)` | `integer\|nil` | `shared` | `none` | Reads the three local portal blocking bits or nil for an invalid index. |
| `render.portal_data(index [, side])` | `table\|nil` | `client` | `none` | Reads blocking_bits, into_area and area through the three reflected portal records. |
| `render.set_portal_state(index, state)` | `boolean` | `shared` | `environment` | Updates the local portal channels until map end or a door changes them. |
| `render.trace_visible(start, finish [, opts])` | `table\|nil` | `shared` | `none` | Traces drawn models and returns hit, fraction, position and the surface normal on impact. Options: `include_miss` (boolean) Return the end point at fraction 1 on a miss instead of nil. |
| `e:poi()` | `integer\|nil` | `server` | `none` | Returns the first SnapMap element marking this entity or nil when unmarked. |
| `e:set_poi(marker)` | `boolean` | `server` | `entity` | Moves one native SnapMap objective marker to this entity or clears markers placed by this mod. |
| `render.clear_pois()` | `boolean` | `server` | `entity` | Removes this mod's live POI markers without clearing other targets. |
| `render.draw_box(mins, maxs [, opts])` | `boolean` | `client` | `hud`, `cvar` | Queues a world box in the local debug pass and enables that pass for this map. Options: `color` (color) RGB or RGBA in 0 to 1, default white; `duration` (number) Seconds, default zero for this frame; `depth_test` (boolean) Hide behind solid surfaces by default; `origin` (vec3) Local bounds origin, default zero. |
| `render.draw_polygon(points [, opts])` | `boolean` | `client` | `hud`, `cvar` | Queues a filled world polygon in the local debug pass and enables it for this map. Options: `color` (color) RGB or RGBA in 0 to 1, default white; `duration` (number) Seconds, default zero for this frame; `depth_test` (boolean) Hide behind solid surfaces by default. |
| `render.draw_text(text, position [, opts])` | `boolean` | `client` | `hud`, `cvar` | Queues world text in the local debug pass and enables it for this map. Options: `color` (color) RGB or RGBA in 0 to 1, default white; `duration` (number) Seconds, default zero for this frame; `depth_test` (boolean) Hide behind solid surfaces by default; `scale` (number) Text scale, default 1; `angle` (number) Billboard rotation, default 0; `center` (boolean) Center text, default false; `bold` (boolean) Use the heavier style, default false; `axis` (vec3[]) Three basis vectors for oriented text instead of a billboard. |

---

### Module: ui

Immediate 2D HUD painting, Player HUD configs, native 3D Praetor visor control, HUD snapshots/events, stock widget masks, software cursor, key queries, ActionScript SWF movies, and rumble. (4 parts: `ui/hud`, `ui/input`, `ui/movie`, `ui/player`; **64** calls, **4** hooks).

#### ui/hud

Paint shapes, images and text and control the local HUD and cursor.

`hud`: The drawing surface on.hud_paint passes to its handler; what a handler draws lasts for one frame. It carries `hud.width` (number: The view's width in pixels), `hud.height` (number: The view's height in pixels), `hud.salt` (string: The painting mod's namespace), `hud.layers` (table: Ordered, independent copies of this frame's HUD contributions).

`ui`: Play-mode UI controls usable from any handler: stock HUD widget hide masks, interactive software cursor, world projection and text measurement.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `hud.rect(x, y, w, h [, color])` | `boolean` | `client` | `hud` | Fills a rectangle of the view with a colour. |
| `hud.outline(x, y, w, h [, thickness [, color]])` | `boolean` | `client` | `hud` | Draws the border of a rectangle. |
| `hud.bar(x, y, w, h, fraction [, fill [, background]])` | `boolean` | `client` | `hud` | Draws a progress bar that is filled from the left by a fraction of its width. |
| `hud.image(x, y, w, h, material [, color [, uv]])` | `boolean` | `client` | `hud` | Draws a material as an image in a rectangle of the view. |
| `hud.image_rot(x, y, w, h, angle_deg, material [, color [, uv]])` | `boolean` | `client` | `hud` | Draws a material rotated around its center using a 4-corner quad. |
| `hud.quad(points [, color [, opts]])` | `boolean` | `client` | `hud` | Draws a solid or textured quadrilateral from clockwise corners starting at the top left. Options: `material` (string\|game_name) A mod material or native(name). Omit for a solid quad; `uv` (number[]) A rectangle {s1,t1,s2,t2} or four s,t pairs. Defaults to the full image. |
| `hud.line(x1, y1, x2, y2 [, thickness [, color]])` | `boolean` | `client` | `hud` | Draws a 2D line segment tessellated directly into GUI triangles. |
| `hud.circle(cx, cy, radius [, opts])` | `boolean` | `client` | `hud` | Draws a filled or stroked 2D circle tessellated into GUI triangles. Options: `color` (color) Opaque white when left out; `filled` (boolean) true fills a solid disc; false (the default) strokes a ring; `thickness` (number) Ring stroke width in pixels when not filled; 2 by default, at least 1; `segments` (integer) Ring tessellation segments, 32 by default; clamped to 8..96. |
| `hud.arc(cx, cy, radius, start_deg, end_deg [, opts])` | `boolean` | `client` | `hud` | Draws a circular arc or wedge tessellated into GUI triangles. Options: `thickness` (number) Stroke width in pixels; 2 by default, fills a wedge when at least radius; `color` (color) Opaque white when left out; `segments` (integer) Tessellation segments, 24 by default; clamped to 4..96. |
| `hud.text(x, y, text [, opts])` | `boolean` | `client` | `hud` | Writes text on the view. Options: `color` (color) White by default; `scale` (number) Size multiplier from 0.25 to 8, default 1; `proportional` (boolean) Use glyph advances, on by default for a named font; `font` (string) A local font id, pinned mods/<salt>/fonts/<id> or shipped family. Missing fonts use console metrics. Shipped resident families include tt_supermolot, tt_supermolot_bold, tt_supermolot_light, tt_supermolot_thin, tt_supermolot_thin_mono, eurostileconreg, square721_cn_tl, square721_ex_tl, pragmatica_book, venacti_rg (legacy names korataki_rg, idakagi_semibold, microgrammadbolext, uniwars_rg, zero_threes alias to resident faces); `shear_x` (number) Shift each corner right by this factor times its height above the baseline. Defaults to zero; `shear_y` (number) Shift each corner down by this factor times its horizontal distance from the aligned line origin. Defaults to zero; `shadow` (boolean\|table) Draw a shadow first. True uses {x=1.5,y=1.5,color={0,0,0,0.65}} in screen pixels. Supply a table to customize it; `tracking` (number) Extra pixels per glyph advance before scale, zero by default; `allow_override` (boolean) Use the local Player HUD font when selected. Set false to keep the requested font; `align` (string) Horizontal anchor: left (default), center or right. |
| `ui.measure_text(text [, opts])` | `number, number` | `client` | `none` | Measures the rendered width and height of a string in HUD pixels. Options: `color` (color) White by default; `scale` (number) Size multiplier from 0.25 to 8, default 1; `proportional` (boolean) Use glyph advances, on by default for a named font; `font` (string) A local font id, pinned mods/<salt>/fonts/<id> or shipped family. Missing fonts use console metrics. Shipped resident families include tt_supermolot, tt_supermolot_bold, tt_supermolot_light, tt_supermolot_thin, tt_supermolot_thin_mono, eurostileconreg, square721_cn_tl, square721_ex_tl, pragmatica_book, venacti_rg (legacy names korataki_rg, idakagi_semibold, microgrammadbolext, uniwars_rg, zero_threes alias to resident faces); `tracking` (number) Extra pixels per glyph advance before scale, zero by default; `allow_override` (boolean) Use the local Player HUD font when selected. Set false to keep the requested font; `align` (string) Horizontal anchor: left (default), center or right. |
| `ui.player_hud()` | `hud_config` | `client` | `none` | Reads the local player's Player HUD settings, using default for missing choices and an empty salt for built-ins. |
| `ui.active_player_hud()` | `hud_config` | `client` | `none` | Reads the local player's Player HUD settings, using default for missing choices and an empty salt for built-ins. |
| `ui.hud_state()` | `hud_state\|nil` | `client` | `none` | Reads the last completed local HUD frame before widget suppression, with durations in milliseconds and fractions ranging from zero to one. |
| `ui.hud_material(material)` | `string` | `client` | `none` | Resolves a HUD icon in the publisher's namespace so a receiving theme can draw the returned name with native(path). |
| `ui.world_to_screen(pos [, y [, z]])` | `number\|nil, number\|nil, boolean\|nil` | `client` | `none` | Projects a 3D world position onto the HUD view, returning nil when behind the camera. |
| `ui.set_stock_mask([opts])` | `boolean` | `client` | `hud` | Applies persistent hide and show bitmasks to the stock player HUD elements until map end. Options: `hide_mask` (integer) Bitmask of idPlayerHud::hudElements bits to clear (e.g. 1 health, 2 weaponinfo, 8 reticle, 0x80000 objectives); `show_mask` (integer) Bitmask of idPlayerHud::hudElements bits to force on; `special_hide` (integer) Bitmask of specialHudElements bits to clear (weapon mod displays, vega_vo, cinematic); `special_show` (integer) Bitmask of specialHudElements bits to force on. |
| `ui.hide_widget(name [, hidden])` | `boolean` | `client` | `hud` | Hides or restores one named stock HUD widget until map end. |
| `ui.stock_mask()` | `integer, integer, integer, integer` | `client` | `none` | Returns the active stock HUD hide and show bitmasks. |
| `ui.set_native_weapon_hud([opts])` | `boolean` | `client` | `hud` | Drives the stock 3D Praetor weapon visor with custom weapon telemetry while the Default HUD theme is active. Options: `title` (string) Weapon or mode title shown on the visor header; `primary_text` (string) Formatted primary readout such as 71 / 355, 84% or READY; `icon` (string\|game_name) Weapon silhouette material in this mod, or native(name); `bar_pct` (number) Curved ammo bar fill percentage from 0 to 100; `uses_ammo` (boolean) true by default to show the primary readout and curved bar; false for unarmed or silent tools; `low` (boolean) true for low-ammo warning state; `empty` (boolean) true for empty or overheated red alert state; `infinite` (boolean) true when infinite ammo is active. |
| `ui.set_cursor(enabled)` | `boolean` | `client` | `hud` | Enables or disables the Play-mode interactive cursor without mutating DirectInput state. |
| `ui.cursor()` | `number, number, boolean` | `client` | `none` | Reads the live Play-mode software cursor position and active flag. |
| `ui.show_text(player, place, text [, colour [, seconds]])` | `boolean` | `client` | `hud` | Shows a line of text in one of three places on a player's screen, optionally for a number of seconds. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.player_hud_changed(key, fn(cfg) [, opts])` |  | `notify` | `client` | Delivers the local player's updated ui.player_hud() table before painting a changed selection. |
| `on.hud_event(key, fn(ev) [, opts])` |  | `notify` | `client` | Delivers copied local impulses before HUD paint, each with time_ms and a kind of damage_taken, hit_confirmed, kill_feed, pickup, weapon_pickup, notification, speaker_start, speaker_stop, popup_message, transmission, codex_notify or callout. |
| `on.hud_collect(key, fn(salt, publish) [, opts])` |  | `notify` | `client` | Collects plain HUD tables from each mod after events and before painting, where publish(table) stamps the caller's salt and copies values for this frame only. |

#### ui/input

Local keys, bindings, dialog and pause state.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ui.key_down(key)` | `boolean\|nil` | `client` | `none` | Reads a held key or button by name or number, even when a filter consumed the event. |
| `ui.key_name(key_num)` | `string\|nil` | `client` | `none` | Returns the engine name for a key number or nil for an unnamed key. |
| `ui.keys_for(bind [, opts])` | `string[]` | `client` | `none` | Lists unique key names for an exact command across the local binding sets. Options: `set` (integer) Restrict to a bind set from 0 to 10, default all. |
| `ui.ask(title, text [, opts])` | `boolean` | `client` | `hud` | Shows one local shell question and calls the optional callback with the answer. Options: `callback` (function) Receives true on acceptance or false on dismissal; `notice` (boolean) Use an accept button only, default false. |
| `ui.is_paused()` | `boolean\|nil` | `client` | `none` | Reports whether local gameplay is paused. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.before_input_event(key, fn(event) [, opts])` | `boolean\|nil` false keeps the event from the game | `filter` | `client` | Calls the handler for every key, button, character and mouse event of this machine before the game's menus and bindings see it; returning false keeps it from them. |

#### ui/movie

Mod movies, ActionScript and focus.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ui.movie(name)` | `movie\|nil, string\|nil` | `client` | `hud` | Loads a private movie from this mod by its SWF stem, with policy-checked console access. |
| `mv:show()` | `boolean` | `client` | `hud` | Activates this movie. |
| `mv:is_shown()` | `boolean\|nil` | `client` | `none` | Reports whether this movie is active. |
| `mv:hide()` | `boolean` | `client` | `hud` | Deactivates this movie and releases input focus. |
| `mv:focus(enabled)` | `boolean` | `client` | `hud` | Routes input to this active movie while enabled. |
| `mv:is_focused()` | `boolean\|nil` | `client` | `none` | Checks whether this movie owns local input. |
| `mv:value(path)` | `number\|string\|boolean\|nil` | `client` | `none` | Reads a scalar ActionScript variable by path. |
| `mv:set_value(path, value)` | `boolean` | `client` | `hud` | Assigns a scalar ActionScript variable by path. |
| `mv:call(path [, ...])` | `number\|string\|boolean\|nil` | `client` | `none` | Calls an ActionScript function with its owning object and returns its scalar result. |
| `mv:on(name, fn)` | `boolean` | `client` | `hud` | Binds a Lua function on this movie only or removes it with nil. |
| `hud.movie(mv [, opts])` | `boolean` | `client` | `hud` | Queues an active movie for this paint frame. Options: `time` (number) Movie time in seconds, default elapsed time; `force` (boolean) Pass the native render flag, default false. |

#### ui/player

Local HUD elements, layout, notifications and rumble.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ui.hud_element(name [, opts])` | `hud_element\|nil, string\|nil` | `client` | `hud` | Creates a named element on the local HUD until removed or the map ends. Options: `text` (string) Literal label, empty by default; `material` (string\|game_name) Image name, default white; `rect` (table) Pixel rectangle {x,y,width,height}, default {0,0,64,64}; `uv` (table) Texture rectangle {s1,t1,s2,t2}, default full image; `color` (color) Tint, white by default; `visible` (boolean) Show immediately by default; `text_scale` (number) Positive scale, default 1; `alignment` (string) left, center or right, default left. |
| `ply:hud_element(name [, opts])` | `hud_element\|nil, string\|nil` | `client` | `hud` | Creates a named element on the local HUD until removed or the map ends. Options: `text` (string) Literal label, empty by default; `material` (string\|game_name) Image name, default white; `rect` (table) Pixel rectangle {x,y,width,height}, default {0,0,64,64}; `uv` (table) Texture rectangle {s1,t1,s2,t2}, default full image; `color` (color) Tint, white by default; `visible` (boolean) Show immediately by default; `text_scale` (number) Positive scale, default 1; `alignment` (string) left, center or right, default left. |
| `elem:show()` | `boolean` | `client` | `hud` | Shows this element. |
| `elem:hide()` | `boolean` | `client` | `hud` | Hides this element. |
| `elem:is_shown()` | `boolean\|nil` | `client` | `none` | Reports whether this element is visible. |
| `elem:remove()` | `boolean` | `client` | `hud` | Removes this element and invalidates its handle. |
| `elem:text()` | `string\|nil` | `client` | `none` | Returns the text of this element. |
| `elem:set_text(text)` | `boolean` | `client` | `hud` | Sets the text of this element. |
| `elem:material()` | `string\|nil` | `client` | `none` | Returns the material name of this element. |
| `elem:set_material(material)` | `boolean` | `client` | `hud` | Sets the material name of this element. |
| `elem:rect()` | `table\|nil` | `client` | `none` | Returns the pixel rectangle of this element. |
| `elem:set_rect(x, y, width, height)` | `boolean` | `client` | `hud` | Sets the pixel rectangle of this element. |
| `elem:color()` | `color\|nil` | `client` | `none` | Returns the RGBA tint of this element. |
| `elem:set_color(color)` | `boolean` | `client` | `hud` | Sets the RGBA tint of this element. |
| `elem:uv()` | `table\|nil` | `client` | `none` | Returns the texture coordinates of this element. |
| `elem:set_uv(s1, t1, s2, t2)` | `boolean` | `client` | `hud` | Sets the texture coordinates of this element. |
| `elem:text_scale()` | `number\|nil` | `client` | `none` | Returns the text scale of this element. |
| `elem:set_text_scale(text_scale)` | `boolean` | `client` | `hud` | Sets the text scale of this element. |
| `elem:alignment()` | `string\|nil` | `client` | `none` | Returns the text alignment (left, center or right) of this element. |
| `elem:set_alignment(alignment)` | `boolean` | `client` | `hud` | Sets the text alignment (left, center or right) of this element. |
| `ply:hud_state()` | `enum:idPlayerHud::hudState_t\|nil` | `client` | `none` | Returns the current local HUD layout. |
| `ply:set_hud_state(state [, opts])` | `boolean` | `client` | `hud` | Changes the local HUD layout and restores the original on teardown. Options: `remember` (boolean) Keep the previous state in the stock layout history, default false. |
| `ply:hud_notify(text [, opts])` | `boolean` | `client` | `hud` | Queues a stock notification if the local HUD and mode allow it. Options: `kind` (enum:hudNotificationType_t) Stock template, default HUDNOTIFY_OBJECTIVE; `replace` (boolean) Replace matching notices, default false; `multiple` (boolean) Allow duplicates, default false; `delay` (number) Coexistence delay in seconds, default 0; `coexist` (enum:hudNotificationType_t) Coexisting types, default HUDNOTIFY_NONE; `replace_kind` (enum:hudNotificationType_t) Replaced types, default HUDNOTIFY_NONE. |
| `ply:rumble(decl_or_opts)` | `boolean` | `client` | `hud` | Starts a local controller effect if the motor priority rules allow it. |
| `ply:stop_rumble([name])` | `boolean` | `client` | `hud` | Stops one named rumble or all rumbles this mod started on the local player. |

---

### Module: audio

Wwise events, RTPCs, switches, spatial sound handles, sound BSP areas and portals, and 32-voice software PCM / baked speech. (2 parts: `audio/audio`, `audio/world`; **53** calls, **1** hook).

#### audio/audio

Controls sound events, spatial playback and the software mixer for the current map.

`audio`: Wwise sound events, parameters, states, switches and sound sources. A source is an entity or a numeric game object id registered by your mod, with the global source used by default.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `audio.id(name)` | `integer` | `client` | `none` | Looks up the Wwise id of a name. |
| `audio.post_event(event [, source [, opts]])` | `boolean, integer` | `client` | `audio` | Starts a Wwise sound event and returns its playing id. Options: `on_end` (function) Called on a script tick with the playing id after Wwise finishes. |
| `audio.stop_playing(playing_id [, fade_ms [, opts]])` | `boolean` | `client` | `audio` | Stops one playing sound, with an optional fade-out. Options: `curve` (integer) Wwise fade curve from 0 to 8, default 4 for linear. |
| `audio.stop_all([source])` | `boolean` | `client` | `audio` | Stops this mod's posted events on one source or all sources when omitted. |
| `audio.set_rtpc(name, value [, source [, fade_ms [, opts]]])` | `boolean` | `client` | `audio` | Sets a Wwise real-time parameter, optionally for one source and with a fade. Options: `curve` (integer) Wwise fade curve from 0 to 8, default 4 for linear; `bypass` (boolean) Bypass internal interpolation, default false. |
| `audio.set_state(group, state)` | `boolean` | `client` | `audio` | Sets a Wwise state group to a state. |
| `audio.set_switch(group, state [, source])` | `boolean` | `client` | `audio` | Sets a Wwise switch group to a switch for a source. |
| `audio.register_obj(id [, flags])` | `boolean` | `client` | `audio` | Creates a custom sound source with a numeric id; it is removed when the map ends. |
| `audio.unregister_obj(id)` | `boolean` | `client` | `audio` | Removes a custom sound source. |
| `audio.set_position(source, position [, forward [, up]])` | `boolean` | `client` | `audio` | Places a sound source at a world position and orientation. |
| `audio.pcm_available()` | `boolean` | `client` | `none` | Reports whether the game's audio-input (PCM) seam is available. |
| `audio.play_wav(path [, opts])` | `boolean, integer` | `client` | `audio` | Decodes and plays a mod .wav file through the software PCM mixer, in 2D or 3D space. Options: `volume` (number) Linear gain, default 1; `pitch` (number) Playback speed multiplier from 0.1 to 4, default 1; `loop` (boolean) Repeat playback, default false; `position` (vec3) World position, default nonspatial; `entity` (entity) Follow this entity instead of a fixed position; `min_dist` (number) Near attenuation hint in world units, default 0; `max_dist` (number) Far attenuation hint in world units, default 0; `seek` (number) Initial offset in seconds, default 0. |
| `audio.play_speech(name [, opts])` | `boolean, integer` | `client` | `audio` | Plays a Refresh-baked type speech decl as pure PCM through the software mixer, with zero runtime TTS. Options: `volume` (number) Linear gain, default 1; `pitch` (number) Playback speed multiplier from 0.1 to 4, default 1; `loop` (boolean) Repeat playback, default false; `position` (vec3) World position, default nonspatial; `entity` (entity) Follow this entity instead of a fixed position; `min_dist` (number) Near attenuation hint in world units, default 0; `max_dist` (number) Far attenuation hint in world units, default 0; `seek` (number) Initial offset in seconds, default 0. |
| `audio.speak(text [, opts])` | `boolean, integer` | `client` | `audio` | Speaks arbitrary text through the cached speech baker and software PCM mixer, in 2D or 3D space. Options: `volume` (number) Linear gain, default 1; `playback_pitch` (number) Playback speed multiplier from 0.1 to 4, default 1; `loop` (boolean) Repeat playback, default false; `position` (vec3) World position, default nonspatial; `entity` (entity) Follow this entity instead of a fixed position; `min_dist` (number) Near attenuation hint in world units, default 0; `max_dist` (number) Far attenuation hint in world units, default 0; `seek` (number) Initial offset in seconds, default 0; `voice` (string) Voice name, default system voice; `rate` (integer) Speech rate from -10 to 10, default 0; `tone` (integer) Speech pitch from -10 to 10, default 0; `speed` (integer) Speech rate when rate is omitted; `pitch` (integer) Speech pitch when tone is omitted. |
| `audio.stop_voice(voice_id [, fade_ms])` | `boolean` | `client` | `audio` | Stops one software-mixed voice, with an optional fade-out. |
| `audio.stop_all_voices([fade_ms])` | `boolean` | `client` | `audio` | Stops every active software-mixed voice. |
| `audio.set_voice_volume(voice_id, volume)` | `boolean` | `client` | `audio` | Changes the volume of a playing software-mixed voice. |
| `audio.set_voice_pitch(voice_id, pitch)` | `boolean` | `client` | `audio` | Adjusts the playback pitch and speed of a software-mixed voice live while it is speaking. |
| `audio.is_voice_playing(voice_id)` | `boolean` | `client` | `none` | Reports whether a software-mixed voice is currently playing. |
| `audio.event_action(event, action [, source [, fade_ms [, opts]]])` | `boolean` | `client` | `audio` | Stops, pauses, resumes or breaks this mod's instances of one Wwise event. Options: `curve` (integer) Wwise fade curve from 0 to 8, default 4 for linear. |
| `audio.set_aux_sends(source, sends)` | `boolean` | `client` | `audio` | Routes one of the mod's sound sources into reverb buses. |
| `audio.set_dry_level(source, level)` | `boolean` | `client` | `audio` | Sets the dry (direct) level of one of the mod's sound sources. |
| `audio.set_occlusion(source, obstruction, occlusion [, listener])` | `boolean` | `client` | `audio` | Sets obstruction and occlusion on one of the mod's sound sources. |
| `audio.set_attenuation_scale(source, scale)` | `boolean` | `client` | `audio` | Scales the distance one of the mod's sound sources carries. |
| `audio.rtpc(name [, source])` | `number\|nil` | `client` | `none` | Reads a Wwise real-time parameter, globally or on one source. |
| `audio.state(group)` | `integer\|nil` | `client` | `none` | Reads the current state of a Wwise state group. |
| `audio.play_at(shader, position [, opts])` | `sound\|nil` | `client` | `audio` | Plays a sound decl at a world position and returns a handle to it. Options: `volume` (number\|table) Gain in dB, as a value or {min, max, granularity}, default from shader; `pitch` (number\|table) Pitch in semitones, as a value or {min, max, granularity}, default from shader; `delay` (number\|table) Delay in seconds, as a value or {min, max, granularity}, default from shader; `min_distance` (number) Distance in world units, default from shader; `max_distance` (number) Distance in world units, default from shader; `fade_in` (number) Fade in seconds, default from shader; `fade_out` (number) Fade in seconds, default from shader; `global` (boolean) Use nonspatial playback, default from shader; `environmental` (boolean) Use environmental playback, default from shader; `no_occlusion` (boolean) Disable occlusion, default from shader; `looping` (boolean) Loop the event, default from shader; `amplitude` (boolean) Request amplitude feedback, default from shader; `ignore_dry` (boolean) Ignore the dry send, default from shader; `no_virtualize` (boolean) Keep the voice active, default from shader; `axis` (table) Three orientation vectors, default identity; `listener` (integer) Listener id, default -1 for the first active listener. |
| `snd:stop([fade_ms])` | `boolean` | `client` | `audio` | Stops the sound, fading out over fade_ms. |
| `snd:set_volume(db [, fade_ms])` | `boolean` | `client` | `audio` | Fades the sound to a gain in decibels. |
| `snd:volume()` | `number\|nil` | `client` | `none` | Reads the current volume fade in decibels, or nil after the sound ends. |
| `snd:set_pitch(pitch [, fade_ms])` | `boolean` | `client` | `audio` | Fades the sound to a pitch in semitones over the specified number of milliseconds. |
| `snd:pitch()` | `number\|nil` | `client` | `none` | Reads the current pitch fade in semitones, or nil after the sound ends. |
| `snd:set_position(position)` | `boolean` | `client` | `audio` | Moves the sound. |
| `snd:position()` | `vec3\|nil` | `client` | `none` | Returns the emitter's world position, or nil after the sound ends. |
| `snd:is_playing()` | `boolean` | `client` | `none` | Reports whether the sound world is playing this handle. |
| `snd:amplitude()` | `number\|nil` | `client` | `none` | Returns amplitude feedback for a sound that requested it. |
| `snd:is_audible()` | `boolean` | `client` | `none` | True when the sound's area is audible from the listener's area. |
| `audio.set_area_environment(position, environment [, opts])` | `boolean` | `client` | `audio` | Sets the reverb environment of the sound area that contains a point. Options: `dry` (number) Direct gain from 0 to 1, default unchanged; `aux` (number) Auxiliary gain from 0 to 1, default unchanged; `transition` (number) Transition in seconds, default unchanged; `override_listener` (boolean) Override the listener environment, default unchanged; `gun_environment` (string) Environment switch, default unchanged. |
| `audio.set_portal_openness(door, openness)` | `boolean` | `client` | `audio` | Sets how far a sound portal is open, returning false if no such portal exists. |
| `audio.occluded_distance(position, callback [, listener])` | `boolean` | `client` | `audio` | Asks for the sound-path distance from a point to the listener; the answer arrives in a later frame. |
| `audio.event_info(event)` | `table\|nil` | `client` | `none` | Describes a Wwise event from the game's event table. |
| `audio.play_ai_sound(target, ai, shader [, channel])` | `boolean` | `server` | `net` | Sends the selected clients a stock AI sound message for a networked AI and sound declaration. |
| `audio.play_pcm(samples, sample_rate [, opts])` | `boolean, integer` | `client` | `audio` | Plays generated samples through the software mixer. Options: `volume` (number) Linear gain, default 1; `pitch` (number) Playback speed multiplier from 0.1 to 4, default 1; `loop` (boolean) Repeat playback, default false; `position` (vec3) World position, default nonspatial; `entity` (entity) Follow this entity instead of a fixed position; `min_dist` (number) Near attenuation hint in world units, default 0; `max_dist` (number) Far attenuation hint in world units, default 0; `seek` (number) Initial offset in seconds, default 0; `channels` (integer) One for mono or two for interleaved stereo, default one. |
| `audio.voice_state(voice_id [, seek])` | `table\|nil` | `client` | `none` | Reads a mixer voice's time, length and level, optionally seeking first. |
| `e:play_sound(shader [, channel])` | `boolean` | `client` | `audio` | Starts a sound on this entity on the calling machine. |
| `spk:set_sound(shader)` | `boolean` | `server` | `entity` | Assigns the sound shader of this speaker. |
| `spk:sound()` | `string\|nil` | `server` | `none` | Returns the current sound shader name of this speaker. |
| `spk:is_playing()` | `boolean` | `server` | `none` | Reports whether this speaker is playing on its voice channel. |
| `audio.area_environment(position)` | `table\|nil` | `client` | `none` | Reads the bus, gun environment, transition, gains and listener override at a point. |
| `audio.portal_openness(door)` | `number\|nil` | `client` | `none` | Reads how far a sound portal is open, from zero to one, or nil for a missing portal. |
| `audio.voice_volume(voice_id)` | `number\|nil` | `client` | `none` | Reads the current mixer volume multiplier or nil for an inactive voice. |
| `audio.voice_pitch(voice_id)` | `number\|nil` | `client` | `none` | Reads the current mixer pitch multiplier or nil for an inactive voice. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.before_entity_sound(key, fn(entity, shader, channel) [, opts])` | `boolean\|string\|game_name\|decl\|nil` | `filter` | `client` | Return false to silence an entity or return a sound name or decl to replace its shader before playback. |

#### audio/world

Sound area queries.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `audio.sound_area(position)` | `integer\|nil, integer\|nil` | `client` | `none` | Walks the current sound BSP independently of render areas and sound doors. |

---

### Module: snapmap

Custom logic node pins and properties, map variables, Custom Events, Timelines, signals, placed Blueprint modules, and restore points. (3 parts: `snapmap/node`, `snapmap/snapmap`, `snapmap/world`; **18** calls, **8** hooks).

#### snapmap/node

Script nodes placed in the map and the map's own variables, so a script and the map's logic can call each other.

`snapmap`: The map's Script nodes.

`vars`: Named map variables, player and team resources, cached entities and custom events.

`node`: A handle from snapmap.node(name). It looks up matching nodes when fired. It carries `node.name` (string: The name the node was asked for, as written).

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `snapmap.node(name)` | `node` | `shared` | `none` | Returns a handle for the Script nodes of the map that have this name, so the script can fire them. |
| `vars.get(name [, who])` | `integer\|number\|boolean\|string\|table\|entity\|nil` | `server` (client-callable) | `none` | Reads a map variable. |
| `vars.set(name, value [, who])` | `boolean, integer\|number\|boolean\|string\|table\|entity\|nil` | `server` | `entity` | Applies the variable bounds, notifies map logic on change and restores Persistent Integer writes at map end. |
| `node:fire([activator])` | `boolean, integer` | `server` | `entity` | Fires every Script node of this mod in the map that has this name, running whatever the map connects to it. |
| `e:fire_output(output_pin [, activator])` | `boolean` | `server` | `entity` | Fires matching stock or custom outputs wired from this entity with each listener's configured delay. |
| `e:node_props()` | `table` | `server` (client-callable) | `none` | Reads the typed sh_props table stored on a placed custom logic node entity. |
| `vars.fire(name [, activator])` | `boolean` | `server` | `entity` | Fires a placed Custom Event by name, once, with the optional activator. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.node_input(node_type, input_pin, fn(node_ent, activator, props))` |  | `notify` | `server` | Calls the handler when a custom logic node's named input pin is triggered. |
| `on.variable(key, fn(name, value, who) [, opts])` |  | `notify` | `server` | Runs after map logic processes a change, including changes to resources. |

#### snapmap/snapmap

SnapMap's own logic: intercepting action nodes, controlling Timelines and linking demons to encounters.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `ai:link_encounter(encounter)` | `boolean` | `server` | `entity` | Links a demon to a SnapMap encounter so the encounter counts it. |
| `tl:timeline_play([activator])` | `boolean` | `server` | `entity` | Starts a Timeline from its beginning. |
| `tl:timeline_stop()` | `boolean` | `server` | `entity` | Stops a Timeline and resets it. |
| `tl:timeline_pause()` | `boolean` | `server` | `entity` | Pauses a running Timeline where it is. |
| `tl:timeline_resume()` | `boolean` | `server` | `entity` | Continues a Timeline that timeline_pause paused. |
| `tl:timeline_seek(ms)` | `boolean` | `server` | `entity` | Moves a Timeline to a point in time so playback continues from there. |
| `tl:timeline_elapsed()` | `integer` | `server` (client-callable) | `none` | Returns how many milliseconds a Timeline has been playing. |
| `e:signal(event [, activator])` | `boolean` | `server` | `entity` | Fires a SnapMap event from the entity, so the nodes wired to it run. |
| `e:input(pin [, activator [, props]])` | `boolean` | `server` | `entity` | Sends an input through the stock action slot, preserving the settings and delay of an existing single-target wire when no properties are supplied. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.before_snapmap_action(key, fn(node, activator, info) [, opts])` | `boolean\|nil` false stops the node from running and stops later handlers; anything else lets it run. | `filter` | `server` | Calls the handler before every SnapMap action node runs; returning false suppresses the node. |
| `on.wire(key, fn(listener, activator) [, opts])` |  | `notify` | `server` | Observes each listener before it forwards an activation, optionally filtering by class or entityDef. |
| `on.save(key, fn(player) [, opts])` |  | `notify` | `server` | Runs after SnapMap saves a player's restore point. |
| `on.restore(key, fn(player) [, opts])` |  | `notify` | `server` | Runs after SnapMap applies a player's restore point. |

#### snapmap/world

Placed module frames and lifetime.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `snapmap.modules([decl_name])` | `table[]` | `shared` | `none` | Lists active placements in this Play map, empty until modules_ready. |
| `snapmap.module_entities(index [, filter])` | `entity[]\|nil, string\|nil` | `server` | `none` | Finds entities emitted by one placement and still alive under their original spawn handles. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.modules_ready(key, fn(modules) [, opts])` |  | `notify` | `shared` | Runs once after the first Play entity sweep binds the module snapshot. |
| `on.modules_end(key, fn() [, opts])` |  | `notify` | `shared` | Runs once before normal teardown of a ready Play map or script reload. |

---

### Module: game

Difficulty, map settings, match and player states, scoring, simulation clocks, pause, and slow motion. (2 parts: `game/rules`, `game/time`; **31** calls, **4** hooks).

#### game/rules

Map rules, player state and scoring.

`game`: The active match and its clocks.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `game.difficulty()` | `integer\|nil` | `server` (client-callable) | `none` | Returns the player difficulty from easy (0) through nightmare (4). |
| `game.map_setting(id)` | `boolean\|number\|string` | `server` (client-callable) | `none` | Reads this mod's map setting, returning false for an unknown ID. |
| `game.challenge()` | `entity\|nil` | `server` | `none` | Returns the active rule entity whose difficulty applies only to this map. |
| `game.state()` | `enum:challengeState_t\|nil` | `server` | `none` | Returns the requested match state. |
| `game.set_state(state)` | `boolean` | `server` | `entity` | Requests a match state for the challenge to handle on its next update. |
| `game.end_game([opts])` | `boolean` | `server` | `entity` | Ends this challenge with the selected result. Options: `failed` (boolean) Mark the challenge as failed, default false. |
| `game.restart_map()` | `boolean` | `server` | `entity` | Queues a restart of this map while its challenge is active. |
| `ply:play_state()` | `enum:challengePlayerState_t\|nil` | `server` | `none` | Returns the player's match state. |
| `ply:set_play_state(state [, opts])` | `boolean` | `server` | `entity` | Applies a match state to the player. Options: `duration_ms` (integer) Duration in milliseconds, default 0 for no timeout. |
| `ply:respawn()` | `boolean` | `server` | `entity` | Requests a respawn through the challenge's respawning state. |
| `ply:match_team()` | `enum:gameTeam_t\|nil` | `server` | `none` | Returns the team recorded by the active challenge. |
| `ply:set_match_team(team)` | `boolean` | `server` | `entity` | Moves the player between challenge teams and updates the entity team. |
| `ply:score()` | `integer\|nil` | `server` | `none` | Returns the player's current SnapMap score. |
| `ply:set_score(score)` | `boolean, integer\|nil` | `server` | `entity` | Replaces the player's SnapMap score. |
| `ply:add_score(delta [, opts])` | `boolean, integer\|nil` | `server` | `entity` | Awards points through the challenge and returns the resulting score. Options: `expected_score` (integer) Only award points if the current score equals this value. |
| `game.team_score(team)` | `integer\|nil` | `server` | `none` | Returns a challenge team's score. |
| `game.add_team_score(team, delta [, opts])` | `boolean` | `server` | `entity` | Awards points to a team in team matches. Options: `player` (player) Optional player credited for the change. |
| `game.set_team_score(team, score [, opts])` | `boolean` | `server` | `entity` | Replaces a team's score in team matches. Options: `player` (player) Optional player credited for the change. |
| `ply:loadout()` | `string\|nil` | `server` | `none` | Returns the name of the assigned loadout or nil if none is assigned. |
| `ply:set_loadout(loadout)` | `boolean` | `server` | `entity` | Assigns a loaded loadout with its inventory selections. |
| `game.world()` | `game_local\|nil` | `server` | `none` | The game world handle while the game has one, else nil. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.game_state(key, fn(state) [, opts])` |  | `notify` | `server` | Reports changes to the authoritative match state on the host. |
| `on.player_state(key, fn(player, state, duration_ms) [, opts])` |  | `notify` | `server` | Reports a player state and timeout after the challenge processes it. |
| `on.before_score(key, fn(player, delta) [, opts])` | `integer\|boolean\|nil` Return an integer to replace the award or false to cancel it. | `filter` | `server` | Filters a score award before the challenge applies it. |
| `on.score(key, fn(player, delta) [, opts])` |  | `notify` | `server` | Reports points awarded by the challenge. |

#### game/time

Simulation clocks, pause and speed.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `game.frame()` | `integer\|nil` | `shared` | `none` | Returns the current simulation frame number. |
| `game.frame_time()` | `number\|nil` | `shared` | `none` | Returns the duration of the game frame in seconds. |
| `game.tick_rate()` | `integer\|nil` | `shared` | `none` | Returns the fixed simulation frequency in ticks per second. |
| `game.real_time()` | `number\|nil` | `shared` | `none` | Returns unscaled real time in seconds from the game clock. |
| `game.is_paused()` | `boolean\|nil` | `shared` | `none` | Reports whether the game time manager is paused. |
| `game.set_paused(paused)` | `boolean` | `server` | `time` | Pauses or resumes solo simulation, releasing a script pause at map end. |
| `game.time_scale()` | `number\|nil` | `server` | `none` | Returns the current simulation speed. |
| `game.set_time_scale(scale)` | `boolean` | `server` | `time` | Changes simulation speed until reset or map end. |
| `game.start_slow_motion(scale [, opts])` | `boolean` | `server` | `time` | Starts slow motion with optional ramps in seconds. Options: `ease_in` (number) Seconds to reach the target speed, default 0; `duration` (number) Seconds at the target speed, default 0 to hold; `ease_out` (number) Seconds to return to normal, default 0; `curve` (string) Optional table declaration for the speed curve. |
| `game.stop_slow_motion([immediate])` | `boolean` | `server` | `time` | Ends slow motion using its exit ramp or immediately restores normal speed. |

---

### Module: net

Co-op realm queries, peer handles, stock SnapMap broadcasts, typed custom channels, and replicated variables. (2 parts: `net/net`, `net/peer`; **41** calls, **6** hooks).

#### net/net

Co-op realm and session inspection, host-driven stock SnapMap presentation messages, and mod-scoped custom messaging (typed, directed channels), host-owned replicated variables on the map and on entities, and the late joiner's state over vanilla-safe wire byte 0x32, held back while a peer's reliable queue is full and capped on receipt.

`net`: Co-op realm inspection, the session's people (net.peers), stock SnapMap presentation broadcasts, and mod-scoped custom messaging (net.send, net.on) and replicated variables (net.set_var, net.var, net.on_var, e:set_net_var) over wire byte 0x32.

`net_hook`: A handle returned by net.on, net.on_var or on.net_var; call h:remove() to unregister the listener.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `net.realm()` | `string` | `shared` | `none` | Returns this peer's active script realm ("server" or "client"). |
| `net.is_client()` | `boolean` | `shared` | `none` | Reports whether this machine is running as a co-op remote client. |
| `net.is_host()` | `boolean` | `shared` | `none` | Reports whether this machine is the host (including solo play). |
| `net.is_multiplayer()` | `boolean` | `shared` | `none` | Reports whether a multiplayer session with peers is active. |
| `net.peer_count()` | `integer` | `shared` | `none` | Returns the number of connected peers in the session (1 in solo). |
| `net.local_peer()` | `integer` | `shared` | `none` | Returns this machine's peer index, numbered as every machine numbers it. |
| `net.player_peer(player)` | `integer\|nil` | `server` (client-callable) | `none` | Returns the peer index of a player's machine, through the player's slot and its lobby user. |
| `net.show_message(target, text [, style])` | `boolean` | `server` | `net` | Sends stock SnapMap HUD message 0x7D (SendSnapMessage) to the target player or all peers. |
| `net.send_transmission(target, entity)` | `boolean` | `server` | `net` | Sends stock SnapMap transmission message 0x7E (SendSnapTransmissionMessage) for a networked entity. |
| `net.send_codex(target, entity)` | `boolean` | `server` | `net` | Sends stock SnapMap codex message 0x7F (SendSnapCodexMessage) for a networked entity. |
| `net.play_sound(target, speaker_id, sound_id [, flags])` | `boolean` | `server` | `net` | Sends stock SnapMap sound message 0x80 (PlaySnapSound) to the target player or all peers. |
| `net.stop_sound(target, speaker_id)` | `boolean` | `server` | `net` | Sends stock SnapMap stop-sound message 0x81 (StopSnapSound) to the target player or all peers. |
| `net.play_music(target, music_id [, music_type])` | `boolean` | `server` | `net` | Sends stock SnapMap music message 0x82 (PlaySnapMusic) to the target player or all peers. |
| `net.stop_music(target, music_id)` | `boolean` | `server` | `net` | Sends stock SnapMap stop-music message 0x83 (StopSnapMusic) to the target player or all peers. |
| `net.activate_camera(target, camera)` | `boolean` | `server` | `net` | Sends stock SnapMap camera-activate message 0x84 (ActivateSnapCamera) to the target player or all peers. |
| `net.deactivate_camera(target, camera)` | `boolean` | `server` | `net` | Sends stock SnapMap camera-deactivate message 0x85 (DeactivateSnapCamera) to the target player or all peers. |
| `net.client_hide_show(target [, hide_ids [, show_ids]])` | `boolean` | `server` | `net` | Sends stock SnapMap hide/show message 0x18 (UpdateSnapClientHideShow) to the target player or all peers. |
| `net.send(target, channel [, ...])` | `boolean` | `shared` | `net` | Sends values on a mod-scoped channel over vanilla-safe wire byte 0x32, holding them while the peer's reliable queue is full; a receiver drops a peer's messages past 16 KiB per second (in solo, "all" and "local" loop back locally and remote targets succeed without wire traffic). |
| `net.on(channel, handler [, opts])` | `net_hook` | `shared` | `net` | Registers a handler for a mod-scoped channel; with args and from it is a typed, directed channel, a remote call checked before the handler runs. Options: `args` (string[]) The values' types, up to 16 of any, nil, boolean, number, integer, string, vec3, table, entity and player, each with ? to take nil too ("entity?"); a message that does not fit is dropped before the handler runs, with a line in the mod's log at most once a second. An entity must exist on this machine, and a player be a player; `from` (string) "host" takes messages from the host only, "client" from clients only, "any" (the default) from either. |
| `net.set_var(key [, value])` | `boolean` | `server` | `net` | Sets a mod-scoped replicated network variable on the host, updates the local cache, broadcasts VAR_SET over wire byte 0x32, and notifies local net.on_var listeners; peers accept variable writes from the host only, and a client that joins later gets every variable once its scripts run. |
| `net.var(key)` | `any` | `shared` | `none` | Reads the latest value of a replicated map variable owned by this mod. |
| `net.on_var(key, handler)` | `net_hook` | `shared` | `net` | Registers a handler invoked whenever a mod-scoped replicated network variable is updated. |
| `net_hook:remove()` | `boolean` | `shared` | `net` | Unregisters this net.on, net.on_var or on.net_var listener; removing twice does nothing. |
| `net.limits()` | `table` | `shared` | `none` | Returns the networking limits: what one message may carry and how much may be in flight, held and received. |
| `e:set_net_var(key [, value])` | `boolean, string\|nil` | `server` | `net` | Sets a mod-scoped variable on a networked entity on the host and replicates it to every peer, late joiners included; it is cleared when the entity leaves the map, and an entity that exists on this machine only refuses. |
| `e:net_var(key)` | `any` | `shared` | `none` | Reads a mod-scoped variable the host set on a networked entity. |
| `net.is_admin()` | `boolean` | `shared` | `none` | Reports whether the acting lobby considers this machine its administrator. |
| `net.say(text [, team_only])` | `boolean` | `shared` | `net` | Sends a line as the local player (HUD only in solo without a lobby user), returning false when blocked or unavailable. |
| `net.print_chat(text [, opts])` | `boolean` | `client` | `hud` | Adds a line to this machine's HUD chat feed without sending it to other players. Options: `speaker` (string) Local display label, empty by default. |

| Hook | Handler returns | Combines | Realm | What it does |
|---|---|---|---|---|
| `on.net_var(entity, key, fn(entity, value, key))` |  | `notify` | `shared` | Calls the handler whenever one of this mod's variables on the entity changes, on the host and on every client. |
| `on.peer_join(key, fn(peer) [, opts])` |  | `notify` | `shared` | Reports each accepted user in the acting lobby. |
| `on.player_join(key, fn(player) [, opts])` |  | `notify` | `server` | Reports a player entering the map after the host submits the initial replicated variables. |
| `on.peer_leave(key, fn(peer, reason) [, opts])` |  | `notify` | `shared` | Reports a departing peer while the handle still resolves, with the local lobby's reason (possibly LOBBY_NOT_DISCONNECTED when a guest leaves). |
| `on.chat(key, fn(peer, text, team_only) [, opts])` |  | `notify` | `shared` | Reports a line addressed to the local player when the game processes it. |
| `on.before_chat(key, fn(peer, text, team_only) [, opts])` | `boolean\|string\|nil` false blocks the line, a string replaces the text, and nil or true leaves it unchanged | `filter` | `server` | Lets the host change or block incoming chat before relay and its own scripted lines before sending. |

#### net/peer

The session's people as peer handles, their players, and the player slots every machine numbers the same way.

| Call | Returns | Realm | Leaves | What it does |
|---|---|---|---|---|
| `net.peers()` | `peer[]` | `shared` | `none` | Returns the people in the session as peer handles. |
| `net.peer(index)` | `peer\|nil` | `shared` | `none` | Returns the person behind a peer index, such as the sender of a message. |
| `net.slot_player(slot)` | `player\|nil` | `shared` | `none` | Returns the player in a slot; a slot names the same player on every machine. |
| `ply:slot()` | `integer\|nil` | `shared` | `none` | Returns the player's slot, the number every machine gives this player. |
| `peer:player()` | `player\|nil` | `shared` | `none` | Returns the player of a person in the session. |
| `peer:name()` | `string\|nil` | `shared` | `none` | Returns the person's name as the lobby shows it. |
| `peer:is_host()` | `boolean` | `shared` | `none` | Reports whether the person plays on the host's machine. |
| `peer:index()` | `integer\|nil` | `shared` | `none` | Returns the person's peer index, the number net.send and net.on use for their machine. |
| `peer:slot()` | `integer\|nil` | `shared` | `none` | Returns the player slot assigned to this lobby user, or nil before assignment. |
| `peer:team()` | `integer\|nil` | `shared` | `none` | Returns the team assigned by the lobby, or nil without a lobby user. |
| `peer:ping()` | `integer\|nil` | `shared` | `none` | Returns the round trip to the host in milliseconds, zero for the host or nil without a lobby user or measurement. |
| `peer:voice_state()` | `enum:voiceState_t\|nil` | `shared` | `none` | Returns the local voice manager state for this talker, or nil for an unknown talker. |

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-prev" href="/guides/modding/converters-and-graphics">
    <span class="pager-dir">Previous Page</span>
    <span class="pager-title">5. Asset Converters, Archetypes &amp; Graphics SDK</span>
  </a>
  <a class="is-next" href="/guides/player">
    <span class="pager-dir">Companion Guide</span>
    <span class="pager-title">Return to Player Guide</span>
  </a>
</nav>
