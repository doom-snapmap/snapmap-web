---
layout: guide
current: player-guide
title: Guide to Snapmap+
description: Installing Snapmap+, playing modded DOOM (2016) SnapMap levels, subscribing on the Mod Workshop, and building maps with Snapmap+ Studio.
---

# Guide to Snapmap+

## What is Snapmap+

Snapmap+ is a PC companion tool and modding runtime for **DOOM (2016) SnapMap** on Steam (build `13954591`). It wakes up only when DOOM enters SnapMap (`+com_gameType 1`), so you can leave it installed permanently while playing Campaign or Multiplayer without affecting them.

DOOM 2016 ships two executables, `DOOMx64vk.exe` (Vulkan) and `DOOMx64.exe` (OpenGL), and restarts into the other one whenever `r_renderAPI` changes. Snapmap+ attaches automatically to whichever renderer is running, with nothing to pick or configure.

<div class="guide-cards">
  <div class="guide-card">
    <h4>For Players</h4>
    <p>Jump straight into modded community maps and 4-player co-op lobbies. Snapmap+ fetches the exact modded demons, weapons, props, and arenas a map needs automatically when you press Play, and lets you subscribe to packs on the Mod Workshop.</p>
  </div>
  <div class="guide-card">
    <h4>For Map Authors</h4>
    <p>Build with resized Grid Rooms, walkable AI Navigation on Blocking Boxes, Player Skin and Player HUD logic nodes, Campaign props, a visual Timeline graph, 3D Prefabs, and full entity declaration editing inside the 5-tab Snapmap+ Studio window.</p>
  </div>
</div>

<figure class="guide-shot">
  <img src="/images/snapmap-window-and-doom.png" alt="DOOM SnapMap editor running beside the 5-tab Snapmap+ Studio window" loading="lazy">
  <figcaption>The Snapmap+ Studio companion window running beside DOOM's SnapMap editor in Borderless mode.</figcaption>
</figure>

### What Plays Everywhere vs. What Needs Snapmap+

Many edits you make with Snapmap+ write ordinary SnapMap entity data that works on unmodified PCs, Xbox, and PlayStation. Features that supply new runtime code, custom navigation, resized room geometry, or modded assets require Snapmap+ on every PC in the match.

| Feature Used in Map | Plays in Vanilla & Console SnapMap? | Adds `mods` Tag & Notice on Publish? |
|---|---|---|
| Raw declaration edits on stock SnapMap assets, reclassing to stock SnapMap classes, `*Custom` > **Lift** or **Timeline**, **Placing Objects Anywhere**, **Blueprint Camera Zoom**, `SnapMap`-source assets, and **224 Cross-Platform Textures** | **Yes (PC, Xbox, PlayStation)** | **No** |
| **Unlock View Distance** (`200,000` units + Object Mode Default-room fog clear) | **Yes** (vanilla DOOM ignores the extra Snapmap+ block and loads at stock view distance) | **No** |
| **Editor-only mods** (local editor UI or property-sheet tweaks) | **Yes** (never saved into maps) | **No** |
| `*Custom` > **Player Skin** (`Default Armor`, `Bare Hands`, `Praetor Suit`, or mod skins) and **Player HUD** (themes, crosshairs, or fonts) | **No (Requires Snapmap+ on PC)** | **Yes** |
| **Resizing Grid Rooms** (any non-default X, Y, or Z size) | **No (Requires Snapmap+ on PC)** | **Yes** |
| **Unlock Map Bounds** (`+/-32,671` units, `+/-52` floors) | **Requires Snapmap+ if any module sits past `+/-16,000`** (vanilla rejects out-of-bounds rooms on load) | Checked in **Map > Installed Mods** |
| **AI Navigation on Blocking Boxes** | **Requires Snapmap+ for custom box routes** (unmodified local loads fall back to stock room floors) | **Yes** |
| **Campaign-only stock assets** (`Campaign` badge in **Assets** or placed via `sh_target_any`) | **No (Requires Snapmap+ on PC)**; zero mod download because files read straight from each player's DOOM install | **Yes** |
| **Maps using a mod** (a placed item, selected skin or HUD, custom room, applied gameplay rule, or World Explorer piece in `Extracted Assets`) | **No (Requires Snapmap+ on PC)**. Players download the map's content automatically. | **Yes** |

<div class="guide-callout is-tip">
  <p><strong>Check your map anytime:</strong> Open <strong>Map &gt; Installed Mods</strong> in the Studio menu bar and look at the <strong>Who can play it</strong> card to see whether your open map still plays in vanilla SnapMap or requires Snapmap+.</p>
</div>

---

## Installing Snapmap+

Snapmap+ works directly with your current Steam install of DOOM (2016). You don't need to downgrade your game, download old Steam depots, or set launch flags.

1. Download **`snapmap-plus.exe`** from the [Snapmap+ home page](/) (or GitHub Releases).
2. **Close DOOM completely** if it is running so its files aren't locked.
3. **Double-click `snapmap-plus.exe`** and press <kbd>Enter</kbd> to confirm.

The installer locates DOOM across your Steam libraries, makes sure the Microsoft Edge WebView2 runtime is installed, registers `snapmapplus://` links for one-click Workshop subscriptions from your browser, and places two files in your DOOM folder: `XINPUT1_4.dll` and `snapmap-plus\snapmap-plus-ui-13954591.dll`.

<div class="guide-callout is-note">
  <p><strong>Code signing and SmartScreen:</strong> <code>snapmap-plus.exe</code> and both DLLs are Authenticode signed via Microsoft Artifact Signing and built from source on GitHub Actions. If Windows SmartScreen prompts on a freshly published release while download reputation settles, click <strong>More info</strong> to confirm the publisher signature, then choose <strong>Run anyway</strong>.</p>
</div>

### Updating, Migrating & Managing Your Install

Double-clicking `snapmap-plus.exe` again later handles updates and maintenance from one interactive window without needing a terminal:

- **Automatic self-update:** If a newer release exists, `snapmap-plus.exe` updates itself first, relaunches, and lets you press <kbd>Enter</kbd> to update your DOOM folder in one step.
- **Interactive commands:** At the `snapmap-plus>` prompt (or from PowerShell / Command Prompt), you can run `update`, `changelog`, `status`, `migrate`, `convert`, `uninstall`, or `help`. Pass `--doom "C:\path\to\DOOM"` if your game lives outside Steam's library list, or pass `--beta` to opt into pre-release builds once a stable release is out.
- **Converting older exports:** Drag and drop an older `.json` or `.zip` map or prefab export straight onto `snapmap-plus.exe` (or run `snapmap-plus convert "<file>"`) to bring it up to the current format.
- **Upgrading from original SnapHak or pre-1.0 Snapmap+:** The installer removes legacy SnapHak DLLs from `<DOOM>\` and asks before migrating your data. Once confirmed, it backs up untouched originals into `%LOCALAPPDATA%\snapmap-plus\backups\pre-1.0\<timestamp>\`, checks `%LOCALAPPDATA%\open-snaphak` and `%USERPROFILE%\snaphak`, packs earlier `overrides` and `strings` into `mods\my-overrides\`, moves `rawmap.json` into `rawmaps\`, folds `pinned.json` favorites into `config.json`, and writes converted copies of older modded native saves to `rawmaps\Updated saves\`.
- **Uninstalling:** Run `snapmap-plus uninstall` to restore your DOOM directory to pure vanilla (putting back any third-party proxy DLL it backed up). Your personal data folder is left untouched.

All of your settings, mods, prefabs, and backups live together under **`%LOCALAPPDATA%\snapmap-plus\`**:

| Path | What lives there |
|---|---|
| `config.json` | Your Studio theme, selection sync mode, pinned **Assets** favorites, and remembered folder paths. |
| `mods\` | Local mod folders you installed or built yourself (plus `snapmap-plus.json` subscription and claim records). |
| `workshop\` | Mods you subscribed to on the Mod Workshop (`workshop\<id>\`), updated automatically when you click **Update**. |
| `prefabs\` | Your saved Object and Module prefabs, organized in folders. |
| `rawmaps\` | Default `rawmap.json` / `rawmap.zip` exports and `Updated saves\` from pre-1.0 migrations. |
| `publishing\` | This PC's cryptographic publishing identity (back it up to a `.snapmap-plus-key` file in **Settings**). |
| `cache\` | Downloaded mod units from community maps you played (`cache\content\`), engine-ready served files, and the WebView2 profile. |
| `backups\` | Pre-1.0 migration backups (`backups\pre-1.0\`) and any replaced third-party DLL backup (`backups\installer\`). |

---

## Playing Modded Maps & Using the Workshop

If you installed Snapmap+ just to play custom levels with friends or grab new demons and props for the editor, you don't need to touch a single configuration file.

### Playing a Modded Map

Published maps that require Snapmap+ carry the **`mods`** search tag in DOOM's browser and start their description with `Needs Snapmap+: snapmapplus.com`.

Press **Play** on any modded map and Snapmap+ downloads the exact files the map's author published automatically in the background. DOOM's loading line shows the progress (`Getting this map's mod content...`), and the match starts as soon as the files arrive. In a co-op lobby, everyone stays in the lobby while missing files download, and the host's match begins once all players have the content.

