---
layout: guide
current: modding-guide
title: Custom Demons & the Enemy SDK
description: Creating custom SnapMap demons with type enemy, encounter conductor registration, shootable gore wounds, combat parent classes, and custom Lua AI brains.
---

# Custom Demons & the Enemy SDK

A SnapMap demon starts as an actor in `entities/`. To put that actor in the Toybox, give it `toybox yes`. The game places a single-demon encounter and spawns your actor when that encounter runs. A summoned helper can use the same actor format with the placement switch left out.

Try this small example before importing a rig. In the [mod folder](/guides/modding#anatomy-of-a-mod-folder-how-slicing-works), save one file next to your listing under `entities/`.

```decl entities/gate_guard.decl
{
    type enemy
    name "Gate Guard"
    description "A Hell Knight guarding the gate."
    standin hellknight
    scripted_combat no
    toybox yes
    category "Guards"
}
```

Press **Refresh** in **Mods**. With the pack **Enabled**, find **Gate Guard** under **Guards** in the Toybox, place it in a test room and try Play. This version uses the stand-in's model and native combat. The Dark Knight example below adds a custom model and a melee attack.

Keep health, damage groups, animation assets and placement in declarations. Add a Lua combat parent when you need to schedule attacks. For a more specialized enemy, `enemy.class` lets you write its behavior directly.

<figure class="guide-shot">
  <img src="/images/mods-toybox-demons.jpg" alt="Custom demon tiles inside DOOM's SnapMap Toybox with 3D preview and properties" loading="lazy">
  <figcaption>Custom demon tiles inside DOOM's SnapMap Toybox with 3D placement previews, category tabs, and native Object Properties.</figcaption>
</figure>

### What placing a demon adds

Enabling a pack makes its choices available in the editor. Placing a demon or selecting it for an encounter adds that unit to the map. The unit includes the actor, encounter, tile, required assets and associated scripts. Check **Map > Installed Mods** with one demon placed and a second one left in the Toybox.

The compiler adds entries to the AI Conductor for the selected actor. It leaves stock encounters, wave membership and random spawns alone. Use the standard team, health and damage controls on the placed encounter.

---

## Defining the Actor (`type enemy`) & Rigging Assets

### Cooking the Rig & Animations

Start with a mod named `dark-knight` and press **Refresh** once to create its identity. This example assumes a weighted character in `dark_knight.glb` with three exported actions named `Idle`, `Walk` and `Slash`. Prepare a [skinned character material](/guides/modding/converters-and-graphics) at `materials/dark_knight/body.decl`. The optional tile icon uses `materials/icons/dark_knight.decl`.

Run the converters from the folder containing the GLB. Use the action spelling from your exporter, including capitalization. Here we sample each action at 30 frames per second.

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\dark-knight"

doomforge convert md6 dark_knight.glb $mod --name dark_knight --material materials/dark_knight/body `
  --clip idle=dark_knight/idle --clip walk=dark_knight/walk `
  --clip slash=dark_knight/slash

doomforge convert animation dark_knight.glb $mod --action "Idle"  --name dark_knight/idle  --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl" --fps 30
doomforge convert animation dark_knight.glb $mod --action "Walk"  --name dark_knight/walk  --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl" --fps 30
doomforge convert animation dark_knight.glb $mod --action "Slash" --name dark_knight/slash --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl" --fps 30
```

Check the joint list and the sample count reported by the converters. The three rig files are `meshes/dark_knight.bmd6model`, `meshes/dark_knight.bmd6skl` and `meshes/dark_knight.md6.decl`. The clips go under `animations/dark_knight/`.

An animation web tells the actor how to play those clips. Supply a compatible `decls/animweb/dark_knight.decl` with locomotion, pain and death transitions. Converting a rig and its actions gives you aliases for that web. Lua requests the **node** in the last column.

| Exported action | Cooked file | MD6 alias | Animation web node |
|---|---|---|---|
| `Idle` | `idle.bmd6anim` | `idle` | `hands_combat/idle` loops |
| `Walk` | `walk.bmd6anim` | `walk` | `hands_combat/walk` and `hands_combat/run` can share this clip during testing |
| `Slash` | `slash.bmd6anim` | `slash` | `hands_combat/slash` plays once and returns to idle |

For the sample attack, choose a slash whose contact lands on frame 9. Adjust the attack timing below if your exported motion is different.

### Writing `entities/dark_knight.decl` (`type enemy`)

Here the skeleton has a joint named `head`. Match the spelling in your own rig. If it has no suitable joint, leave out both headshot fields. If you have no custom thumbnail, omit `icon` to use the stand-in's preview.

```decl entities/dark_knight.decl
{
    type enemy
    name "Dark Knight"
    description "Closes in for a heavy slash."
    standin hellknight
    health 1800
    model "meshes/dark_knight.md6"
    animweb "decls/animweb/dark_knight"
    toybox yes
    category "Knights"
    icon "materials/icons/dark_knight"
    head_joint head
    headshot_scale 2
}
```

The stand-in supplies the editor appearance and selection size. Your model and animation web take over in Play. Add the [combat script](#complete-combat-parent-script-scriptsdark_knightlua) before testing its attack.

| Field | Type / Values | Default | What `type enemy` Compiles |
|---|---|---|---|
| `name` | String | `""` | Sets `edit.npcName` (accepts plain text or a `#str_<key>` localization key from `editor/strings.json`). |
| `toybox` | `yes` or `no` | `no` | Generates one encounter, a placeable wrapper, a tile, labels and conductor entries when enabled. |
| `description` | Text or string key | Title | Describes the demon in the Toybox. |
| `category` and `tab` | Text or string keys | Inherited | Group related tiles and optionally choose a tab. |
| `icon` | Material name | Inherited | Overrides the tile thumbnail. |
| `head_joint` | Cooked joint name | Omitted | Generates missing head damage and targeting data after checking the skeleton. |
| `headshot_scale` | Positive number | `2` with `head_joint` | Sets the damage multiplier for the generated head group. |
| `standin` | One of 12 keys | `imp` | Selects the stock co-op donor `entityDef`, base AI behavior, threat table, chainsaw overheat time, and default `height` / `fov`. |
| `health` | Positive number | Stand-in's | Sets both starting and maximum health on `aiHealth.components[0]`. |
| `model` | `md6Def` path | Stand-in's | Sets `renderModelInfo.model` (for example `meshes/dark_knight.md6`). |
| `animweb` | `animWeb` path | Stand-in's | Sets `aiConstants.animation.animWebs[0]` for locomotion, turns, attacks, and pain subwebs. |
| `fx` | `fx` decl path | Derived burn-away | Sets `edit.fxDecl`. When omitted and `burnaway` is `yes`, Snapmap+ generates DOOM 2016's stock death burn-away FX automatically. |
| `gore` | `goreGraph` path | Stand-in's | Sets `goreComponent.goreGraph` linking your shootable `type wound` definitions and dismemberment pieces. |
| `damage` | `entityDamage` path | Stand-in's | Sets `actorEditable.entityDamageComponent.entityDamage` for regional hit groups, weak-point multipliers, and armor zones. |
| `behavior` | `aiBehavior` path | Stand-in's | Base `idDeclAIBehavior` inherited when wrapping `chainsaw_fuel` (`monsterType`) and `scripted_combat` (`common` FSM layer). |
| `targeting` | `targeting` path | Stand-in's | Sets `edit.targetingDecl` defining aim-assist, lock-on, and friendly head-marker joints. |
| `fov` | `10` to `360` (deg) | Stand-in's | Sets `aiEditable.perception.fieldOfView.value` for native visual detection. |
| `chainsaw_fuel` | `1`, `3`, `5`, or `10` | Stand-in's | Sets `monsterType` on the derived `aiBehavior` decl to control chainsaw pip cost or boss immunity. |
| `drops` | `yes` or `no` | `yes` | Populates `lootDropComponent` with SnapMap's 5 co-op ammo, armor, health, and Glory Kill bonus drops (or zeroes all random loot when `no`). |
| `burnaway` | `yes` or `no` | `yes` | Registers a 4-event `deathfadeopacity` dissolve FX (`FX_START_DEATH_2` / `FX_START_DEATH_BFG` fast burn, fire light, burn sound, and 3.1 s `FX_START_DEATH_1` fallback). |
| `teleport_in` | `yes` or `no` | `yes` | Registers a height-scaled DOOM 2016 spawn FX (`zion/ai/spawnfx/default_mancubus` with `fxSizeScalar = max(0.1, height / 144.0)`) at `spawnSettings.spawnFXEntityDef`. |
| `height` | Positive units | Stand-in's | Actor height in DOOM units; scales the derived `teleport_in` portal and lightning burst proportionally. |
| `stagger` | `yes` or `no` | `yes` | Enables Glory Kill stagger state (`staggerEnabled`) paired with SnapMap's `outlines/actoroutlines_coop` stagger highlight. |
| `scripted_combat` | `yes` or `no` | `yes` | Enables `aiFSMManagerDeclLayersConfig = "common"` and `smp_scripted_combat = 1` so DOOM runs native idle/search while Lua controls combat. |

Use `scripted_combat no` for a native stand-in with no combat script. For the Dark Knight, keep the default and let the ground class schedule the slash.

<figure class="guide-shot">
  <img src="/images/modding-demons-cosmic.jpg" alt="A Cosmic Elemental from DOOM: The Dark Ages hovering in a SnapMap Grid Room with a glowing purple eye, open jaws, and inner mouth-hands lit by crimson fire" loading="lazy">
  <figcaption>A custom <code>type enemy</code> actor in Play: the <strong>Cosmic Elemental</strong> from <em>DOOM: The Dark Ages</em> running full skeletal animations, glowing materials, and incoming hit lighting.</figcaption>
</figure>

### The 12 `standin` Chassis & 4 Chainsaw Tiers

Pick the `standin` whose locomotion mode (ground vs. air), size class, and SnapMap budget role sit closest to your custom demon. Use the matching `SPAWN_AI_TYPE_*` flag when registering the demon in your mod's encounter conductor in the next section:

| `standin` Key | Inherited Co-op `entityDef` | Default Height | Default FOV | Chainsaw Overheat | Matching Conductor Flag |
|---|---|---|---|---|---|
| `imp` | `ai/demon/imp_coop` | `76` | `120` | `1000 ms` | `SPAWN_AI_TYPE_IMP` |
| `zombie` | `ai/zombie/scientist_coop` | `74` | `110` | `1000 ms` | `SPAWN_AI_TYPE_ZOMBIE_SCIENTIST SPAWN_AI_TYPE_ANY_ZOMBIE` |
| `hellknight` | `ai/demon/hellknight_coop` | `112` | `120` | `1250 ms` | `SPAWN_AI_TYPE_HELL_KNIGHT` |
| `pinky` | `ai/demon/pinky_coop` | `86` | `120` | `1250 ms` | `SPAWN_AI_TYPE_PINKY` |
| `spectre` | `ai/demon/pinky_spectre_coop` | `86` | `120` | `1250 ms` | `SPAWN_AI_TYPE_SPECTRE` |
| `revenant` | `ai/demon/revenant_coop` | `118` | `120` | `1250 ms` | `SPAWN_AI_TYPE_REVENANT` |
| `cacodemon` | `ai/demon/cacodemon_coop` | `96` | `140` | `1250 ms` | `SPAWN_AI_TYPE_CACODEMON` |
| `lostsoul` | `ai/demon/lostsoul_coop` | `48` | `160` | `1000 ms` | `SPAWN_AI_TYPE_LOST_SOUL` |
| `mancubus` | `ai/demon/mancubus_coop` | `144` | `120` | `1250 ms` | `SPAWN_AI_TYPE_MANCUBUS` |
| `cybermancubus` | `ai/demon/mancubus_cyber_coop` | `144` | `120` | `1250 ms` | `SPAWN_AI_TYPE_CYBER_MANCUBUS` |
| `baron` | `ai/demon/baron_coop` | `152` | `120` | `1250 ms` | `SPAWN_AI_TYPE_BARON` |
| `summoner` | `ai/demon/archvile_coop` | `114` | `130` | `4000 ms` | `SPAWN_AI_TYPE_ARCHVILE` |

Setting `chainsaw_fuel` overrides the donor's chainsaw cost using DOOM 2016's four `monsterType` tiers. Leaving `chainsaw_fuel` unset keeps your `standin` donor's stock pip cost automatically:

| `chainsaw_fuel` | Compiled `monsterType` | In-Game Chainsaw Behavior |
|---|---|---|
| `1` | `AI_MONSTER_GENERIC` | Fodder tier: costs 1 fuel pip to saw. |
| `3` | `AI_MONSTER_HELLKNIGHT` | Heavy tier: costs 3 fuel pips to saw. |
| `5` | `AI_MONSTER_BARON` | Super-heavy tier: costs 5 fuel pips to saw. |
| `10` | `AI_MONSTER_CYBERDEMON` | Boss tier: exceeds player chainsaw capacity, making the demon immune to chainsaw execution. |

### Character Materials, Death Burn-Away, Ragdolls & Headshots

Three native engine conventions separate a polished custom demon from a static-looking prop mesh: virtual-textured character skinning, any-frame death interrupts, and unobstructed headshot hit spheres.

#### Character Materials (`skinvmtr`) & Native Corpse Burn-Away

Use DOOM 2016's virtual-textured character programs (`skinvmtr` or `skinvmtrwounds`, backed by a mod virtual-texture board under `virtual-textures/` and referenced via `landpagefile`, or a Graphics SDK `type layered` surface with `wounds yes`) for demon body surfaces rather than static prop `outsidenonvmtr` materials. Character skin materials give you three engine features that `outsidenonvmtr` lacks:

- **Organic Shading & Specular Gloss:** Setting `surftype_flesh` with subsurface scattering (`sss`) and proper gloss values in the virtual-texture planes avoids dry, matte prop lighting on skin and chitin.
- **Native Corpse Burn-Away Dissolve:** When `burnaway` is `yes` (the default on `type enemy`), DOOM drives the `deathfadeopacity` render parameter on the actor's skin shaders across all three death paths—fast burn on `FX_START_DEATH_2` and `FX_START_DEATH_BFG`, plus a 3.1-second `FX_START_DEATH_1` fallback (`post_idle_fade`) that cancels automatically if a fast burn fires. Static prop shaders ignore `deathfadeopacity`, leaving corpses lingering until removal instead of dissolving cleanly.
- **Matching Overlay Cards & Stagger Pulse:** Keep `pulsefreq` and `pulseinfo` on body skin shaders so SnapMap's Glory Kill stagger highlight flashes properly, and ensure any transparent eye, hair, or glowing overlay card (`stageprogram` / `addprogram`) reads `deathfadeopacity` so detached cards fade out in lockstep with the body.

#### Immediate Any-Frame Death Collapse & AF Ragdolls

DOOM transitions a killed demon into either an Articulated Figure (AF) ragdoll (`aiEditable.death.enableRagdollOnDeath = true`) or a scripted death clip (`useDeathAnims = true`, optionally paired with `death_anim` on a combat parent). If an enemy freezes at `0 HP` and finishes its current swing before collapsing, its `animWeb` is blocking mid-clip interrupts.

Give every node in your `hands_combat` and locomotion subwebs direct, zero-delay edges into the `death` (`death`, `death_flying`, `falling_loop`), `falter` (`pain`), and `electrocute` (`idle`) subwebs without `sourceEndRelative`:

The following edge is a fragment to insert in a compatible node of an existing animation web. Keep the rest of the web, including its death state.

```decl decls/animweb/dark_knight.decl
// Direct any-frame interrupt edge inside a combat or locomotion animWeb node
edge {
    toState         "death"
    toSubWeb        "death"
    sourceStartFrame 0
    sourceDuration  32767
    destStartFrame  0
    destDuration    1
}
```

#### Checking headshots

**Refresh** follows the model to its cooked skeleton. A missing `head_joint` produces a build error naming the joint and actor. Check the joint list from `doomforge convert md6`, especially after re-exporting a rig.

The compiler creates a damage group with `headShot = true` and an aim point named `sh_aim_head` attached to that joint. It keeps these changes local to this actor, so another actor can share the model. A custom `damage` declaration takes precedence over the generated damage group. A custom `targeting` declaration takes precedence over the generated aim points. You can override either one independently.

In Play, compare a shot to the head with a shot to the torso using the same weapon at the same range. If you can't hit the intended region, check the model's `hitTestGroup` geometry. A joint name alone can't fit the hit shapes to the mesh.

### Encounter identity and existing packs

Keep the declaration path stable after publishing. Snapmap+ uses the mod identity and encounter name when a saved map loads alongside other packs. You don't need to choose a number. To add a wolf summoned by the Dark Knight, give the wolf its own `type enemy` file and omit `toybox`. That keeps it out of the placement menu.

<details>
<summary>Advanced encounter packs and custom waves</summary>

Keep a hand-authored `decls/snapaiencounter/` definition, `idPlaceableSnapAIEncounter` wrapper and `snapmap_default` contributions when a wave needs several actors or an existing map relies on those IDs. Leave automatic placement off for the same encounter. Define each encounter once. The runtime resolves filter assignments across packs, so two single-demon encounters can share a filter while each still spawns its own actor.

</details>

---

## Starting Fast with Combat Parents (`ground`, `flight`, `stationary` / `turret`, `boss`)

Use a combat parent to handle pursuit, targeting, range checks and cooldowns. You supply the animation nodes and the timing for each attack. The parent pauses attacks while the actor is in pain, staggered, following a path or caught in a Glory Kill.

<div class="guide-cards">
  <div class="guide-card">
    <strong><code>enemy.ground_class</code></strong>
    <h4>Navmesh Pursuers &amp; Bruisers</h4>
    <p>Uses DOOM's AAS navigation to close within <code>standoff</code> units (auto-fitted up to <code>64</code> units from the first attack's range), re-evaluates paths every <code>repath</code> seconds (<code>0.2</code>), and enforces a <code>512</code>-unit <code>Defend</code> leash around home.</p>
  </div>
  <div class="guide-card">
    <strong><code>enemy.flight_class</code></strong>
    <h4>3D Aerial Flyers</h4>
    <p>Drives air actors (<code>cacodemon</code> or <code>lostsoul</code> stand-in) at <code>fly_offset</code> (<code>64</code>) above target center within <code>hover_band</code> (<code>12</code>), with signed lateral <code>orbit</code>, swept <code>clearance</code> (<code>8</code>), ragdoll <code>fall_gravity</code> on death, and optional <code>death_damage</code> / <code>death_effect</code>.</p>
  </div>
  <div class="guide-card">
    <strong><code>enemy.turret_class</code></strong>
    <h4>Stationary Turrets &amp; Ambush Hazards</h4>
    <p>Alias for <code>enemy.stationary_class</code>. Holds fixed placement with zero jitter and tracks targets within <code>yaw_limit</code> and <code>pitch_limit</code> half-angles out to <code>track_range</code>. Add <code>ambush = { emerge_radius = 384, retract_radius = 768 }</code> for pop-up hazards.</p>
  </div>
  <div class="guide-card">
    <strong><code>enemy.boss_class</code></strong>
    <h4>Multi-Phase Arena Bosses</h4>
    <p>Combines ground combat with ordered health thresholds (<code>phases = { { below = 0.5 } }</code>), phase-gated attack rows (<code>phase = 2</code>), <code>on_phase</code> transition hooks, directional frontal <code>shield</code> mitigation, and scripted <code>death_anim</code> support.</p>
  </div>
