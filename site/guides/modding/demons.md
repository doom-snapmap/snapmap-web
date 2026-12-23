---
layout: guide
current: modding-guide
title: Custom Demons & the Enemy SDK
description: Creating custom SnapMap demons with type enemy, encounter conductor registration, shootable gore wounds, combat parent classes, and custom Lua AI brains.
---

# Custom Demons & the Enemy SDK

Custom demon packs on the Workshop (such as Eternal Demons, Dark Ages Cosmic Demons, Campaign Boss Demons, and DOOM 3 Demons) run as native `idAI2` actors inside DOOM 2016 SnapMap. Every custom enemy splits its work cleanly between DOOM's native declaration system and the Lua Enemy SDK (`require("enemy")`).

**The Decl-First Rule** governs this split across every layer of an enemy mod. DOOM's C++ engine owns everything it already executes natively at full speed: skeletal MD6 rendering, animation blending, AAS navmesh pathfinding and ledge traversals, ragdolls, regional damage groups, pain and stun reactions, team relations, height-scaled teleport-in FX, corpse burn-away, `idSyncEntity` Glory Kill and chainsaw executions, and 4-player co-op replication. Your Lua brain script drives only high-level combat decisions: target selection, attack scheduling, phase transitions, projectiles, melee strikes, helper summons, and SnapMap encounter orders (`Ambush`, `Hunt`, `Defend`, and `Follow Path`).