The map brings the version its author published. Snapmap+ keeps those files in `cache\content\`, separate from your editor library. Playing a map won't install its weapons in your Toybox. To build with those weapons, subscribe to the pack in the Workshop.

<figure class="guide-shot">
  <img src="/images/mods-spider-mastermind.jpg" alt="Fighting a modded Spider Mastermind boss inside a SnapMap arena during Play" loading="lazy">
  <figcaption>A modded Spider Mastermind boss arena running in SnapMap Play after an automatic background unit download.</figcaption>
</figure>

<div class="guide-callout is-tip">
  <p><strong>Cache and script controls:</strong> When you open the SnapMap editor, Studio's <strong>Settings &gt; Mods</strong> page lets you click <strong>Clear cache</strong> anytime to free disk space from online maps you played (while keeping files needed by your saved maps and prefabs). That same page also holds <strong>Play maps whose mods include scripts</strong>, which is on by default.</p>
</div>

### Using the Workshop

Subscribing to a mod on the Workshop adds its demons, weapons, props, or modules directly to your own SnapMap editor Toybox. You can subscribe either from your web browser or inside Studio:

<div class="guide-cards">
  <div class="guide-card">
    <h4>On the Website (<code>/workshop</code>)</h4>
    <p>Visit <a href="/workshop">snapmapplus.com/workshop</a> to browse packs without launching DOOM. Use the search bar (matching mod name, description, author, and tags), the tag <strong>Filter</strong> dropdown (with active checkmarks and <strong>All tags</strong> reset), and sort by <strong>Recently updated</strong>, <strong>Most rated</strong>, <strong>Most subscribed</strong>, <strong>Most discussed</strong>, or <strong>Newest</strong> (plus <strong>Best match</strong> when searching).</p>
    <p>Open any listing to step through its 16:9 screenshot carousel or click the main image (or press <kbd>Enter</kbd>) for the full-screen lightbox viewer, leave an upvote rating, join threaded comments and replies, and click <strong>Subscribe in Snapmap+</strong> (or sign in so subscriptions sync across every PC you link).</p>
  </div>
  <div class="guide-card">
    <h4>Inside Studio (<code>Mods &gt; Workshop</code>)</h4>
    <p>Open any map in the SnapMap editor, switch to the <strong>Mods</strong> tab in Studio, and click the package-shaped <strong>Workshop</strong> icon in the panel header to browse, subscribe, and update in place. Subscribed packs also appear directly in the <strong>Workshop mods</strong> section below <strong>Your mods</strong>.</p>
  </div>
</div>

<figure class="guide-shot">
  <img src="/images/mods-workshop-modal-dark.png" alt="The Mod Workshop window in Snapmap+ Studio showing Browse, Subscribed, and This PC tabs" loading="lazy">
  <figcaption>The in-app <strong>Workshop</strong> window opened from the <strong>Mods</strong> tab header.</figcaption>
</figure>

Inside the **Workshop** window, three tabs handle everything:

- **Browse:** Search by keyword or filter by category tags, click any mod card to view all tags and step through its 16:9 screenshot gallery with <kbd>Left</kbd> and <kbd>Right</kbd>, and click **Subscribe**. New subscriptions download automatically into `workshop\<id>\`.
- **Subscribed:** Snapmap+ checks for updates in the background and places a blue dot on the Workshop button when a new release is out. Click **Update** whenever you're ready to grab changed files (if you are currently in Play or a lobby, the swap waits safely until you return to the editor or menus). Open the **`...`** (**More**) menu on a row to **Make my own copy** or **Unsubscribe...**, and check **Your published maps** at the bottom to see if any map you published still pins an older release.
- **This PC:** Click **Link this PC** to generate an 8-character code for [snapmapplus.com/link](/link). Linking connects your desktop install to your web account so browser subscriptions follow you automatically.

If you also have a local folder for that pack, **Local copy in mods** tells you which copy takes priority. In **Mods**, select the pack under **YOUR MODS** or **WORKSHOP MODS** and check **Enabled**. That makes its content available while you build. You choose what goes into a map [by placing or selecting it](#building-sharing-maps-with-mods).

To make your own pack, start with [a crate you can place](/guides/modding#level-1-walkthrough-building-a-simple-props-mod).

---

## Opening Snapmap+ & the Studio Window

Open any map in DOOM's SnapMap editor and the **Snapmap+ Studio** window opens automatically beside the game. Use <kbd>Alt</kbd>+<kbd>Tab</kbd> (or place it on a second monitor) to work in it. Studio hides itself whenever you enter Play, menus, or lobbies so it stays out of your way during combat, and closes automatically when you leave the SnapMap editor.

<div class="guide-callout is-warn">
  <p><strong>Use Windowed or Borderless display mode:</strong> Set DOOM's video display mode to <strong>Windowed</strong> or <strong>Borderless</strong> before switching to Studio. <kbd>Alt</kbd>+<kbd>Tab</kbd>bing out of exclusive <strong>Fullscreen</strong> DOOM can crash the game.</p>
</div>

<figure class="guide-shot">
  <img src="/images/window-tour-dark.png" alt="Snapmap+ Studio window showing the File, Map, and Settings menu bar, the five main tabs, and the Settings modal" loading="lazy">
  <figcaption>The Studio menu bar (<strong>File</strong>, <strong>Map</strong>, <strong>Settings</strong>), the five workspace tabs, and the searchable <strong>Settings</strong> dialog.</figcaption>
</figure>

### Menus & Settings

The top menu bar stays accessible from every tab, alongside **Minimize** and **Maximize / Restore** on the right:

- **File:** **Load Rawmap...**, **Save Rawmap**, and **Save Rawmap As...** for JSON and `.zip` map backups (see [Rawmaps](#rawmaps)).
- **Map:** **Bake Navmesh** (hovering shows whether your custom AI navigation is up to date or stale) and **Installed Mods (N)** (opens the active map's mod summary, conflict choices, and player compatibility window).
- **Settings:** Opens a searchable two-column preferences dialog (**Filter settings...** narrows all categories at once; **Reset defaults**, **Revert**, and **Apply** sit at the bottom):
  1. **Editor:** Switch **Appearance** between **Light** and **Dark** (applied before the window first paints so dark mode never flashes white on startup) and toggle **Navigation** preferences (**Custom navigation**, **Navigation preview**, **Keep navigation on save**).
  2. **Map:** Per-map toggles for **Unlock View Distance** and **Unlock Map Bounds**, plus any map settings declared by mods active in the open map.
  3. **Mods:** Toggle **Play maps whose mods include scripts**, open your **Mods folder** in Explorer (**Open folder**), or sweep unpinned downloaded map files from **Map content cache** (**Clear cache**).
  4. **Workshop & Publishing:** View **This PC** link status (**Link this PC...**) and manage your **Publishing key** (**Save backup...** and **Restore...** for your `.snapmap-plus-key` ownership file).
  5. **Rawmaps:** View your active rawmap save path, **Choose Path...**, or click **Reset to Default**.

Preferences save to `%LOCALAPPDATA%\snapmap-plus\config.json` and carry across updates and reinstalls. Deleting `config.json` resets preferences cleanly on next launch; if the file is ever damaged, Snapmap+ saves a `.corrupt.json` backup and restores defaults automatically.

### Tabs & Status Bar

Studio organizes your map workspace into five tabs from left to right: **Assets**, **Entities** (the default startup tab), **Timelines**, **Prefabs**, and **Mods**. Drag any vertical splitter between panes to resize it, or double-click the splitter to snap back to its default width.

<figure class="guide-shot">
  <img src="/images/status-bar-dark.png" alt="Snapmap+ Studio status bar showing connection status, Selected count, X Y Z camera coordinates, Lock position, and help button" loading="lazy">
  <figcaption>The bottom status bar tracks connection status, selection count, live editable camera coordinates, and the <strong>?</strong> feedback button.</figcaption>
</figure>

Along the bottom edge, the status bar stays live across every tab:

- **Connection dot & version:** A green dot beside `Snapmap+ <version>` confirms Studio is connected to the live editor.
- **Selected:** Shows how many entities are currently selected.
- **X / Y / Z & Lock position:** Displays your editor camera's live world coordinates. Type a number into **X**, **Y**, or **Z** and press <kbd>Enter</kbd> to teleport your editor camera straight to that spot (even without locking first), or check **Lock position** to pin the camera in place.
- **`?` (Send feedback):** Opens the built-in bug report and feature suggestion dialog without leaving DOOM.

---

## Built-In Capabilities Inside DOOM's Editor

Several Snapmap+ improvements work directly inside DOOM's own SnapMap menus and 3D viewport without switching to the Studio window. Beyond the building tools below, Snapmap+ also enables <kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>V</kbd> clipboard copy-paste inside DOOM's own text and number property fields (including multiline datapad messages) and removes startup resource-preload waits so DOOM reaches the SnapMap hub in roughly 20 seconds.

### Placing Objects Anywhere

<div class="guide-compat-row">
  <span class="guide-compat is-vanilla">Plays in vanilla &amp; console SnapMap</span>
</div>

In stock SnapMap, demons, player starts, encounter spawners, AI path and combat points, item hints, and pickups turn red and refuse placement unless they touch a floor. With Snapmap+ active, they stay green in open air so you can place or move them anywhere inside a room in Object Mode.

Pressing <kbd>Z</kbd> (**Drop to Floor**) still drops a held object straight down to the surface below, and normal overlap and inside-module bounds checks still apply. Because the map file only stores each object's coordinates, maps with mid-air placements open normally on vanilla PCs and consoles (in Play, a floating player start spawns the player on the floor beneath it, and floating demons drop to the floor once active).

### The *Custom Toybox Tab: Player Skin & Player HUD

Open Object Mode's **Create** menu and you'll find a **`*Custom`** category first in the list, served directly from memory:

- **Lift** (`Plays in vanilla & console SnapMap`): A ready-to-use vertical `idMover` platform.
- **Timeline** (`Plays in vanilla & console SnapMap`): A scriptable timeline entity ready to wire and open in the [Timelines tab](#the-timelines-tab).
- **Player Skin** (`Set Player Cosmetics`; `Requires Snapmap+ on PC`): A logic node that swaps first-person weapon hands and third-person armor on one player or the whole lobby.
- **Player HUD** (`custom/player_hud`; `Requires Snapmap+ on PC`): A logic node that switches the HUD theme, crosshair, and HUD font on one player or the whole lobby.
- **Unknown** (`Plays in vanilla & console SnapMap` when reclassed to a stock class): A blank `snapmaps/unknown` entity drawn as an editor-only wireframe box until you assign a model or [reclass it](#reclassing-targets-sh_target_any).

<figure class="guide-shot">
  <img src="/images/custom-palette-tab.jpg" alt="DOOM's Object Mode Create menu showing the *Custom Toybox tab with Unknown, Lift, Timeline, and Player Skin" loading="lazy">
  <figcaption>The built-in <strong>*Custom</strong> Toybox tab in DOOM's Create menu: <strong>Unknown</strong>, <strong>Lift</strong>, <strong>Timeline</strong>, and <strong>Player Skin</strong>.</figcaption>
</figure>

#### Using the Player Skin Node

<div class="guide-compat-row">
  <span class="guide-compat is-plus">Requires Snapmap+ on PC</span>
</div>

Drop a **Player Skin** (`Set Player Cosmetics`) node from **`*Custom`** and open its properties in DOOM (or in Studio's **Entities > Properties** subtab):

- **Skin** includes **Default Armor**, **Bare Hands**, the campaign **Praetor Suit** and outfits from enabled packs. Choosing a mod outfit on this node adds that skin and its dependencies to the map. Other skins in the pack stay in your library.
- **Apply On Spawn:** Applies the selected skin automatically when players spawn and on every respawn without wiring an input signal (if several nodes have **Apply On Spawn** enabled, the last node in map order wins). Leave **Apply On Spawn** off when you only want the skin to trigger from logic signals.

Each skin swap updates first-person weapon hands and third-person bodies together across Glory Kills, chainsaw syncs, custom cameras, and co-op teammate views, while hiding the local player's own helmet during first-person sync animations so the camera never clips inside the visor.

<figure class="guide-shot">
  <img src="/images/player-skin-ingame.jpg" alt="In-game Player Skin logic node properties and inputs inside DOOM's SnapMap editor" loading="lazy">
  <figcaption>Configuring a <strong>Player Skin</strong> node's <strong>Skin</strong>, <strong>Apply On Spawn</strong>, and logic wires directly inside DOOM.</figcaption>
</figure>

<div class="guide-cards">
  <div class="guide-card">
    <h4><code>Apply</code> (Activator-Scoped Input)</h4>
    <p>Changes only the single activating player and ignores signals with no player activator (such as timers or props). Wire triggers, switches, or a <strong>For Each Player</strong> iterator into <strong>Apply</strong> in co-op when you want to target specific players or assign different outfits per player.</p>
  </div>
  <div class="guide-card">
    <h4><code>Apply to All Players</code> (Map-Wide Input)</h4>
    <p>Applies the chosen skin to every player in the match, including when driven by signals without a player activator such as <strong>On Map Started</strong> or a timer.</p>
  </div>
  <div class="guide-card">
    <h4><code>Reset to Default</code> (Activator-Scoped Input)</h4>
    <p>Restores stock <strong>Default Armor</strong> on the activating player (ignoring signals without a player activator).</p>
  </div>
  <div class="guide-card">
    <h4><code>On Applied</code> (Output)</h4>
    <p>Fires only when the skin change succeeds and forwards the activating player to the next node in your wire chain.</p>
  </div>
</div>

<div class="guide-callout is-tip">
  <p><strong>Mid-mission Praetor suit-up:</strong> Place one <strong>Player Skin</strong> node set to <strong>Bare Hands</strong> with <strong>Apply On Spawn</strong> turned on, then wire an armor pedestal trigger's <strong>On Used</strong> output into a second <strong>Player Skin</strong> node set to <strong>Praetor Suit</strong> &gt; <strong>Apply</strong>.</p>
</div>

#### Using the Player HUD Node

<div class="guide-compat-row">
  <span class="guide-compat is-plus">Requires Snapmap+ on PC</span>
</div>

Drop a **Player HUD** (`custom/player_hud`) node from **`*Custom`** and open its properties in DOOM (or in Studio's **Entities > Properties** subtab):

- **HUD Theme:** Pick **Default (DOOM 2016)** to keep DOOM 2016's curved 3D Praetor visor (automatically adapting custom weapons into the native 3D visor readout), **Minimal** for compact bottom-left health/armor and bottom-right ammo numbers while keeping objectives and the weapon wheel, **Hidden** to clear the 2D HUD during cinematic sequences, or any mod-supplied theme (such as **DOOM 3 UAC Visor**).
- **Crosshair:** Choose **Default** (uses the active weapon's or theme's sight), **Hidden**, one of four built-in vector sights (**Dot**, **Cross**, **Circle**, **Chevron**), or any mod-supplied crosshair material.
- **HUD Font:** Choose **Default**, any of DOOM 2016's **10 resident SnapMap fonts** (`TT Supermolot`, `TT Supermolot Bold`, `TT Supermolot Light`, `TT Supermolot Thin`, `TT Supermolot Thin Mono`, `Eurostile Condensed`, `Square 721 Condensed`, `Square 721 Extended`, `Pragmatica Book`, `Venacti`), or any custom font packaged by an installed mod.
- **Apply On Spawn:** Applies the chosen theme, crosshair, and font automatically on spawn and every respawn without wiring an input signal.

A **Player HUD** node brings the selected theme, crosshair and font into the map along with their scripts and assets. For example, picking a crosshair from a weapon pack leaves the pack's unused weapons out of the download. **World Text** stays in the level's 3D space when you switch HUDs.

**Player HUD** exposes the same four co-op-aware pins as **Player Skin**: activator-scoped **`Apply`** and **`Reset to Default`**, map-wide **`Apply to All Players`**, and activator-forwarding **`On Applied`**. Use **`Apply to All Players`** (or **Apply On Spawn**) to style the whole lobby, or wire a trigger or terminal into **`Apply`** to switch a single player's visor mid-mission. To author your own HUD themes, crosshairs, or fonts, see [Weapons, Skins & HUDs](/guides/modding/weapons-and-skins).

### Resizing Grid Rooms

<div class="guide-compat-row">
  <span class="guide-compat is-plus">Requires Snapmap+ on PC</span>
</div>

Highlight any **Classic Grid Room** or **Modern Grid Room** in Blueprint or Object Mode and press <kbd>X</kbd> to open **Module Properties**, where **Grid Room Size** exposes independent X, Y, and Z dimensions (you can also run `sh_gridsize <x> <y> <z>` in the console).

| Grid Room Type | Default X / Y / Z | Minimum X / Y / Z | Maximum X / Y / Z |
|---|---|---|---|
| **Classic Grid Room** | `2560 / 2560 / 2048` | `416 / 416 / 304` | Up to world bounds (`+/-16,000` native, `+/-32,671` unlocked) and neighboring rooms |
| **Modern Grid Room** | `5120 / 5120 / 3392` | `864 / 272 / 432` | Up to world bounds (`+/-16,000` native, `+/-32,671` unlocked) and neighboring rooms |

Resizing a room keeps everything around it coherent:

- **Doors, branches & lighting:** Doorways keep their standard frame size, connected room branches shift automatically to stay joined, and built-in fill lights, ceiling lights, light probes, and flying-demon volumes scale proportionally across the room without altering brightness or color. Placed objects keep their room-local positions (check props near walls after shrinking a room).
- **Giant rooms & tall ceilings:** DOOM normally hangs on load past 8,192 world-area culling cells (`512 x 512` units). Snapmap+ counts areas before Play and steps oversized maps up to the smallest coarser cell size (`1024`, `2048`, and so on) that fits, warning you in the editor (`Map Too Large`) if a room exceeds even the coarsest grid. Pressing <kbd>Tab</kbd> from Blueprint also traces across the full `66,048`-unit map height so you land cleanly on the floor of tall rooms instead of getting stuck near the roof.
- **Clear clamp feedback:** If a connected neighbor or world bound stops an axis from growing further, the panel applies the largest size that fits and shows a toast naming the axis, the limiting module, and the coordinate it hit.

To return a map with resized rooms to vanilla compatibility, restore every Grid Room to its default dimensions, remove any other Snapmap+-only features, and save the map.

### Map Bounds and Blueprint Zoom

Snapmap+ adds a third category tab, **SNAPMAP+ MOD SETTINGS**, to DOOM's **Settings > Properties** screen (click the third diamond at the top or press <kbd>Q</kbd> / <kbd>E</kbd>; the same toggles also appear in Studio under **Settings > Map**). Choose **Apply**, then save your map to keep changes.

<figure class="guide-shot">
  <img src="/images/ingame-mod-settings.jpg" alt="DOOM's Settings > Properties panel open to the SNAPMAP+ MOD SETTINGS tab showing Unlock View Distance and Unlock Map Bounds" loading="lazy">
  <figcaption>Per-map toggles on DOOM's <strong>Settings &gt; Properties &gt; SNAPMAP+ MOD SETTINGS</strong> tab.</figcaption>
</figure>

- **Unlock Map Bounds** (`Requires Snapmap+ on PC` when modules sit past `+/-16,000`): Expands the buildable map cube from `+/-16,000` units to **`+/-32,671` game units** (the engine's signed 16-bit collision and navigation ceiling) and scales Blueprint floors from `+/-25` to **`+/-52`**. The setting is stored inside the map's `"snapmap-plus"` data section rather than a Toybox variable. Unmodified DOOM rechecks room bounds against `16,000` on load, so players need Snapmap+ whenever any module extends into the wider space.
- **Blueprint Camera Zoom** (`Plays in vanilla & console SnapMap`): Raises Blueprint's zoom-out ceiling by `2.75x` on every map (`44,000` units above native maps, `~90,000` with unlocked bounds), enlarges the editor's fog-free box so the overview never turns blue, and extends module hover/pick range so you can see and grab modules across the entire grid. This is a local editor convenience and writes nothing to your map.

### Unlock View Distance

<div class="guide-compat-row">
  <span class="guide-compat is-vanilla">Plays in vanilla &amp; console SnapMap</span>
</div>

Toggle **Unlock View Distance** on **SNAPMAP+ MOD SETTINGS** (or Studio **Settings > Map**), click **Apply**, and save your map:

- **Off (default):** Uses DOOM's unmodified far-clip distances (`8,192` units in Play on a Default room, `60,000` in the editor darkening past `32,000`, or each Environment FX's own clip distance).
- **On:** Pushes the far clip plane to **`200,000` game units** (the highest value the engine accepts) across Object Mode, Blueprint, and Play on both Vulkan and OpenGL. In Object Mode, it also clears the **Default** room's built-in distance fog so far walls stay crisp while you build.

Turning **Unlock View Distance** on never strips your map's atmosphere: authored Environment FX fog, lighting, color grading, and **Set Environment** / **Player Set Environment** logic nodes all work exactly as DOOM draws them in previews and Play. Because the toggle lives in the map's `"snapmap-plus"` section (and disappears completely when turned back off), vanilla and console players can still load the map normally at stock view distance.

### AI Navigation on Blocking Boxes

<div class="guide-compat-row">
  <span class="guide-compat is-plus">Requires Snapmap+ on PC</span>
</div>

Tick both **AI Navigation** and **Block Demons** on any Blocking Box (including default-sized boxes, rotated ramps and slopes, staircases, and overhanging bridges) to turn its exposed top or sloped faces into real demon pathfinding surfaces. For walls or barricades demons should route around rather than climb onto, keep **Block Demons** on and leave **AI Navigation** off.

<figure class="guide-shot">
  <img src="/images/ingame-navmesh-preview.jpg" alt="Green AI Navigation preview mesh drawn across stacked and rotated Blocking Boxes inside DOOM's SnapMap editor" loading="lazy">
  <figcaption>Custom <strong>AI Navigation</strong> baked across rotated ramps and platforms, previewed in green inside Object Mode.</figcaption>
</figure>

- **Baking & automatic caching:** Trigger a bake anytime from DOOM's Start menu with **Build Navmesh** (right between **Save As** and **Play**) or from Studio via **Map > Bake Navmesh**. Snapmap+ bakes all three demon hull classes (`monster48`, `monster96`, `monster128`), cuts room floors around low boxes, places climb links roughly every 192 units along open edges, and updates the faint green placement grid when you hold a demon so you can see that demon's true clearance. Entering Play automatically re-bakes only the rooms whose boxes changed and reuses cached bakes for untouched rooms.
- **Reading the preview overlay:** **Green** outlines show walkable `monster48` surfaces (keep wider landings and corners for large `monster96` and `monster128` demons like Hell Knights, Mancubi, or Barons). **Amber** marks boxes that shed extra jump links or were left out to stay inside engine per-room route limits, and **red** marks an area conflict.
- **Controls & diagnostics:** Toggle **Custom navigation**, **Navigation preview**, and **Keep navigation on save** in **Settings > Editor > Navigation**, or run `sh_navmesh` in the console (<kbd>~</kbd>) to see per-room demon counts and why a shaded staircase face skipped a floor climb (`blocked` by an overhang or `inside` another step).

---

## The Assets Tab & 3D World Explorer

### Browsing & Filtering DOOM's Archives

The **Assets** tab gives you a fast two-pane browser over every resource inside your installed DOOM archives, pairing a virtualized folder tree on the left with the interactive **Asset Workbench** and resizable **Inspector** drawer on the right. (To inspect files belonging to an installed mod rather than stock DOOM archives, use **Mods > Files**.)

<figure class="guide-shot">
  <img src="/images/assets-browser-overview-dark.png" alt="Snapmap+ Studio Assets tab showing the categorized archive tree, 3D Asset Workbench preview, and Inspector drawer" loading="lazy">
  <figcaption>The two-pane <strong>Assets</strong> tab: 45 archive categories and <strong>Favorites</strong> on the left, the live <strong>Asset Workbench</strong> in the center, and the <strong>Inspector</strong> drawer on the right.</figcaption>
</figure>

- **Favorites & 45 categories:** Click the star icon on any asset row or header to pin it to **Favorites** at the top of the tree. Below Favorites sit **21 top-level visual/audio categories** (Materials, Models, Modules, Sounds, FX, Particles, Brush models, Clip models, Images, Decal atlases, Lights, SWF / Flash, Animations, Environments, Skins, Ribbons, Flares, Electric bolts, Icons, Fonts, Videos) followed by **Gameplay & Logic** with **24 categories** (including **Entity defs**, **Editor defs**, Weapons, Projectiles, Perks, Encounters, and Gore).
- **Search & funnel filters:** Type in **Filter assets...** to search across open or loaded catalogs. Click the funnel icon to filter by archive source (**All**, **SnapMap**, or **Campaign**) or toggle **Cross-platform textures** (the 224 megatexture tiles verified to look identical on PC, Xbox, and PlayStation). When a single entity is selected, toggle **Matches selection** to show only categories and favorites that entity's class can accept.

<div class="guide-callout is-note">
  <p><strong>SnapMap vs. Campaign badges:</strong> Assets from <code>SnapMap</code> archives (and the 224 cross-platform textures) keep your map 100% vanilla-compatible. Assets badged <code>Campaign</code> require Snapmap+ on PC, though players download zero mod files because Snapmap+ reads them straight from each player's DOOM installation.</p>
</div>

### Previewing, Applying & Placing Assets

Selecting an asset mounts one of seven interactive Workbench stages decoded live from DOOM's megatextures, models, and Wwise banks:

<div class="guide-cards">
  <div class="guide-card">
    <h4>Materials, Images &amp; Decals</h4>
    <p>Inspect 2D tiles, 3D boxes/spheres, or your <strong>Selected Mesh</strong> across Lit and individual PBR channels. Apply via <strong>Custom Material</strong> (with automatic hotspot panel tiling on Blocking Volumes and <strong>Use hotspot tiling</strong>) or <strong>Virtual Mapping</strong> (<strong>Tile every</strong>, <strong>Bloom mask</strong>, UV drag), or place as an aspect-sized <strong>Blocking volume</strong> or <strong>Projected decal</strong>.</p>
  </div>
  <div class="guide-card">
    <h4>Models, Modules &amp; Brush/Clip</h4>
    <p>Orbit in 3D with <strong>Textured</strong>, <strong>Wireframe</strong>, <strong>Collision</strong>, <strong>Explode Pieces</strong>, and animation playback. Test skins or <strong>Try material...</strong> live before applying, toggle <strong>Center on cursor</strong> for off-origin pieces, or place whole <strong>Modules</strong> as <strong>Solid object</strong>, <strong>Geometry only</strong>, or <strong>Module (Blueprint)</strong>.</p>
  </div>
  <div class="guide-card">
    <h4>Sounds, Lights, FX &amp; Environments</h4>
    <p>Scrub audio waveforms or click <strong>Play in game</strong> (placing <strong>2D</strong>, <strong>3D</strong>, or <strong>Roomtone</strong> speakers); preview light projection cookies (<strong>Point light</strong> or <strong>Spotlight</strong>); orbit simulated <strong>FX</strong> and <strong>Particles</strong>; and compare <strong>Environments</strong> side by side in <strong>Corridor</strong> or <strong>Arena</strong> scenes.</p>
  </div>
  <div class="guide-card">
    <h4>Media &amp; Placeable Entity Defs</h4>
    <p>Preview <strong>Icons</strong>, <strong>Fonts</strong> (with a live type-tester), <strong>SWF / Flash</strong> timelines, and muted Bink <strong>Videos</strong>. Under <strong>Gameplay &amp; Logic &gt; Entity defs</strong>, pick any SnapMap or Campaign entity definition to drop it into your map with its 3D preview or write it into an entity's <strong>Inherits</strong> field.</p>
  </div>
</div>

At the bottom of the **Inspector** drawer, the primary action button adapts to your editor selection: **Apply to `<entity>`** writes the asset onto your selected entity immediately (or explains any class restriction right above the button), while **Place in map** puts a fresh entity carrying that asset straight onto your 3D cursor in Object Mode. The header **Export** menu extracts `.glb` (written at real-world meter scale, `0.01905` m/unit, for direct Blender editing), `.obj`, `.png` PBR channels, `.wav` audio, and `.decl` files for external modding; see the [Modding Guide](/guides/modding).

### Exploring Campaign Worlds (Explorer Mode)

<div class="guide-compat-row">
  <span class="guide-compat is-plus">Requires Snapmap+ on PC (saves extracted pieces into a local mod)</span>
</div>

Want a specific catwalk, rock formation, doorway, or prop cluster from DOOM's single-player campaign? Open **Assets > Brush models**, select any Campaign `*/_world.bmodel` level, and click **Explore** on the 3D toolbar to stream the whole campaign level in 3D and slice geometry straight into your SnapMap.

<figure class="guide-shot">
  <img src="/images/assets-world-explorer-dark.png" alt="World Explorer Mode in Snapmap+ Studio isolating a prop inside a DOOM Campaign level with the Inspect drawer open" loading="lazy">
  <figcaption>Flying through a Campaign <code>_world.bmodel</code> in <strong>Explorer Mode</strong>, selecting geometry, and clicking <strong>Place in map</strong>.</figcaption>
</figure>

<div class="guide-cards">
  <div class="guide-card">
    <h4>Orbit &amp; Fly Controls</h4>
    <ul>
      <li>World bmodels open in whole-level <strong>Orbit</strong> view first; press <kbd>Tab</kbd> (or click <strong>Fly</strong>, or click back into the viewport whenever flight is paused) to enter <strong>Fly</strong> mode, or press <kbd>Home</kbd> to reset view.</li>
      <li>In <strong>Orbit</strong>, double-click any surface (or aim and press <kbd>F</kbd>) to dive straight to it in <strong>Fly</strong>.</li>
      <li>In <strong>Fly</strong>, move with <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>, climb with <kbd>E</kbd> / <kbd>Space</kbd>, descend with <kbd>Q</kbd> / <kbd>C</kbd>, hold <kbd>Shift</kbd> to sprint or <kbd>Ctrl</kbd> / <kbd>Alt</kbd> to slow down, and roll the mouse wheel to adjust fly speed.</li>
    </ul>
  </div>
  <div class="guide-card">
    <h4>Picking &amp; Isolating Geometry</h4>
    <ul>
      <li>A plain <strong>Left-click</strong> selects an object, pauses flight, frees the arrow cursor, and opens the <strong>Inspect</strong> panel. Hovering the 3D viewport highlights its border in the accent color so you can click straight back inside to resume flying while keeping <strong>Inspect</strong> open.</li>
      <li>Hold <kbd>Shift</kbd>-click or <kbd>Ctrl</kbd>-click to multi-select (add or toggle) props—and <kbd>Alt</kbd>-click to remove pieces—without leaving flight, keeping <strong>Inspect</strong> open with live stats if it is already visible.</li>
      <li>Press <kbd>1</kbd> for <strong>Object</strong> (use <kbd>[</kbd> / <kbd>]</kbd> or <kbd>Alt</kbd>+Wheel to narrow or broaden), <kbd>2</kbd> for <strong>Surface</strong>, <kbd>3</kbd> for <strong>Triangle</strong>, <kbd>H</kbd> / <kbd>U</kbd> to hide or unhide, <kbd>I</kbd> to <strong>Isolate</strong> (with <strong>Pick a pivot</strong>), and <kbd>X</kbd> to toggle <strong>Inspect</strong>.</li>
    </ul>
  </div>
</div>

Once your piece looks right, check **Destination** in the **Inspect** panel (`Extracted Assets` by default, or any local mod folder), adjust **Pivot**, **Yaw**, **Scale**, and **Collision**, and click **Place in map** in the **Inspect** footer (just like every other **Assets** view). Snapmap+ saves the static mesh into that local mod and puts the prop right on your cursor in DOOM's Object Mode. (For **Create Toybox entry** and external `.glb` exports at real-world meter scale, `0.01905` m/unit, for direct Blender editing, see the [Modding Guide](/guides/modding).)

---

## The Entities Tab & Entity State Inspector

### Navigating & Syncing the Entity List

The **Entities** tab stays synced with your open map automatically, grouping every placed object under collapsible **Module** headers (plus **No Module** for map-wide logic and globals) so you never have to click a manual Refresh button.

<figure class="guide-shot">
  <img src="/images/entities-tab-dark.png" alt="Snapmap+ Studio Entities tab showing module-grouped entities, search filter, funnel menu, and selection sync toggles" loading="lazy">
  <figcaption>The <strong>Entities</strong> list grouped by room module, paired with <strong>Follow selection</strong> and <strong>Select in 3D</strong>.</figcaption>
</figure>

- **Filtering & hidden entities:** Type in **Filter entities...** to match IDs or display names. Click the funnel button to toggle **Show hidden**, which reveals room-internal and dev-layer entities in muted italic text (SnapMap's internal `snapmaps/filter/...` helper objects remain excluded so lists and pickers stay clean).
- **Two-way selection sync:** Check **Follow selection** so clicking an object in DOOM opens it immediately in Studio, or check **Select in 3D** (the opposite direction) so clicking one or multiple rows in Studio selects them natively in DOOM's 3D viewport for group moving or deleting. Clicking blank toolbar or list chrome outside the right-hand **Entity State** pane clears your selection in both Studio and DOOM.
- **Fly to & right-click actions:** Select one entity and click **Fly to** (or right-click and choose **Fly to entity**) to switch DOOM into Object Mode, release **Lock position** if checked, and place your camera directly in front of the object. Right-clicking one or more rows also offers **Copy ID**, **Add to SnapStack (stack 0)**, **Clear SnapStack (stack 0)**, and **Delete** (which runs DOOM's native <kbd>Ctrl</kbd>+<kbd>Z</kbd>-undoable deletion).

<div class="guide-callout is-note">
  <p><strong>Removing room-baked props:</strong> Props that ship baked inside a SnapMap module reset on reload if you edit or delete them directly. To hide or remove one permanently during Play, target it from a <code>targets</code> list or a <strong>Timeline</strong> on map start.</p>
</div>

### Entity State: Declaration, Properties & Description

Selecting an entity loads its **Entity State** inspector on the right, giving you header shortcuts and three dedicated views of the entity:

<figure class="guide-shot">
  <img src="/images/entity-state-panel-dark.png" alt="Entity State panel showing Apply asset..., Fly to, Revert, Save, ID/Inherits/Class name/Display name fields, and Declaration/Properties/Description subtabs" loading="lazy">
  <figcaption><strong>Entity State</strong> header controls, validated <strong>Inherits</strong> and <strong>Class name</strong> combos, and the <strong>Declaration | Properties | Description</strong> subtabs.</figcaption>
</figure>

- **Header buttons:** **Apply asset...** opens an independent **Apply asset** modal pre-filtered to compatible assets (**Matches selection** turned on) so you can swap materials, models, sounds, or entity defs without leaving **Entities**. Beside it sit **Fly to**, **Revert**, and **Save** (<kbd>Ctrl</kbd>+<kbd>S</kbd>).
- **Top identity fields:** Read-only **ID** with a Copy button, validated **Inherits** and scoped **Class name** combo dropdowns, and **Display name** (which bypasses DOOM's character limit and renames filters or logic nodes the stock UI locks).
- **Three subtabs:**
  1. **Declaration:** The full underlying entity text with syntax coloring, <kbd>Ctrl</kbd>+<kbd>Space</kbd> schema and asset-path autocomplete, persistent `//` and `/* */` comments stored per entity, natural numeric `item[0..N]` ordering, and a clickable problems bar (<kbd>F8</kbd> and <kbd>Shift</kbd>+<kbd>F8</kbd> step between warnings). Click the **Expand** icon beside the problem count to open a full-window declaration editor (<kbd>Esc</kbd> closes it).
  2. **Properties:** Clean typed controls for custom logic nodes, **Player Skin**, **Player HUD**, **Give Weapon**, weapon pickups, and scripted mod properties.
  3. **Description:** Built-in reference cards explaining custom logic pins, the active **Inherits** definition, and the **Class name**.