</div>

<figure class="guide-shot">
  <img src="/images/modding-demons-doom3.jpg" alt="A DOOM 3 Resurrection of Evil Bruiser striding forward across a SnapMap Grid Room while firing a fiery blast from its right arm cannon" loading="lazy">
  <figcaption>A <strong>DOOM 3 Bruiser</strong> driven by <code>enemy.ground_class</code> pursuing on DOOM 2016's AAS navmesh and launching projectiles from its arm-cannon muzzle tag.</figcaption>
</figure>

### Complete Combat Parent Script (`scripts/dark_knight.lua`)

Save this entry alongside the Dark Knight declaration. `owns` keeps the script with the actor when a map is published. `:bind` installs the behavior for this actor at runtime.

```lua scripts/dark_knight.lua
api = 1
owns("entities/dark_knight")

local enemy = require("enemy")

enemy.ground_class({
  standoff = 72,
  idle_anim = "hands_combat/idle",
  attacks = {
    {
      kind = "melee",
      animation = "hands_combat/slash",
      range = 108,
      half_angle = 45,
      amount = 35,
      frame = 9,
      fps = 30,
      duration = 0.85,
      cooldown = 0.6,
    },
  },
}):bind("dark_knight")
```

Frame 1 starts at time zero. Frame 9 at 30 fps lands about 0.27 seconds into the swing. Compare the contact with the blade in Play. If the timing is off, check the frame count and output rate of the cooked `Slash` action before changing `frame`. Add another attack only after supplying its animation node and any projectile, muzzle tag or sound it needs.