<div class="guide-cards">
  <div class="guide-card">
    <span class="guide-level-pill is-lvl1">Native Decl Layer</span>
    <h4>Engine Body, Senses &amp; Gore</h4>
    <p><code>type enemy</code> in <code>entities/*.decl</code> plus <code>type wound</code> in <code>decls/gorewounds/*.decl</code> wire up the demon's mesh, animation web, hit spheres, living wounds, Glory Kills, loot drops, teleport-in, and burn-away.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">Level 2: Combat Parents</span>
    <h4>Declarative AI in One Table</h4>
    <p><code>enemy.ground_class</code>, <code>flight_class</code>, <code>stationary_class</code> (<code>turret_class</code>), and <code>boss_class</code> drive pursuit, 3D hover, turrets, hitscan guns, ballistic arcs, shields, phases, and multi-hit combos from a plain Lua table.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl3">Level 3: Custom Brains</span>
    <h4>Full Lifecycle &amp; Engine Control</h4>
    <p><code>enemy.class(spec)</code> exposes per-tick combat hooks, animation frame notifies, weapon laser targeters, custom positioning queries, summoner helper trees, and client presentation hooks.</p>
  </div>
</div>

<figure class="guide-shot">
  <img src="/images/mods-toybox-demons.jpg" alt="Custom demon tiles inside DOOM's SnapMap Toybox with 3D preview and properties" loading="lazy">
  <figcaption>Custom demon tiles inside DOOM's SnapMap Toybox with 3D placement previews, category tabs, and native Object Properties.</figcaption>
</figure>

### The Map Isolation Contract

A custom demon never replaces a stock DOOM 2016 demon and never alters stock group encounters, wave events, or the AI Conductor's random director tables. Installing a demon mod adds its tiles to your Toybox and adds its single-demon encounters to SnapMap's encounter pickers, while leaving every map untouched until you actually place or reference that demon.

Once placed through its Toybox tile, a **Single Demon Encounter**, an **Encounter List**, or direct `idAI2` actor placement, the custom demon obeys every standard SnapMap wire. Teams 1 through 4, health and damage modifiers, **Apply Buff**, **AI Filter**, **Miniboss Event** HUD health bars, **Set Point of Interest**, and **For Each AI** iterators all work identically to stock demons (see the [Player & Editor Guide](/guides/player) for map-wiring workflows).

<div class="guide-callout is-note">
  <p><strong>Vanilla maps stay vanilla:</strong> Growing the editor's Toybox and encounter pickers never flags a map as modded. A map records a dependency on your demon mod only when an author places one of your demon tiles or selects your demon inside an encounter or entity field.</p>
</div>

---

## Defining the Actor (`type enemy`) & Rigging Assets

### Cooking the Rig & Animations

Start with a weighted `.glb` or `.fbx` character rig (up to 248 joints, up to 4 bone weights per vertex) and baked skeletal actions exported from Blender or another 3D tool. Ensure your mod folder under `%LOCALAPPDATA%\snapmap-plus\mods\<your-mod>\` has a `mod.json`, then use <kbd>Alt</kbd>+<kbd>Tab</kbd> to open Studio's **Mods** tab and press **Refresh** once so Snapmap+ assigns its permanent namespace ID (`snapmap-plus.salt`; see [Page 1: Overview & Zero-Code Props](/guides/modding)).

Run `md6.py` and `animation.py` from `snapmap-converters` to cook your rig and clips directly into the mod folder. `md6.py` writes the binary mesh, skeleton, and `md6Def` text file, while `animation.py` bakes each named skeletal action against your cooked `.bmd6skl` hierarchy:

```powershell
$mod = "$env:LOCALAPPDATA\snapmap-plus\mods\dark-knight"

py md6.py dark_knight.glb $mod --name dark_knight --material materials/dark_knight/body `
  --clip idle=dark_knight/idle --clip walk=dark_knight/walk `
  --clip slash=dark_knight/slash --clip leap=dark_knight/leap

py animation.py dark_knight.glb $mod --action "Idle"  --name dark_knight/idle  --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl"
py animation.py dark_knight.glb $mod --action "Walk"  --name dark_knight/walk  --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl"
py animation.py dark_knight.glb $mod --action "Slash" --name dark_knight/slash --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl"
py animation.py dark_knight.glb $mod --action "Leap"  --name dark_knight/leap  --rig dark_knight --skeleton "$mod\meshes\dark_knight.bmd6skl"
```

These commands write `meshes/dark_knight.bmd6model`, `meshes/dark_knight.bmd6skl`, `meshes/dark_knight.md6.decl`, and `animations/dark_knight/*.bmd6anim` with Z-up orientation and `52.4934` DOOM units per meter. See [Page 5: Asset Converters, Archetypes & Graphics SDK](/guides/modding/converters-and-graphics) for full converter flags, multi-slot `--slot` material assignment, custom collision hulls, and virtual-texture skinning.

### Writing `entities/dark_knight.decl` (`type enemy`)

Save an archetype file in `entities/dark_knight.decl` whose first statement is `type enemy`. At build time, Snapmap+'s C archetype compiler expands these 18 human-readable fields into a complete DOOM 2016 co-op `entityDef` and registers its companion AI behavior, threat table, teleport-in FX, and corpse burn-away declarations automatically:

```decl entities/dark_knight.decl
{
    type            enemy
    name            "Dark Knight"
    standin         hellknight
    health          1800
    height          124
    fov             135
    model           meshes/dark_knight.md6
    animweb         decls/animweb/dark_knight
    gore            decls/gore/dark_knight
    damage          decls/entitydamage/dark_knight
    targeting       decls/targeting/dark_knight
    chainsaw_fuel   3
    drops           yes
    burnaway        yes
    teleport_in     yes
    stagger         yes
    scripted_combat yes
}
```

Every field after `type enemy` is validated on **Refresh** with single-sentence diagnostics, including typo suggestions when a field name is misspelled. Omitted fields inherit safe defaults from your chosen `standin` chassis so a minimal enemy archetype needs only five or six lines:

| Field | Type / Values | Default | What `type enemy` Compiles |
|---|---|---|---|
| `name` | String | `""` | Sets `edit.npcName` (accepts plain text or a `#str_<key>` localization key from `editor/strings.json`). |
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
| `teleport_in` | `yes` or `no` | `yes` | Registers a height-scaled DOOM 2016 spawn FX (`zion/ai/spawnfx/default_mancubus` with `fxSizeScalar = height / 144.0`) at `spawnSettings.spawnFXEntityDef`. |
| `height` | Positive units | Stand-in's | Actor height in DOOM units; scales the derived `teleport_in` portal and lightning burst proportionally. |
| `stagger` | `yes` or `no` | `yes` | Enables Glory Kill stagger state (`staggerEnabled`) paired with SnapMap's `outlines/actoroutlines_coop` stagger highlight. |
| `scripted_combat` | `yes` or `no` | `yes` | Enables `aiFSMManagerDeclLayersConfig = "common"` and `smp_scripted_combat = 1` so DOOM runs native idle/search while Lua controls combat. |

Beyond those 18 fields, `type enemy` injects SnapMap's `horde_enemy_tracking` superscript object and enables `attackPathBlockers = true` on movement so spawned actors register cleanly with arena logic. It also appends SnapMap's 4 co-op BFG tendril stun mappings (`PAIN_STUN_LOOP`) onto your donor's threat table so BFG tendrils stun custom demons while preserving inherited plasma and siphon reactions.

<figure class="guide-shot">
  <img src="/images/modding-demons-cosmic.jpg" alt="A Cosmic Elemental from DOOM: The Dark Ages hovering in a SnapMap Grid Room with a glowing purple eye, open jaws, and inner mouth-hands lit by crimson fire" loading="lazy">
  <figcaption>A custom <code>type enemy</code> actor in Play: the <strong>Cosmic Elemental</strong> from <em>DOOM: The Dark Ages</em> running full skeletal animations, glowing materials, and incoming hit lighting.</figcaption>
</figure>

### The 12 `standin` Chassis & 4 Chainsaw Tiers

Pick the `standin` whose locomotion mode (ground vs. air), size class, and SnapMap budget role sit closest to your custom demon. Use the matching `SPAWN_AI_TYPE_*` flag when registering the demon in your mod's encounter conductor in the next section:

| `standin` Key | Inherited Co-op `entityDef` | Default Height | Default FOV | Chainsaw Overheat | Matching Conductor Flag |
|---|---|---|---|---|---|
| `imp` | `ai/demon/imp_coop` | `76` | `120` | `1000 ms` | `SPAWN_AI_TYPE_IMP` |
| `zombie` | `ai/zombie/scientist_coop` | `74` | `110` | `1000 ms` | `SPAWN_AI_TYPE_ZOMBIE_SCIENTIST` |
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

#### Locational Hit Spheres & `2x` Critical Headshots

Hitscan weapons and directional damage trace against `hitTestGroup` spheres declared in your actor's `.md6.decl`, map hits onto `damageGroups` in `decls/entitydamage/<demon>.decl`, and anchor aim-assist and friendly head markers through `decls/targeting/<demon>.decl`.

```decl
// Inside meshes/dark_knight.md6.decl: keep the head sphere clear of chest occlusion
hitTestGroup "head" {
    head { offset ( 0 2 0 ) radius 11 }
}
hitTestGroup "chest" {
    spine2 { offset ( -2 0 0 ) radius 16 }
}
```

```decl
// Inside decls/entitydamage/dark_knight.decl: award 2x yellow critical headshot numbers
item[0] = {
    groupName = "head";
    damageGroupScalarInfo = {
        num = 1;
        item[0] = {
            damageFlags = { headShot = true; }
            damageScale = 2.0;
        }
    }
}
```

<div class="guide-callout is-warn">
  <p><strong>Prevent torso spheres from occluding headshots:</strong> Check your <code>head</code> and <code>chest</code> <code>hitTestGroup</code> spheres against the actor's first <code>idle</code> pose. If a wide upper-chest or collar sphere extends forward past the front face of the <code>head</code> sphere, frontal shots clip the torso first and never register <code>headShot = true</code> or display DOOM's yellow <code>2x</code> critical damage numbers.</p>
</div>

---

## Wiring Into SnapMap: Encounters, Toybox & Variant Pickers

### How Toybox Demon Placement & the Conductor Work

In DOOM 2016 SnapMap, dropping a demon from the Toybox places an encounter wrapper (`idPlaceableSnapAIEncounter`) into the room. When triggered in Play, that wrapper asks SnapMap's encounter conductor (`entitydef/ai/conductor/coop/snapmap_default`) which actor `entityDef` corresponds to the encounter's `memberType` number.

To wire `entities/dark_knight.decl` into every SnapMap encounter surface, add three small declarations to your mod. Together they define the single-demon encounter, the Toybox placeable wrapper, and the conductor lookup row:

1. **Single-demon encounter (`decls/snapaiencounter/dark_knight.decl`):** Pick a unique authoring number for each demon in your mod starting at `524288` (`1 << 19`, above DOOM's stock spawn bits), such as `524288`, `1048576`, `2097152`:

   ```decl decls/snapaiencounter/dark_knight.decl
   {
       edit = {
           memberList = {
               num = 1;
               item[0] = {
                   memberType = "524288";
                   minCount = 1;
                   maxCount = 1;
               }
           }
           displayStringId = "#str_dark_knight_name";
           descriptionStringId = "#str_dark_knight_desc";
       }
   }
   ```

2. **Placeable encounter entity (`entities/placeable_dark_knight.decl`):** Point an `idPlaceableSnapAIEncounter` at that single-demon encounter:

   ```decl entities/placeable_dark_knight.decl
   {
       class = "idPlaceableSnapAIEncounter";
       editorVars {
           placeable = false;
       }
       edit = {
           encounterToSpawn = "decls/snapaiencounter/dark_knight";
       }
   }
   ```

3. **Encounter conductor row (`native/generated/decls/entitydef/ai/conductor/coop/snapmap_default.decl`):** Copy DOOM's full stock `snapmap_default.decl` from Studio's **Assets** tab into your mod under `native/generated/decls/entitydef/ai/conductor/coop/snapmap_default.decl` and append one `aiTypeList` row pairing your `standin`'s `SPAWN_AI_TYPE_*` flag with your demon's unique number (plus an optional `globalAIMods` row with `aiType = "524288";` so map-wide Health and Damage Modifiers apply):

   ```decl native/generated/decls/entitydef/ai/conductor/coop/snapmap_default.decl
   item[18] = {
       aiType = "SPAWN_AI_TYPE_HELL_KNIGHT 524288";
       entityDef = "entities/dark_knight";
   }
   ```

<div class="guide-callout is-tip">
  <p><strong>Why conductor rows are conflict-free across mods:</strong> Always copy the complete stock <code>snapmap_default.decl</code> and append only your mod's rows. Snapmap+ compares your copy field-by-field against DOOM's stock file, classifies your added spawn-type rows as per-mod <strong>Support</strong>, and dynamically allocates conflict-free runtime spawn bits for every active demon mod in a map. Multiple demon packs (Eternal Demons, Dark Ages Cosmic Demons, Campaign Bosses, and your own mod) work side by side in the same map without colliding.</p>
</div>

With those three files in place, Snapmap+ registers your demon across SnapMap's editor pickers and scoring tables automatically. Stock group encounters, wave events, and AI Conductor random tables keep their shipped contents unchanged:

- **Encounter & Boss Pickers:** Your single-demon encounter appears automatically inside **Single Demon Encounter**, **Encounter List**, and **Miniboss Event** dropdowns (enable **Show On HUD** and **Show Health Bar** on a Miniboss Event for an instant boss bar).
- **AI Filter & Kill Scores:** Kill scores inherit your `standin`'s `snapAIScore` automatically (unless you supply a custom score row for `aiType = "524288"`), and a map's **AI Filter** offers up to 11 distinct custom demon classes alongside stock demons (additional custom demons share a class slot matched by `standin`).

<figure class="guide-shot">
  <img src="/images/modding-demons-crossgame-battle-2.jpg" alt="A DOOM Eternal Arachnotron and DOOM 3 Cacodemon on Team 1 trading fireballs across a Grid Room against a Dark Ages Cosmic Cacodemon and Cosmic Elemental on Team 2" loading="lazy">
  <figcaption>Conflict-free conductor allocation in action: a <strong>DOOM Eternal Arachnotron</strong> and <strong>DOOM 3 Cacodemon</strong> on Team 1 trade fireballs with a <strong>Dark Ages Cosmic Cacodemon</strong> and <strong>Cosmic Elemental</strong> in one room.</figcaption>
</figure>

### Toybox Tile & Native Object Properties Variant Pickers

Create `editor/toybox.json` and `editor/strings.json` to expose your demon tile in DOOM's Object Mode **Create** menu. Inheriting a stock demon row via `"base": "demons/hellknight_enc"` brings along its budget category, placement sounds, and Spawn Behavior sheet (`Default`, `Ambush`, `Hunt`, and `Defend` on ranged bases such as `demons/mancubus_enc`).

Adding an `entity_properties` block under the same tile key places native <kbd>Left</kbd> / <kbd>Right</kbd> enum switches directly onto the first page of DOOM's **Object Properties** panel. Use `when_selected` to swap `encounterToSpawn` (for example, between a standard guard and an armored variant or Phase 1 vs. full boss) or read the chosen value from Lua via `enemy_snapmap.of(actor).props.variant`:

```json
{
  "tabs": {
    "dark_legion": { "title": "dark_legion_tab" }
  },
  "tiles": {
    "demons/dark_knight": {
      "entity": "entities/placeable_dark_knight",
      "base": "demons/hellknight_enc",
      "title": "dark_knight_name",
      "description": "dark_knight_desc",
      "icon": "materials/icons/dark_knight",
      "tab": "dark_legion"
    }
  },
  "entity_properties": {
    "demons/dark_knight": {
      "variant": {
        "type": "enum",
        "title": "variant_label",
        "description": "variant_help",
        "default": "standard",
        "options": [
          {
            "value": "standard",
            "title": "variant_standard",
            "when_selected": { "encounterToSpawn": "decls/snapaiencounter/dark_knight" }
          },
          {
            "value": "armored",
            "title": "variant_armored",
            "when_selected": { "encounterToSpawn": "decls/snapaiencounter/armored_dark_knight" }
          }
        ]
      }
    }
  }
}
```

Each enum property supports 1 to 16 options and up to 8 `edit`-relative field overrides per option, storing the mapper's selection on that placed instance at `edit.sh_props.variant`. Supply matching human-readable labels in `editor/strings.json` (`dark_legion_tab`, `dark_knight_name`, `dark_knight_desc`, `variant_label`, `variant_help`, `variant_standard`, `variant_armored`).

### Direct `idAI2` Actor Placement

Map authors can also spawn `entities/dark_knight` directly without an encounter wrapper. In Studio's **Assets > Gameplay & Logic > Entity defs** browser, select your actor definition and click **Place in map**, or select a `*Custom` > **Unknown** entity in **Entities > Entity State**, set **Classname** to `idAI2`, set **Inherit** to `mods/<salt>/dark_knight`, and click **Save** (see the [Player & Editor Guide](/guides/player)).

Both Toybox encounters and direct `idAI2` placements execute the exact same `type enemy` definition, team rules, **For Each AI** iteration, and Lua combat brain. Use Toybox encounters whenever you want spawn-trigger wires, teleport-in toggles, `On Killed` encounter outputs, or native Variant switches in Object Properties.

---

## Starting Fast with Combat Parents (`ground`, `flight`, `stationary` / `turret`, `boss`)

Most custom enemies require zero manual state-machine boilerplate. Inheriting one of the four built-in combat parents in `require("enemy")` gives your actor automatic target acquisition, locomotion, range and angle checks, attack animations, frame-accurate hit timing, cooldowns, and clean suspension during pain, stagger, `Follow Path`, or Glory Kills.

<div class="guide-cards">
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">enemy.ground_class</span>
    <h4>Navmesh Pursuers &amp; Bruisers</h4>
    <p>Uses DOOM's AAS navigation to close within <code>standoff</code> units (auto-fitted up to <code>64</code> units from the first attack's range), re-evaluates paths every <code>repath</code> seconds (<code>0.2</code>), and enforces a <code>512</code>-unit <code>Defend</code> leash around home.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">enemy.flight_class</span>
    <h4>3D Aerial Flyers</h4>
    <p>Drives air actors (<code>cacodemon</code> or <code>lostsoul</code> stand-in) at <code>fly_offset</code> (<code>64</code>) above target center within <code>hover_band</code> (<code>12</code>), with signed lateral <code>orbit</code>, swept <code>clearance</code> (<code>8</code>), ragdoll <code>fall_gravity</code> on death, and optional <code>death_damage</code> / <code>death_effect</code>.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">enemy.turret_class</span>
    <h4>Stationary Turrets &amp; Ambush Hazards</h4>
    <p>Alias for <code>enemy.stationary_class</code>. Holds fixed placement with zero jitter and tracks targets within <code>yaw_limit</code> and <code>pitch_limit</code> half-angles out to <code>track_range</code>. Add <code>ambush = { emerge_radius = 384, retract_radius = 768 }</code> for pop-up hazards.</p>
  </div>
  <div class="guide-card">
    <span class="guide-level-pill is-lvl2">enemy.boss_class</span>
    <h4>Multi-Phase Arena Bosses</h4>
    <p>Combines ground combat with ordered health thresholds (<code>phases = { { below = 0.5 } }</code>), phase-gated attack rows (<code>phase = 2</code>), <code>on_phase</code> transition hooks, directional frontal <code>shield</code> mitigation, and scripted <code>death_anim</code> support.</p>
  </div>
</div>

<figure class="guide-shot">
  <img src="/images/modding-demons-doom3.jpg" alt="A DOOM 3 Resurrection of Evil Bruiser striding forward across a SnapMap Grid Room while firing a fiery blast from its right arm cannon" loading="lazy">
  <figcaption>A <strong>DOOM 3 Bruiser</strong> driven by <code>enemy.ground_class</code> pursuing on DOOM 2016's AAS navmesh and launching projectiles from its arm-cannon muzzle tag.</figcaption>
</figure>

### Complete Combat Parent Script (`scripts/dark_knight.lua`)

Save `scripts/dark_knight.lua` in your mod folder. Declaring `api = 1` enables all Engine API modules and domain kits; `owns("entities/dark_knight")` binds this script to the Dark Knight's map slice, and `uses("effects/dark_knight_")` ensures any effect files built dynamically by prefix travel with published maps:

```lua
api = 1
owns("entities/dark_knight")
owns("entities/armored_dark_knight")
uses("effects/dark_knight_")

local enemy = require("enemy")

local DarkKnight = enemy.ground_class({
  standoff = 72,
  repath = 0.2,
  idle_anim = "idle",
  attacks = {
    {
      kind = "melee",
      animation = "slash",
      range = 108,
      half_angle = 45,
      amount = 35,
      frame = 9,
      fps = 30,
      duration = 0.85,
      cooldown = 0.6,
    },
    {
      kind = "leap",
      animation = "leap",
      root_motion = true,
      min_range = 220,
      range = 520,
      reach = 112,
      amount = 50,
      windup = 0.45,
      duration = 0.95,
      cooldown = 4.0,
    },
    {
      kind = "projectile",
      animation = "cast_volley",
      decl = "hell_bolt",
      tags = { "hand_l", "hand_r" },
      min_range = 180,
      range = 1400,
      frame = 8,
      fps = 30,
      count = 2,
      interval = 0.15,
      duration = 0.9,
      cooldown = 2.5,
    },
  },
})

DarkKnight:bind("dark_knight")

-- Variant class: frontal shield reduces incoming damage within a 55-degree half-angle to 25%
DarkKnight:extend({
  shield = {
    half_angle = 55,
    scale = 0.25,
    when = function(actor, hit, state)
      return not enemy.suspended(actor)
    end,
  },
}):bind("armored_dark_knight")
```

Note how `:extend(overrides)` derives a sibling class cleanly without sharing runtime timers or cooldown state across spawns (`state.fighter` is isolated per spawned actor). Any combat parent (`ground_class`, `flight_class`, `stationary_class`, or `boss_class`) can attach a `shield = { half_angle = 60, scale = 0, when = fn }` table to block or scale frontal hits before damage lands.

### The 8 Declarative Attack Kinds & Scheduling Rules

Every combat tick, the controller evaluates `attacks` sorted by descending `priority` (preserving list order among ties) and commits to an eligible row whose `min_range` (`0`), `range` (`96`), `half_angle` (`45` degrees), `phase`, cooldown, and optional `when(actor, target, state)` predicate all pass. Once committed for `duration` seconds, the row plays `animation` through to `idle_anim`, re-verifies sight, hostility, facing, and `reach` at contact, and then enters its `cooldown`:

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
| `priority` | Attack row | Numeric selection priority (`melee` defaults to `1`; all other kinds default to `0`). Higher values are evaluated first so close-range melee naturally interrupts ranged patterns. |
| `rotate_attacks = true` | Class spec | Cycles across ready attacks of equal `priority`—preferring an unused variant first, then the least recently played variant—instead of repeating the first eligible row. |
| `hull = true` | Attack row | Measures 3D separation between actor and target collision boxes (`bounds()`) instead of origin centers. Essential so wide bosses (such as Cyberdemons) reliably trigger close-range kicks and stomps rather than failing origin-to-origin range checks. |
| `contact = true` | `leap` / `charge` / `dive` | Holds a pending strike open across ticks while `distance > reach`, landing the hit the moment the rush closes distance or expiring cleanly when `duration` ends. |
| `windup` / `frame` + `fps` / `cue` | Attack row | Schedules hit timing by seconds (`windup`), 1-based animation frame (`(frame - 1) / fps`), or native anim notify channel (`cue`). Combine `windup` or `frame` with `count` and `interval` for evenly spaced bursts. |
| `frames` + `fps` + `hits` | Attack row | Schedules uneven multi-hit volleys on ascending 1-based frames (for example `frames = { 3, 8, 15 }, fps = 24`; equal frames fire together). Pair with `hits = { { amount = 18 }, { amount = 18 }, { damage = "heavy_finisher" } }` (one entry per frame) to deal distinct damage on each contact. |

### Hitscan Bullet Attacks & Gravity-Arcing Projectiles

Gun-wielding enemies, turrets, and artillery demons no longer need to fake bullets with slow plasma balls or overshoot distant ledges with straight-line rockets:

- **Native Hitscan Bullets (`decl`):** Point a `kind = "bullet"` (or `kind = "hitscan"`) row at a projectile declaration that sets `hitscan = true` (along with its `count`, `maxRange`, `spread`, fire sound, and tracer material). The controller invokes `actor:fire(decl, tag, target, spread)`, which runs DOOM's native `FireParms` and `ResolveFireHits` path so shots produce authentic impact decals, pellet spreads, and 3D bullet tracers.
- **Pure-Lua Cone Rays (omit `decl`):** When you do not need a custom projectile decl, omit `decl` and supply `pellets` (whole count, default `1`), `spread` (cone half-angle `0..180` degrees), `reach` (default `range` or `4096`), and `amount` or `damage` (plus optional `archetype` defaulting to `"rifle"`, `impulse`, `gore`, `tracer`, `decal`, and `sound`). Supplying `damage` without `amount` or `archetype` routes through `render.hitscan` with atlas decals and ribbon tracers; supplying `amount` or `archetype` traces cone rays via `physics.trace` and `combat.damage_hit` with optional `render.draw_beam` tracers.
- **Gravity-Arcing Ballistic Projectiles:** Add `gravity` (downward acceleration in units/s^2) and a positive `speed` (units/s) to any `kind = "projectile"` row, along with optional `arc = "low"` (direct arc, default) or `arc = "high"` (mortar/lob trajectory), `lead` (`0..2` target-velocity prediction multiplier), and `spread` (`0..180` degrees). The controller calls `enemy_archetype.solve_ballistic_arc(from, to, speed, gravity, high_arc)`, launches the projectile at that solved velocity via `actor:launch`, and applies `proj:set_gravity(gravity)`. Beyond maximum ballistic range, the solver automatically elevates to the optimal inclined-plane range angle instead of dropping short.

```lua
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

```lua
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

```lua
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

During combat, the target controller holds its current opponent until a sensed hostile of higher hostility priority appears, or an equally hostile opponent closes more than `128` units nearer while confirmed in sight. When `native_search = true` (enabled by default whenever you use `combat_think` without overriding `think`), losing line of sight hands search behavior back to DOOM 2016's native search routines and reclaims script control as soon as a hostile is reacquired.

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

If your demon adds local presentation that must run on every player's screen, place those listeners inside a `client` subtable on the class spec. Client callbacks use ordinary presentation hooks (`client.bind`, `spawn`, `think`, `damage`, `death`, `frame`) without requesting server movement authority:

```lua scripts/summoner_lord.lua
SummonerLord:extend({
  client = {
    bind = function(def)
      -- Runs once on clients to register local HUD or net message listeners
    end,
    spawn = function(actor)
      -- Runs on clients when the replicated actor enters the world
    end,
  },
}):bind("summoner_lord")
```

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