<figure class="guide-shot">
  <img src="/images/assets-modal-dark.png" alt="The Apply asset modal opened over the Entities tab, pre-filtered to assets matching the selected entity" loading="lazy">
  <figcaption>Clicking <strong>Apply asset...</strong> opens the Asset Workbench in a modal scoped straight to your selected entity.</figcaption>
</figure>

<figure class="guide-shot">
  <img src="/images/focus-mode-dark.png" alt="Expanded full-window Declaration editor with syntax highlighting and schema autocomplete" loading="lazy">
  <figcaption>Expanded <strong>Declaration</strong> view with syntax coloring, autocomplete, and live problem navigation.</figcaption>
</figure>

<div class="guide-callout is-tip">
  <p><strong>Immediate live 3D refresh:</strong> Clicking <strong>Save</strong> (<kbd>Ctrl</kbd>+<kbd>S</kbd>) updates models, <code>customMaterial</code> and Virtual Mapping (on any renderable entity, not just Blocking Volumes), scale, lights, FX, and selection boxes <strong>live in DOOM's 3D viewport</strong> as one <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo step. You still need to save the map itself from DOOM's Start menu before leaving the editor.</p>
</div>

#### Declaration Syntax Essentials

When editing raw text on the **Declaration** subtab, keep three engine rules in mind:

1. **Semicolons & quotes:** Every field ends with `;`, and text paths or IDs sit inside quotes (`model = "models/snapmaps/props/hell/monster_skull_01.lwo";`).
2. **Balanced braces inside `edit`:** Nested groups use `{ ... }` inside the outer `edit { ... }` block (`scale = { x = 2; y = 2; z = 2; }`). Unbalanced braces prevent the map from loading, and duplicate keys keep only the last copy.
3. **Accurate `num` counts on lists:** Array blocks list `num` alongside `item[0]` through `item[num - 1]`. Always update `num` when adding or removing items so extra entries aren't dropped and missing entries don't crash Play:

```decl entities/monster_skull.decl
renderModelInfo = {
    model = "models/snapmaps/props/hell/monster_skull_01.lwo";
    customMaterial = "textures/snapmaps/hotspots/ind_panels_steel";
    scale = {
        x = 1.5;
        y = 1.5;
        z = 1.5;
    }
}
```

### Reclassing, Targets & `sh_target_any`

Changing an entity's **Inherits** and **Class name** together transforms one object type into another (such as turning a prop or `*Custom > Unknown` into an `idMover`, `idParticleEmitter`, or `idTarget_Damage`):

1. Select a prop or a **`*Custom` > `Unknown`** placeholder (props carry no restrictive placement rules or leftover logic properties).
2. Pick your target **Inherits** definition (or `snapmaps/unknown` for engine classes without a dedicated SnapMap def), then pick a valid **Class name** from the scoped dropdown.
3. Click **Save** once **both** fields are set. Studio automatically clears stale defaults from the previous inherit while keeping properties you customized, and refuses mismatched pairs before they can fault the engine.