### The 8 Declarative Attack Kinds & Scheduling Rules

The controller chooses the next eligible attack in descending `priority` order, preserving list order among ties. It considers distance, facing and cooldown. Raising a priority changes the next choice without interrupting a swing already in progress.

| `kind` | Required Fields | What the Controller Executes |
|---|---|---|
| `melee` | `amount` or `damage` | Strikes within `reach` (defaults to `range`) for a scalar `amount` or `decls/damage/<name>.decl`, with optional `impulse`, `archetype`, `hull = true`, and per-hit `hits`. |
| `charge`, `leap`, `dive` | `amount` or `damage` | Gap-closing rush attacks checked against a separate contact `reach` (`96` default). Set `root_motion = true` when the clip drives forward travel, and `contact = true` to hold the strike window open until the target enters `reach`. |
| `projectile` | `decl`, `tag` or `tags` | Launches `decls/projectile/<decl>.decl` from `tag` (or alternating `tags`) with optional `spread`, or solves a gravity-arcing ballistic launch when `gravity` and `speed` are given (`arc`, `lead`). |
| `bullet`, `hitscan` | `tag` or `tags`, plus `decl` or damage/amount | Fires real hitscan bullets—either via a native `hitscan = true` projectile `decl` (`FireParms` + `ResolveFireHits`) or via pure-Lua cone rays (`pellets`, `spread`, `reach`, `amount`/`damage`, `archetype`, `tracer`, `decal`, `sound`). |
| `trigger` | *(weapon inventory)* | Asks native weapon fire control (`enemy_weapon`) to hold the trigger for `duration` seconds and releases cleanly when finished or interrupted. |
| `shockwave` | `damage` | Detonates a radial splash and knockback declaration (`decls/damage/<name>.decl`) centered on the actor via `weapon.radius_damage`. |
| `summon` | `decl`, `tag` or `tags` | Spawns `entities/<decl>.decl` at `tag` (or alternating `tags`) on the summoner's team, registers ownership via `enemy.own`, and hands the summoner's live target directly to the minion. Bind minions with `helper = true`. |
| `custom` | `execute` | Calls `execute(actor, target, hit_number, state)` on the exact same windup, repeat, sight/facing/reach check, and cooldown schedule. |