To fire engine entities that don't expose SnapMap logic pins (lights, FX, `idTarget_*` helpers, or Timelines), you can either list their IDs inside another entity's `targets` block (`targets = { num = 1; item[0] = "..."; }`) or use **`sh_target_any`**:

1. Press <kbd>~</kbd> to open the DOOM console and run `sh_target_any`.
2. While active, `sh_target_any` both reveals hidden and campaign placeable tiles in DOOM's Toybox palette and lets DOOM's native wire tool drag green logic lines straight from outputs like **On Map Started** or **On Entered** onto Timelines and bare engine entities.
3. Run `sh_target_any` again when finished to return wiring and the Toybox palette to normal.

<figure class="guide-shot">
  <img src="/images/sh-target-any.jpg" alt="Direct green logic wire drawn from On Map Started to a Timeline entity in DOOM using sh_target_any" loading="lazy">
  <figcaption>With <code>sh_target_any</code> toggled on, DOOM's wire tool connects standard logic outputs directly to a <strong>Timeline</strong>.</figcaption>
</figure>

---

## The Timelines Tab

<div class="guide-compat-row">
  <span class="guide-compat is-vanilla">Plays in vanilla &amp; console SnapMap</span>
</div>

A **Timeline** (`idTarget_Timeline`) orchestrates timed engine event calls across any number of entities from a single node, saving as 100% vanilla `componentTimeLine` data.