#### Priority, Variant Rotation, Hull Separation & Multi-Hit Combos

Fine-tune attack selection and hit detection on any class or attack row without writing custom state logic:

| Option | Where Set | What It Controls |
|---|---|---|
| `priority` | Attack row | Higher values are checked first when choosing the next attack. Melee defaults to `1` and other kinds to `0`. |
| `rotate_attacks = true` | Class spec | Cycles across ready attacks of equal `priority`—preferring an unused variant first, then the least recently played variant—instead of repeating the first eligible row. |
| `hull = true` | Attack row | Measures 3D separation between actor and target collision boxes (`bounds()`) instead of origin centers. Essential so wide bosses (such as Cyberdemons) reliably trigger close-range kicks and stomps rather than failing origin-to-origin range checks. |
| `contact = true` | `leap` / `charge` / `dive` | Holds a pending strike open across ticks while `distance > reach`, landing the hit the moment the rush closes distance or expiring cleanly when `duration` ends. |
| `windup` / `frame` + `fps` / `cue` | Attack row | Schedules hit timing by seconds (`windup`), 1-based animation frame (`(frame - 1) / fps`), or native anim notify channel (`cue`). Combine `windup` or `frame` with `count` and `interval` for evenly spaced bursts. |
| `frames` + `fps` + `hits` | Attack row | Set `amount` or `damage` on the contact attack itself. Give each frame its own row in `hits` to vary the damage. Frames start at 1 and run in ascending order. Equal frames fire together. |

### Hitscan Bullet Attacks & Gravity-Arcing Projectiles

Gun-wielding enemies, turrets, and artillery demons no longer need to fake bullets with slow plasma balls or overshoot distant ledges with straight-line rockets:

- **Native Hitscan Bullets (`decl`):** Point a `kind = "bullet"` (or `kind = "hitscan"`) row at a projectile declaration that sets `hitscan = true` (along with its `count`, `maxRange`, `spread`, fire sound, and tracer material). The controller invokes `actor:fire(decl, tag, target, spread)`, which runs DOOM's native `FireParms` and `ResolveFireHits` path so shots produce authentic impact decals, pellet spreads, and 3D bullet tracers.
- **Pure-Lua Cone Rays (omit `decl`):** When you do not need a custom projectile decl, omit `decl` and supply `pellets` (whole count, default `1`), `spread` (cone half-angle `0..180` degrees), `reach` (default `range` or `4096`), and `amount` or `damage` (plus optional `archetype` defaulting to `"rifle"`, `impulse`, `gore`, `tracer`, `decal`, and `sound`). Supplying `damage` without `amount` or `archetype` routes through `render.hitscan` with atlas decals and ribbon tracers; supplying `amount` or `archetype` traces cone rays via `physics.trace` and `combat.damage_hit` with optional `render.draw_beam` tracers.
- **Ballistic projectiles** use a positive `speed` in units per second and `gravity` as downward acceleration in units per second squared. Choose `arc = "low"` or `arc = "high"`. Check that the target is in reach and the path is clear. A lob can still miss.

The next examples use separate actors. The Heavy Trooper needs `rifle_bash`, `fire_burst`, `fire_buckshot` and `lob_grenade` nodes, `muzzle` and `hand_l` tags, the `trooper_rifle_round` and `frag_grenade` projectiles and the `shotgun_blast` sound.