Click **`+`** (**Create New Timeline**) at the top of the **Timelines** list while in Object Mode to drop a fresh Timeline on your 3D cursor and open it immediately (or place **`*Custom` > `Timeline`** in DOOM). Giving a timeline a `Folder/Name` display name (such as `Arena/Wave 1`) groups it into collapsible folders that travel inside the map itself. Right-click blank list space for **New folder**, drag rows or right-click for **Move to folder...**, and **Rename** folders in place.

<div class="guide-callout is-warn">
  <p><strong>Deleting a Timeline folder deletes its timelines:</strong> Right-clicking a folder in the <strong>Timelines</strong> tab and choosing <strong>Delete</strong> removes every timeline entity inside that folder from your map (after confirmation). To ungroup timelines without deleting them, drag them onto the root list or choose <strong>Move to folder... &gt; Root list</strong>.</p>
</div>

<figure class="guide-shot">
  <img src="/images/timelines-tab-dark.png" alt="Snapmap+ Studio Timelines tab showing the visual node graph canvas and the contextual Inspector drawer" loading="lazy">
  <figcaption>The <strong>Timelines</strong> visual node graph: <strong>Timeline Root</strong> on the left, target entities in the middle, timed event calls on the right, and the <strong>Inspector</strong> drawer alongside.</figcaption>
</figure>

### Visual Node Graph & Inspector

Opening a timeline displays it on an interactive 20 px snap-grid canvas (**Timeline Root -> Target Entities -> Event Calls**) paired with the **Inspector** drawer:

- **Graph navigation & wiring:** Drag the background to pan, scroll the wheel to zoom, <kbd>Shift</kbd>+drag to marquee-select nodes, and use **Undo** (<kbd>Ctrl</kbd>+<kbd>Z</kbd>), **Redo** (<kbd>Ctrl</kbd>+<kbd>Y</kbd>), **Snap to Grid**, **Auto-Layout**, and **Fit View** on the toolbar. Drag from an entity's output port onto empty canvas to create a wired event call, drag ports to rewire or park **Unconnected** scratch nodes (Studio warns before saving if unconnected nodes would be left out), or right-click nodes to **Duplicate**. Click any `Immediate` / `<N> ms` badge on a card to edit its delay inline, and check the `#1`, `#2`... pills to read global firing order across the whole timeline.
- **Target Entity (`Runs on`):** Select a target entity card to pick its **Runs on** entity from the searchable dropdown, or select one object in DOOM's 3D view and click **Use current selection**. Avoid putting `player1` through `player8` in **Runs on**: timelines resolve targets once when the map loads, before players spawn. Pass player names inside an event call's entity parameters instead, which resolve when the event fires.
- **Event Calls & batch timing:** Select an event call card to set **Time (ms)**, search all 1,611 engine events, fill typed parameters (booleans, vectors, colors, and validated entity, declaration, enum, or animation dropdowns), and expand **What does this event do?** for built-in documentation. Select multiple event calls at once to **Set** an exact timestamp or **Shift** all selected calls forward or backward (`+ms` / `-ms`) together.

While a timeline has unsaved changes, its clock icon turns amber in the list. Click **Save** to commit your graph to the map (remembering to save the map in DOOM afterward), and trigger the timeline in-game via `targets` or `sh_target_any`.

---

## The Prefabs Tab

The **Prefabs** tab saves reusable assemblies of objects or multi-room layouts as JSON files under `%LOCALAPPDATA%\snapmap-plus\prefabs\`. Studio watches that folder live, so prefabs dropped into Explorer appear right away without restarting DOOM.

<div class="guide-cards">
  <div class="guide-card">
    <h4>Object Prefabs (Object Mode)</h4>
    <p>Select your entities in Object Mode, <strong>hover your 3D cursor over one of the selected objects</strong> (that hovered object becomes your placement anchor), and click <strong>+</strong> (<strong>Create from Selection</strong>).</p>
  </div>
  <div class="guide-card">
    <h4>Module Prefabs (Blueprint Mode)</h4>
    <p>Select one or more room modules in Blueprint Mode and click <strong>+</strong>. Studio saves the rooms together with every object inside them, door and cap slots, internal wires, and used map variables, badged <strong>Module</strong> in the list.</p>
  </div>
</div>

Filter your library with **Filter by name or tag...**, right-click blank list space to create a **New folder**, <kbd>Shift</kbd>+Click or <kbd>Ctrl</kbd>+Click rows to drag sets into folders, and press <kbd>Delete</kbd> to move selected prefabs safely to the Windows Recycle Bin.

<figure class="guide-shot">
  <img src="/images/prefabs-tab-dark.png" alt="Snapmap+ Studio Prefabs tab showing the folder tree, interactive 3D preview, and live 5-meter Limits forecast" loading="lazy">
  <figcaption>Inspecting a prefab's interactive 3D preview, role color legend, and live 5-meter <strong>Limits</strong> budget forecast before placing it.</figcaption>
</figure>

### 3D Preview, Limits Forecast & Sharing

Selecting any Object or Module prefab opens its **Prefab Details** card on the right:

- **Interactive 3D preview:** Drag to orbit, scroll to zoom, or double-click to frame. Click the key icon in the bottom-left corner to open the role color legend (**Modules**, **Solid**, **Blocking**, **AI Navigation**, **Interactable**, **Demons**, **Player**, **Logic / I/O**, **Triggers**). Module prefabs draw room shells see-through by default so interior objects and doorways read clearly; click the layers icon beside the key to toggle **Solid module walls**.
- **Live 5-meter `Limits` forecast:** Directly below the preview, Studio calculates exactly how much the prefab adds (**This prefab**) and where your open map's meters will land (**Map after**) across **NETWORK**, **OBJECTS**, **MEMORY**, **DEMONS**, and **DECALS** (blue below 75%, amber from 75%, red at 100% or higher), plus a collapsible 12-counter **Details** breakdown.
- **Placing (`Load / Place`):** In Object Mode, clicking **Load / Place** puts an Object prefab directly in your hand on the 3D cursor (<kbd>Space</kbd> places, <kbd>Esc</kbd> cancels; if you're already holding something or hovering an entity, Studio stages it for <kbd>Ctrl</kbd>+<kbd>V</kbd> and tells you why). Any **AI Navigation** boxes inside the prefab automatically trigger a navmesh update once dropped. In Blueprint Mode, **Load / Place** grabs Module prefabs under your cursor just like native Duplicate (<kbd>Q</kbd> / <kbd>E</kbd> rotate, <kbd>Space</kbd> drop as one undo step, <kbd>Esc</kbd> cancel).
- **Sharing (`Export` & `Import`):** Click **Export** to write a single `<name>.zip` containing the prefab and the exact mod unit slices it needs. Click **Import** (the download icon at the top of the Prefabs list) to add a `.zip` or `.json` prefab; any bundled mod slices go straight into `cache\content\` without cluttering your `mods\` folder.

---

## Building & Sharing Maps with Mods

<div class="guide-compat-row">
  <span class="guide-compat is-plus">Requires Snapmap+ on PC whenever a map uses a mod</span>
</div>

Mods expand SnapMap's Toybox and runtime with ported campaign and cross-game demons, custom weapons, new props, custom player skins, Wwise audio banks, Lua gameplay scripts, and full arena modules.

<figure class="guide-shot">
  <img src="/images/mods-toybox-demons.jpg" alt="DOOM's SnapMap Toybox displaying modded campaign boss tiles with a 3D placement preview" loading="lazy">
  <figcaption>Modded demon encounters appear directly inside DOOM's native Toybox with icons, descriptions, and 3D placement previews.</figcaption>
</figure>

### The Mods Tab (`Your mods` & `Workshop mods`)

Select a local pack under **YOUR MODS** or a subscription under **WORKSHOP MODS**. Both have the same **Enabled** switch. Turn it off to take that pack out of your SnapMap Editor while keeping its files and subscription. The setting stays on this PC. It leaves `mod.json` alone and keeps a Workshop download marked as unchanged.

If the open map or its undo history still uses the pack, Studio explains why it must stay enabled. To keep that map intact, close it and switch the pack off from a map that doesn't use it. To change the map itself, review **Map > Installed Mods** first. A disabled dependency can be enabled again when you reopen a map.

<figure class="guide-shot">
  <img src="/images/mods-tab-dark.png" alt="Snapmap+ Studio Mods tab showing YOUR MODS and WORKSHOP MODS lists on the left and Mod Details Overview and Toybox items on the right" loading="lazy">
  <figcaption>The <strong>Mods</strong> tab: <strong>Your mods</strong> and <strong>Workshop mods</strong> on the left, with <strong>In this map</strong> and the visual <strong>Toybox items</strong> grid under <strong>Mod Details</strong>.</figcaption>
</figure>

- **Left list & header actions:** The header carries the yellow **Needs attention** filter (shown whenever any mod has a warning or build error), **Workshop** (with its blue update dot), **Refresh** (rebuilds changed local folders and hot-reloads updates into the running editor), and **Install mods** (select one or multiple `.zip` archives or a mod folder's `mod.json` to copy and build into `mods\`). Below **Filter by name or folder...**, collapsible **Your mods** entries sit above the **Workshop mods** section, and clicking the folder path at the bottom opens `mods\` in Explorer.
- **Status glyphs:** A green check means ready, a map icon means active in the open map, a yellow warning triangle with dimmed italic text means the mod needs attention (hover for the plain-English reason), and a red icon marks a script that stopped during the last Play run.
- **Right `Mod Details` pane:** Local mods in **Your mods** offer **Open folder**, **Uninstall** (or **Remove folder**), and **Publish to the Workshop** — which turns into **Publish update** on mods you already published and disables itself automatically whenever your local files, name, description, tags, and screenshots already match the live release. Subscribed packs under **Workshop mods** offer **Open folder** and **Unsubscribe** directly, across three subtabs:
  1. **Overview:** Shows the live **In this map** card, a visual **Toybox items** thumbnail grid (select any tile for **Copy entity ID** or **View declaration**), and **Capabilities & technical details**.
  2. **Files:** Mirrors the mod folder with syntax-highlighted text previews, interactive Asset Workbench previews for models, textures, and sound banks, and an **Open in editor** button.
  3. **Console:** Appears on scripted mods, showing live script run status and the latest 1,000 log lines from Play.

To change a local mod, choose **Open folder** and follow the [folder guide](/guides/modding#anatomy-of-a-mod-folder-how-slicing-works). After saving, press **Refresh** and check **Overview** for a build message. For rooms and standalone worlds, see [Custom Modules & Worlds](/guides/modding/modules-and-worlds).

### Using Mods in a Map & `Map > Installed Mods`

| What you want | What to do | What the map carries |
|---|---|---|
| A prop, demon, weapon or custom logic node | Place the item from the Toybox. | The placed item, its scripts, assets and required shared files. |
| A custom room or world | In Blueprint Add Mode, choose the room under `*Custom` or its author's tab and place it. | The selected module and its dependencies. |
| A player outfit or HUD | Place **Player Skin** or **Player HUD** under `*Custom`. Select the mod's outfit, theme, crosshair or font in the node properties. | The selected entries and the files each one needs. |
| A gameplay rule with nothing to place | In the pack's **Overview**, choose **Apply to map**. Use **Remove from map** to take it out. | The whole-map rule and its support files. |
| A local menu or property-sheet tweak | Leave the editor tweak enabled. | Nothing. An editor-only change leaves a vanilla map vanilla. |

**Apply to map** appears only for gameplay packs without placeable content. If you enabled a pack of six demons and placed one, the map uses that demon. Check **In this map** before publishing to see which items you picked.

Open **Map > Installed Mods (N)** from the top menu bar anytime to review everything the open map carries:

<figure class="guide-shot">
  <img src="/images/mods-map-modal-dark.png" alt="Map > Installed Mods modal showing Map details, Choices between mods, Who can play it, and Mods in this map" loading="lazy">
  <figcaption>The <strong>Map &gt; Installed Mods</strong> window summarizes download weight, resolves inter-mod conflicts, and previews player compatibility.</figcaption>
</figure>

- **Map details & Who can play it:** Shows publication state, total player download size, whether the map **Plays in SnapMap** or **Needs Snapmap+**, and the exact `Needs Snapmap+: snapmapplus.com` notice and remaining description byte budget.
- **Choices between mods:** If two active mods in the same map set the same declaration **Field**, replace the same **File**, request different values for a **Console setting**, or bind the same exclusive **Script** hook, a dropdown lets you choose which mod wins for this map.
- **Mods in this map & `Remove from map`:** Lists every active mod, its placed objects, and any wires or Timelines pointing at them. Clicking **Remove from map** previews everything that will be removed and deletes the objects in a single <kbd>Ctrl</kbd>+<kbd>Z</kbd>-undoable editor step (dropping the `mods` tag too if it was the last mod).

### When a mod changes

Snapmap+ separates your editable local maps from published community maps so updates never break live levels behind your back:

- **Your local maps follow your installed mods:** Opening or playing a map from **My Maps** (or loading a rawmap or prefab) uses the version currently installed on your PC. Items the mod author renamed follow their new name automatically, and retired items become selectable **Unknown** placeholders at their original coordinates so you can replace or delete them before saving.
- **Published maps pin an immutable snapshot:** Publishing snapshots the exact mod units your map uses. Later Workshop updates never alter your published map until you open it and publish an update yourself.
- **Missing or broken mods fail safely:** If you open a local map whose mod isn't on this PC, missing placements stay intact as labeled bounding-box stand-ins without damaging your save, and both **Mods** and **Map > Installed Mods** offer a one-click **Get `<Mod>` from the Workshop** button when the pack is available online. If a local mod fails to build while being edited, it serves nothing until fixed and never disrupts other mods.
- **Unsubscribing vs. Uninstalling:** **Unsubscribe** removes a **Workshop mods** download, while **Uninstall** moves a **Your mods** folder to the Windows Recycle Bin. Before changing anything, both show a full impact preview naming affected **My Maps** saves, rawmaps, and prefabs (and note if the open map's undo history must clear).

### Publishing & Sharing Modded Maps

Publish your map from DOOM's editor menu just like any ordinary SnapMap. Before completing publication, Snapmap+ slices out only the placed units your map actually uses (never uploading stock DOOM files or unused mods), prompts once if new megabytes need to upload to the mod store, adds the `mods` tag, and writes `Needs Snapmap+: snapmapplus.com` at the top of the description. Maps exceeding Bethesda.net's 10 MB map-file cap are caught before anything uploads.

<div class="guide-callout is-warn">
  <p><strong>Back up your publishing key:</strong> Your first publish generates a cryptographic key in <code>%LOCALAPPDATA%\snapmap-plus\publishing\</code> proving you own your published maps and mods. Open <strong>Settings &gt; Workshop &amp; Publishing &gt; Save backup...</strong> to save a passphrase-sealed <code>.snapmap-plus-key</code> file somewhere safe; without it, a new PC or Windows reinstall can't update or unpublish your earlier uploads.</p>
</div>

---

## Rawmaps

A **rawmap** is a readable JSON export of a SnapMap level used for local backups, external text editing, or sharing unpublished maps directly as files. By default, rawmaps save to `%LOCALAPPDATA%\snapmap-plus\rawmaps\rawmap.json` (with a companion `rawmap.zip` written automatically beside it whenever the map uses mods; migrated pre-1.0 native saves live in `rawmaps\Updated saves\`).

All three rawmap actions sit in Studio's **File** menu:

| Menu Action | What it does |
|---|---|
| **File > Load Rawmap...** | Pick a `.json` or `.zip` rawmap while any map is open in the editor (you need at least one local map saved in DOOM). Confirming `Open "<file>" now?` discards unsaved editor changes and opens the rawmap immediately as a **new branch map**, so DOOM's native Save asks for a new name instead of overwriting the map you had open. |
| **File > Save Rawmap** | Exports the map currently open in the editor (including unsaved edits) to your active rawmap save path. |
| **File > Save Rawmap As...** | Picks a custom destination file (proposing `.zip` first when the map uses mods) and keeps saving there for the current map until you open another map or click **Reset to Default** in **Settings > Rawmaps**. |

- **Sharing a map file with friends:** When your map uses mods, always send the single **`.zip`** file (`rawmap.zip` or your custom `.zip`), never the bare `.json` alone. Your friend opens the `.zip` with **File > Load Rawmap...**, and its pinned mod units go straight into `cache\content\` without installing anything into their `mods\` folder. For vanilla maps, the `.json` file alone is complete.
- **Readable multi-line formatting:** Rawmaps save as compact single-line JSON by default. If you plan to diff or edit a rawmap in a text editor, press <kbd>~</kbd> and run `sh_pretty_on 1` before saving (`sh_pretty_on 0` returns to compact output).

---

## Bulk Editing (SnapStack) & Mapper Console Commands

### SnapStack (`sh`)

Press <kbd>~</kbd> to open DOOM's console and run **`sh`** subcommands to edit, reclass, or wire dozens of entities in one shot.

SnapStack works with two kinds of entity lists (both clear automatically when you open a different map):

- **Numbered stacks (`0`, `1`, `2`...):** One-shot scratch lists (`0` is the default). Running a bulk-edit command against a numbered stack drains it when finished. You can also populate or empty stack `0` by right-clicking rows in Studio's **Entities** tab (**Add to SnapStack (stack 0)** and **Clear SnapStack (stack 0)**).
- **Named groups (`lights`, `doors`, `binds`...):** Persistent lists created with `sh pop2g` that keep their entities across as many bulk edits as you want.

#### Collecting, Filtering & Inspecting Stacks

| Command | What it does |
|---|---|
| `sh psel [stack]` | Pushes your current 3D editor selection onto `stack` (default `0`), preserving selection order, then deselects in-game. |
| `sh phov [stack]` | Pushes whichever entity your 3D cursor is hovering onto `stack` without duplicates. |
| `sh pr <stack> <lo> <hi>` | Pushes every valid entity ID in the inclusive range `lo..hi` onto `stack`. |
| `sh pg <group>` or `sh pg <stack> <group>` | Copies a named group's IDs onto stack `0` (or onto `<stack>` when given first). |
| `sh pop2g [stack] <group>` | Moves `stack` (default `0`) into persistent named `<group>`, replacing any earlier contents. |
| `sh popsel <stack\|group>` | Selects every entity stored in `<stack>` or `<group>` inside DOOM's 3D editor. |
| `sh cstk [stack]` | Empties `stack` (default `0`). |
| `sh filtinh <stack> <inherit>` | Keeps only entities on `<stack>` whose **Inherits** path matches `<inherit>`. |
| `sh filtcls <stack> <classname>` | Keeps only entities on `<stack>` whose **Class name** matches `<classname>`. |
| `sh chkstk [stack]` | Prints IDs and names in `<stack>` (omit `<stack>` to summarize all non-empty stacks). |
| `sh chkgrp [group]` | Prints IDs in `<group>` (omit `<group>` to list every named group and its count). |
| `sh clrgrp <group\|*>` | Deletes named `<group>` (`*` deletes all named groups). |

#### Bulk Property & Wiring Commands

Use dot paths for nested fields (for example `renderModelInfo.customMaterial` or `clipModelInfo.size.x`). Notice that `bse`, `accl`, and `acctargets` pop the **last** entity selected before `sh psel` as the target/receiver, so they run on numbered stacks only:

| Command | What it changes |
|---|---|
| `sh bsi <stack\|group> <path> <int>` | Sets an integer property on every entity in the stack or group. |
| `sh bsf <stack\|group> <path> <float>` | Sets a decimal/float property on every entity in the stack or group. |
| `sh bsb <stack\|group> <path> <true\|false>` | Sets a boolean property on every entity in the stack or group. |
| `sh bss <stack\|group> <path> "<string>"` | Sets a quoted string property on every entity in the stack or group. |
| `sh bsin <stack\|group> <inherit>` | Sets **Inherits** across the set (checked against each entity's class before applying). |
| `sh bscls <stack\|group> <classname>` | Sets **Class name** across the set (checked against each entity's inherit before applying). |
| `sh bsincls <stack\|group> <inherit> <classname>` | Reclasses **Inherits** and **Class name** together as one validated pair per entity. |
| `sh bse <stack> <path>` | Pops the last entity on `<stack>` and writes its ID string into `<path>` on all remaining entities. |
| `sh accl <stack> <path>` | Pops the last entity on `<stack>` as receiver and appends all remaining entities to its `<path>` reference list. |
| `sh acctargets <stack>` | Pops the last entity on `<stack>` and appends all remaining entities to its `targets` list. |
| `sh mkcmd <stack\|group> [template]` | Synthesizes a reusable command-entity macro from the stacked or grouped entities. |

#### Worked SnapStack Examples

Retexture a batch of selected props or volumes at once:

```console
// 1. Select the objects in DOOM's 3D editor, then run:
sh psel
sh bss 0 renderModelInfo.customMaterial "textures/snapmaps/hotspots/ind_panels_steel"
```

Bind several detail props to a Mover with rotation locked to the parent:

```console
// 1. Select the detail props (not the mover) in DOOM:
sh psel
sh pop2g 0 binds
sh bsb binds bindInfo.bindOriented true
sh popsel binds
// 2. Shift-select the mover LAST so it sits on top of stack 0:
sh psel
sh bse 0 bindInfo.bindParent
```

Wire one trigger or logic output to signal several lights or FX via `targets`:

```console
// 1. Select the lights/FX to be signaled first, then select the signaling node LAST:
sh psel
sh acctargets 0
```

### Mapper & Playtesting Console Reference

Snapmap+ unlocks developer console variables and `+<cvar>` launch options automatically. Run **`sh_help`** in the console (<kbd>~</kbd>) anytime to print the active command list. (Commands for compiling external assets, building mod packages, and inspecting C++ engine types are covered in the [Modding Guide](/guides/modding).)

#### Editor, Navigation, Rawmaps & Prefabs

| Command / Cvar | What it does |
|---|---|
| `sh_help` | Prints every active Snapmap+ console command and cvar with descriptions. |
| `sh_target_any` | Toggles direct green-wire targeting onto non-logic entities and reveals hidden/campaign Toybox tiles. |
| `sh_gridsize [x y z [instance]]` | Prints the selected Grid Room's size, or resizes it with the same clamp checks as **Module Properties**. |
| `sh_navmesh [reads\|detail]` | Reports baked AI navigation per room and demon size, including per-face climb reasons (`reads` and `detail` show read timings and cache stats). |
| `sh_rawmaps [status\|list\|load\|save\|savepath\|default\|overwrite]` | Manages rawmaps from the console (`load <path>` opens a `.json` or `.zip` immediately; `save [path]` exports; `overwrite on` lets DOOM's native Save overwrite the borrowed slot for the current session only). |
| `sh_prefab <mods\|export\|import>` | Checks a prefab's mod readiness (`mods "<name>"`), exports `<name>` to `<path.zip>`, or imports a `.zip`/`.json`. |
| `sh_pretty_on <0\|1>` | Default `0`. Set `1` to pretty-print saved rawmap JSON with line breaks and indentation. |
| `sh_disable_devmode` / `sh_reenable_devmode` | Turns DOOM's developer mode off or back on without dropping your Bethesda.net connection. |

#### Managing Mods & Solo Playtesting Cheats

| Command | What it does |
|---|---|
| `sh_mods [status\|list\|rescan]` | Shows served mod state, lists folders in `mods\`, or rescans and hot-reloads changed local mods (`refresh`). |
| `sh_mods install "<path>"` / `uninstall "<mod>" [--yes]` | Copies and builds a mod folder into `mods\`, or previews/runs Recycle Bin uninstall. |
| `sh_mods map [add\|remove "<mod>" [--yes]]` | Prints the open map's mod usage, applies a whole-map gameplay rule (`add`), or previews/removes a mod (`remove`). |
| `sh_mods choose "<file>/<path>" "<mod>"` | Picks which mod wins a conflict in the open map (same as **Choices between mods**). |
| `sh_mods doctor [verify]` | Prints every mod's state, plain-English causes, file overrides, and conflicts (`verify` rechecks file hashes). |
| `noClip` | Toggles no-collision flight during solo Play. |
| `infiniteHealth` | Prevents losing health during solo Play. |
| `noPlayerDeath` / `noPlayerKill` | Prevents dying or instant-kill triggers during solo Play. |
| `noTarget` | Makes demons ignore you during solo Play. |

<div class="guide-callout is-tip">
  <p><strong>Respawn-persistent playtest cheats:</strong> Any of the five player cheats you toggle on during a solo Play test stays active across respawns for that run, then resets cleanly to off the next time you enter Play.</p>
</div>

---

## Reporting Bugs, Feedback & Crash Reports

Click the **`?`** button at the far right of Studio's status bar to open **Send feedback** and file an issue straight to the project tracker without leaving DOOM or signing into GitHub.

<figure class="guide-shot">
  <img src="/images/feedback-dark.png" alt="The Send feedback dialog in Snapmap+ Studio with Category, Title, Details, and optional Contact fields" loading="lazy">
  <figcaption>The built-in <strong>Send feedback</strong> dialog opened from the status bar's <strong>?</strong> button.</figcaption>
</figure>

Pick a **Category** (**Bug report**, **Feature request**, **Incorrect description / info**, or **Other**), add a short **Title** and **Details** (steps to reproduce help most), and leave an optional **Contact** handle only if you want a reply. Each submission includes your Snapmap+ version, active renderer, and DOOM build fingerprint (`DOOM 2016 build 13954591 (..., Vulkan, ...)`), and automatically groups onto an existing tracker issue if someone already reported the same bug.

### Fault Shield, Crash Dialog & Privacy

- **Recovered faults vs. terminal crashes:** Snapmap+ runs a resident fault shield inside DOOM. If it catches a recoverable internal fault, it keeps the editor alive and shows an in-session warning toast reminding you to save soon (and if DOOM encounters a damaged local save file, Snapmap+ blocks DOOM's delete prompt so your save file is preserved). If DOOM suffers a terminal crash that closes the process, Studio opens **Snapmap+ crashed last session** the next time you enter the editor, letting you add optional context and check **Attach recent logs** (which strips your Windows account, profile folder, and machine names before sending; clicking **Dismiss** clears the notice and never nags twice).
- **Network & privacy:** Snapmap+ collects zero telemetry and never sends feedback, logs, or crash dumps unless you click **Send** or **Send report**. Outside explicit reports and map/mod publishing, Snapmap+ connects only to `api.snapmapplus.com` to sync Workshop subscriptions and download missing mod units required by maps you open.
- **Reporting outside DOOM:** If Snapmap+ won't launch or you prefer opening an issue on GitHub yourself, run `snapmap-plus status` in a terminal and paste its `Game:` line along with any installer output.