```lua scripts/heavy_trooper.lua
api = 1
owns("entities/heavy_trooper")

local enemy = require("enemy")

enemy.ground_class({
  standoff = 420,
  rotate_attacks = true,
  attacks = {
    -- Close-range hull-measured combo with uneven frames and escalating per-hit damage
    {
      kind = "melee",
      animation = "rifle_bash",
      hull = true,
      range = 72,
      amount = 16,
      frames = { 5, 13 },
      fps = 24,
      hits = { { amount = 16 }, { amount = 32 } },
      duration = 0.85,
      cooldown = 0.8,
    },
    -- Native hitscan rifle burst using a hitscan = true projectile decl (FireParms + ResolveFireHits)
    {
      kind = "bullet",
      animation = "fire_burst",
      decl = "trooper_rifle_round",
      tag = "muzzle",
      min_range = 96,
      range = 1600,
      spread = 2.5,
      frames = { 4, 8, 12 },
      fps = 30,
      duration = 0.75,
      cooldown = 1.2,
    },
    -- Pure-Lua shotgun buckshot cone without authoring a separate hitscan projectile decl
    {
      kind = "hitscan",
      animation = "fire_buckshot",
      tag = "muzzle",
      min_range = 64,
      range = 480,
      reach = 640,
      pellets = 7,
      spread = 6.5,
      amount = 7,
      archetype = "shotgun",
      tracer = "ribbons/bullet_tracer",
      sound = "shotgun_blast",
      frame = 6,
      fps = 30,
      duration = 0.9,
      cooldown = 2.4,
    },
    -- Gravity-arcing grenade lob with target velocity leading
    {
      kind = "projectile",
      animation = "lob_grenade",
      decl = "frag_grenade",
      tag = "hand_l",
      min_range = 240,
      range = 1400,
      speed = 820,
      gravity = 900,
      arc = "high",
      lead = 0.65,
      spread = 1.5,
      frame = 11,
      fps = 30,
      duration = 1.0,
      cooldown = 4.5,
    },
  },
}):bind("heavy_trooper")
```

### Stationary Turrets, Ambush Pop-Ups, Boss Phases & Death Hooks

- **Stationary Turrets (`enemy.turret_class` / `enemy.stationary_class`):** `enemy.turret_class` is a direct alias for `enemy.stationary_class` (likewise `enemy_archetype.turret` for `enemy_archetype.stationary`). Pair it with a fixed movement configuration in your actor decl (`defaultMovementMode = "AIMOVEMODE_STATIC"`, `aasType = "NULL"`, `attackPathBlockers = false`) so the mount stays locked to its placement with zero positional jitter while preserving legitimate floor settlement and map teleports. Set `yaw_limit` (default `180` deg half-angle from spawn yaw), `pitch_limit` (default `90` deg half-angle around optional `pitch`, default `0`), and `track_range` (defaults to the longest attack's `range`). The turret's target observer automatically prefers targets inside its firing arc so an enemy standing behind the mount cannot monopolize its aim.
- **Pop-Up Ambush Lifecycles (`ambush`):** Add an `ambush` table to a stationary class to run the built-in `hidden` -> `emerging` -> `active` -> `retracting` state machine (`emerge_radius` default `384`, `retract_radius` `768`, `retract_delay` `4.0`, `emerge_duration` `0.8`, `retract_duration` `0.8`, plus `hidden_anim`, `entrance_anim`, `idle_anim`, `exit_anim`, and `on_phase(actor, old_phase, new_phase)`).
- **Boss Phases, Shields & Scripted Deaths:** Configure ordered health thresholds on `enemy.boss_class` (or any class) with `phases = { { below = 0.65 }, { below = 0.3 } }`, gate phase-specific attacks with `phase = 2`, and run transitions in `on_phase(actor, index, state)`. Attach a frontal `shield = { half_angle = 60, scale = 0, when = fn }` on any combat parent to block or reduce frontal hits before damage lands (self-hits, unresolved directions, and interrupted actors pass through). Set `death_anim = "boss_die"` on classes using scripted death clips (`useDeathAnims = true`). On `enemy.flight_class`, death disables flight and applies `fall_gravity` (default `1`) to the falling ragdoll, and optional `death_damage` + `death_effect` trigger a credited `weapon.explode` blast on death (never on bare entity removal).

Give the sentry its own declaration, `idle` and `fire` nodes, a `sentry_round` projectile and two muzzle tags, `barrel_l` and `barrel_r`.

```lua scripts/sentry_turret.lua
api = 1
owns("entities/sentry_turret")

local enemy = require("enemy")

enemy.turret_class({
  yaw_limit = 75,
  pitch_limit = 35,
  track_range = 1600,
  ambush = {
    emerge_radius = 512,
    retract_radius = 1024,
    hidden_anim = "folded",
    entrance_anim = "deploy",
    idle_anim = "idle",
    exit_anim = "stow",
  },
  attacks = {
    {
      kind = "bullet",
      animation = "fire",
      decl = "sentry_round",
      tags = { "barrel_l", "barrel_r" },
      range = 1600,
      half_angle = 20,
      spread = 1.8,
      count = 4,
      interval = 0.12,
      duration = 0.65,
      cooldown = 0.9,
    },
  },
}):bind("sentry_turret")
```

<figure class="guide-shot">
  <img src="/images/modding-demons-boss-clash.jpg" alt="A DOOM Eternal Tyrant firing twin orange beams from its arm cannon into a DOOM 3 Cyberdemon across a SnapMap Grid Room" loading="lazy">
  <figcaption>Cross-game heavy duel: a <strong>DOOM Eternal Tyrant</strong> fires twin arm-cannon beams across the arena into a <strong>DOOM 3 Cyberdemon</strong>.</figcaption>
</figure>

---

## Custom Brain Hooks, Summoners, Shootable Gore (`type wound`) & Co-op Rules

### Custom Brain Lifecycle (`enemy.class(spec)`) & Summoner Handoff

When a boss or specialist enemy needs custom tactical repositioning (`actor:find_position`), weapon laser sweeps (`actor:laser_add`, `actor:laser_state`), animation-web variables (`actor:anim_variable`), or bespoke phase choreography, build on `enemy.class(spec)` directly or layer lifecycle hooks onto a combat parent with `:extend(...)`. Every hook receives the live `actor` handle alongside a per-spawn `state` table isolated to that actor's generation:

Prepare a `summoner_lord` actor and a `summoned_imp` helper. Only the summoner needs a tile. Supply the `cast`, `lord_die` and `claw` nodes, the `summoner_cue` event, the `muzzle_r` tag and the `arc_wave` projectile before using this script.

```lua scripts/summoner_lord.lua
api = 1
owns("entities/summoner_lord")
owns("entities/summoned_imp")

local enemy = require("enemy")
local enemy_snapmap = require("enemy_snapmap")

-- Bound minion: helper = true opts into immediate target handoff & automatic cleanup on owner death
enemy.ground_class({
  helper = true,
  standoff = 56,
  attacks = {
    { kind = "melee", animation = "claw", range = 88, amount = 18, frame = 6, fps = 30, duration = 0.6, cooldown = 0.4 },
  },
}):bind("summoned_imp")

local SummonerLord = enemy.boss_class({
  client = {
    spawn = function(actor)
      -- Attach local presentation when a client receives the actor.
    end,
  },
  phases = { { below = 0.5 } },
  death_anim = "lord_die",
  native_search = true,
  frame_events = { "summoner_cue" },
  attacks = {
    { kind = "projectile", animation = "cast", decl = "arc_wave", tag = "muzzle_r", range = 1600, windup = 0.35, duration = 0.9, cooldown = 1.8 },
    { kind = "summon", animation = "conjure", decl = "summoned_imp", tags = { "hand_l", "hand_r" }, range = 1400, frame = 10, fps = 30, duration = 1.0, cooldown = 8.0 },
    { kind = "shockwave", phase = 2, animation = "nova", damage = "boss_nova_splash", range = 260, windup = 0.5, duration = 1.1, cooldown = 6.0 },
  },
  spawn = function(actor, state)
    local info = enemy_snapmap.of(actor)
    state.enraged = (info.props.variant == "enraged")
  end,
  on_phase = function(actor, index, state)
    if index == 2 then
      render.play_effect("phase_burst", actor)
      local pos = actor:position()
      local imp = entity.spawn("summoned_imp", physics.vec3(pos.x + 96, pos.y, pos.z))
      if imp then
        imp:set_team(actor:team())
        -- Pass state.target so the custom-spawned minion engages immediately
        enemy.own(actor, imp, state.target)
      end
    end
  end,
  combat_think = function(actor, dt, target, state)
    if state.enraged then actor:face_body(target, 1, 0) end
  end,
  frame = function(actor, channel, args, state)
    if channel == "summoner_cue" and args[1] == "telegraph" then
      actor:glow(1.0, 0.25, 0.08, 0.25)
    end
  end,
})

SummonerLord:bind("summoner_lord")
```

#### Immediate Minion Target Handoff & Safe Cleanup

Freshly spawned demons normally wait a few ticks for DOOM's native perception to spot nearby hostiles. Both declarative `kind = "summon"` rows and explicit `enemy.own(owner, child, target)` calls solve this by handing the summoner's active hostile `target` straight to the minion (`enemy_snapmap.inherit_target`), seeding its initial enemy so it charges or fires immediately while its own senses spin up—then seamlessly relinquishing the seed as soon as native relations report a target.

Bind every summoned minion class with `helper = true` (required for `kind = "summon"` and `enemy.own`). When the summoner dies or is removed, the Enemy SDK automatically retires its owned minion tree, waiting safely if a minion is currently mid-Glory Kill sync so player sync cameras are never broken. Call `enemy.disown(owner, child)` if a minion should outlive its summoner.

Every callback on `enemy.class(spec)` is optional, and per-spawn state lives in `state`. External helper functions can inspect a living actor's table with `Class:state(actor)` or `enemy.state(actor)`, both of which return `nil` after death or removal:

| Lifecycle Hook / Helper | Signature | When It Runs & What It Controls |
|---|---|---|
| `init` / `spawn` | `(actor, state)` | Runs on each new spawn generation (`init` runs before archetype setup; `spawn` runs after). Use `enemy.on_spawn(def, fn)` to attach extra server setup that also catches inline map-owned actors. |
| `on_phase` | `(actor, index, state)` | Fires whenever ordered `phases` (such as `{ { below = 0.5 } }`) advance to `index` (`2`, `3`, ...). |
| `combat_think` / `idle_think` | `(actor, dt, [target,] state)` | Runs after attack evaluation when a target is held (`combat_think`) or while idle (`idle_think`). Providing `think(actor, dt, state)` replaces both. |
| `suspend` / `resume` | `(actor, reason, state)` | Fires automatically when hidden state, `teleport` entrance, native `Follow Path` (`path`), `defend` return, pain, stagger, Glory Kill syncs, or stun effects pause and later restore script control. |
| `frame` | `(actor, channel, args, state)` | Receives default animation notify channels (`fsm_interrupt_window`, `laser_state`, `pull_trigger`, `equip`, and others) plus custom channels listed in `frame_events`. |
| `damage` / `hit` | `(actor, [victim,] hit, state)` | Observes incoming or outgoing hits (`hit.damage_decl`). Script hits, `combat.damage_hit`, and launched projectiles apply SnapMap damage buffs (`actor:combat_mods()`) automatically. |
| `pain` / `projectile` | `(actor, ...)` | `pain(actor, reaction, damage, attacker, state)` runs after status recording; `projectile(actor, proj, decl, origin, dir, state)` fires on native launches during scripted combat. |
| `death` / `remove` | `(actor, [hit,] state)` | Runs once on death and cleanup. Registered children (`enemy.own(actor, child, target)` or `summon` rows) are retired automatically, waiting safely if a child is mid-Glory Kill sync (`enemy.disown` detaches an independent survivor). |

### Target Switching & Team Awareness

`enemy_target` and `enemy_snapmap` reproduce DOOM 2016's native social-relation evaluator (`ai:relations()`) across single-player, 4-player co-op, bots, and multi-faction demon arenas. Your demon automatically ignores dead, downed, spectator, `noTarget`, or sync-protected (`off_limits`) actors, cooperates with allies on its assigned SnapMap team (`TEAM_ONE` through `TEAM_FOUR`), and engages hostiles including player decoys (`idHologram`).

A higher-priority hostile can draw attention away from the current target. An equally hostile, confirmed opponent can also take priority when the current target leaves sight or the new opponent is more than 128 units closer. Fixed mounts and flyers returning home disable native search.

<figure class="guide-shot">
  <img src="/images/modding-demons-crossgame-battle-1.jpg" alt="A Dark Ages Cosmic Baron with a white SnapMap ally marker cleaving a green blade arc through a DOOM 3 Mancubus and Bruiser at close range" loading="lazy">
  <figcaption>Multi-faction team relations: a <strong>Dark Ages Cosmic Baron</strong> assigned to <strong>Team 1</strong> (marked with SnapMap's friendly indicator) cleaves into a <strong>DOOM 3 Mancubus</strong> and <strong>Bruiser</strong> on <strong>Team 2</strong>.</figcaption>
</figure>

### Declarative Shootable Gore (`type wound` & `type layered`)

Shootable living wounds, carved hit spheres, exposed ribcage or mech wound kits, DOOM 2016 blood sprays and floor pools, physical flying gibs, and glowing ember wound edges require zero Lua. Define each shootable location in `decls/gorewounds/<name>.decl` with `type wound` and reference those wounds from your demon's `decls/gore/<demon>.decl` gore graph:

```decl decls/gorewounds/chest_wound.decl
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

Pair your wound meshes with a Graphics SDK `type layered` body material in `materials/dark_knight/body.decl`. Setting `wounds yes` activates DOOM 2016's wound blood-mask look on the surface, while `burn` and `burnheat` char bleeding wound rims with flickering embers:

```decl materials/dark_knight/body.decl
{
    type            layered
    wounds          yes
    layermask       images/dark_knight/body_mask.tga
    layer1          images/tiles/flesh_pores.tga
    layer1normal    images/tiles/flesh_pores_n.tga
    layer1repeat    18
    layer2          images/tiles/obsid_plate.tga
    layer2normal    images/tiles/obsid_plate_n.tga
    layer2repeat    4
    burn            images/tiles/wound_char.tga
    burnheat        { 1, 0.08, 0.01 }
}
```

See [Page 5: Asset Converters, Archetypes & Graphics SDK](/guides/modding/converters-and-graphics) for every `type layered` and `type wound` field. For destructible weak points (such as disabling a shoulder cannon once its wound opens), pair declarative wounds with runtime helpers like `actor:wound_hides(wound, meshes)`, `actor:wound_effect(wound, condition)`, and `actor:wound_disables_hit_group(wound, group)` in [Page 6: Lua Engine API & Domain Kits](/guides/modding/api).

### Co-op Authority & Client Presentation Rules

In 4-player SnapMap co-op, all AI combat brains execute authoritatively on the match host (`server` realm). When `enemy.bind(def, spec)` runs on a joining client (`net.is_client()`), it automatically skips `on.enemy` movement and combat hooks so client machines never fight the host for control of an actor's body, while DOOM's snapshot replication synchronizes movement, animations, projectiles, health bars, Glory Kills, and gore wounds to every player.

Use the `client` table in the summoner example for local presentation on joining clients. Its `spawn` callback receives the replicated actor. Keep the single `:bind("summoner_lord")` at the end of the script, and leave movement and damage on the host.

See [Page 2: Custom Weapons, Player Skins & HUDs](/guides/modding/weapons-and-skins) for `require("hud")` canvas bars and world markers. Full `net` co-op message channels, replicated variables, and realm availability tables are covered in [Page 6: Lua Engine API & Domain Kits](/guides/modding/api).

<nav class="guide-pager" aria-label="Modding Guide pagination">
  <a class="is-prev" href="/guides/modding/weapons-and-skins">
    <span class="pager-dir">Previous Page</span>
    <span class="pager-title">2. Custom Weapons, Player Skins &amp; HUDs</span>
  </a>
  <a class="is-next" href="/guides/modding/modules-and-worlds">
    <span class="pager-dir">Next Page</span>
    <span class="pager-title">4. Custom Modules &amp; World Creation</span>
  </a>
</nav>
