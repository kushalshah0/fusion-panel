# Fusion Panel

A modern, customizable panel replacement for GNOME Shell with a floating taskbar design, blur effects, window previews, drag-and-drop, and multi-monitor support.

## Overview

Fusion Panel replaces the default GNOME top panel. It has two layouts:

- **Dock** (default): a thin translucent top bar (logo with its system menu, focused app name and its menu, window title, status icons, clock) plus a floating, centred dock with macOS-style magnification
- **Panel**: a single full-width (or floating) bar with taskbar and status icons

Features:

- Customizable position (top or bottom of screen)
- Floating panel effect with adjustable margin
- Multi-monitor support with per-monitor panels
- Built-in blur effect behind the panel
- Dynamic blur that tracks windows behind the panel
- App taskbar with favorite and running app indicators
- Drag-and-drop reordering of app icons
- Window thumbnail previews on hover
- Right-click context menus on app icons
- Notification badges on app icons
- Auto-hide functionality
- Workspace indicator dots
- Clock widget with customizable format
- System tray integration (network, volume, power, etc.)
- Smooth animations

## Requirements

- GNOME Shell 45, 46, or 47
- GLib for compiling schemas

## Installation

1. Clone or download this extension to your GNOME Shell extensions directory:
   ```
   ~/.local/share/gnome-shell/extensions/fusion-panel@kushalshah0/
   ```

2. Compile the GSettings schema:
   ```bash
   glib-compile-schemas schemas/
   ```

3. Restart GNOME Shell:
   - Press `Alt+F2`, type `r`, press Enter (X11)
   - Or log out and log back in (Wayland)

4. Enable the extension:
   - Via Extensions app
   - Or via command line: `gnome-extensions enable fusion-panel@kushalshah0`

## Project Structure

```
fusion-panel@kushalshah0/
├── extension.js                 # Main entry point, extension lifecycle
├── prefs.js                    # Preferences window (GTK4/Adwaita)
├── stylesheet.css              # All styling for panel components
├── metadata.json               # Extension metadata
├── panel/
│   ├── panelManager.js         # Panel creation, layout, multi-monitor, auto-hide
│   ├── topBar.js              # Top bar (Dock layout)
│   ├── logoMenu.js            # Menu of the logo: settings, sleep, shut down, lock
│   ├── dock.js                # Floating dock (Dock layout)
│   ├── dockItem.js            # Non-app dock icons (Applications button, ...)
│   ├── magnifier.js           # Dock magnification
│   ├── taskbar.js             # App icons, favorites, running apps, DnD, badges
│   ├── systemIndicators.js    # System tray reparenting
│   ├── notificationCenter.js  # macOS-style notification centre (dock layout)
│   ├── controlCenter.js       # macOS-style control centre (dock layout)
│   ├── appSwipes.js           # Three fingers sideways slide to the next app
│   ├── osd.js                 # Capsule for volume, brightness and the like
│   ├── overviewRoom.js        # Keeps the overview clear of the bar and dock
│   ├── macSwitch.js           # On/off switch with a sliding knob
│   ├── statusIcons.js         # Status icons in the top bar: which show, order, highlight
│   ├── minimizeEffect.js      # Minimising into the app's dock icon
│   ├── spotlight.js           # Search in the middle of the screen
│   ├── strut.js               # Space kept free of maximized windows
│   ├── cards.js               # Card look shared by the two
│   ├── workspaceIndicator.js  # Workspace dots/numbers
│   ├── windowPreview.js       # Thumbnail previews on hover
│   ├── contextMenu.js         # Right-click menus on app icons
│   ├── tooltip.js             # Glass tooltips for icons
│   ├── appBadge.js            # Notification badges
│   ├── dragDrop.js            # Drag and drop for reordering
│   └── autoHide.js            # Auto-hide logic
├── pointer/
│   ├── pointerManager.js      # Applies and restores the cursor theme
│   ├── shakeToFind.js         # Enlarges the pointer when the mouse is shaken
│   ├── shakeDetector.js       # Recognises a shake
│   ├── big-pointer.py         # Enlarges the real pointer (X11, needs python3)
│   ├── overlayPointer.js      # Draws a big pointer (Wayland)
│   ├── touchpadSwipes.js      # Three-finger swipes for touchpads without gestures
│   ├── touchpad-swipes.py     # Reads such a touchpad
│   └── cursorThemes.js        # Finds and reads cursor themes (settings page)
├── cursors/                    # Fusion pointers, built by tools/build-cursors.py
├── blur/
│   ├── glass.js               # Glass surface: live/static blur, tint, border
│   ├── wholeRedraw.js         # Keeps live blur free of faint boxes
│   └── roundedCorners.js      # GLSL rounded-corner mask for static blur
├── animations/
│   ├── genie.js              # Genie effect for minimising into the dock
│   └── animator.js           # Animation effects (show/hide, transitions)
├── lock/
│   ├── lockScreen.js          # Lays out GNOME's lock screen as on a Mac
│   └── lock.css               # Its look, loaded only with it
├── screenshots/
│   ├── screenshotThumbnail.js # Puts a thumbnail in place of GNOME's notification
│   └── thumbnail-window.js    # The thumbnail, a small window that can be dragged into apps
├── windows/
│   ├── windowButtons.js       # Turns the Mac window buttons on and back off
│   ├── gtk3.css, gtk4.css     # Their look, for GTK 3 and GTK 4 apps
│   └── *.svg                  # Their signs
├── terminal/
│   ├── macTerminal.js         # Adds and removes the terminal profile
│   └── terminal.css           # Title bar and tabs of GNOME Terminal
├── files/
│   ├── macFiles.js            # Turns the look of Files on and back off
│   └── files.css              # Sidebar, toolbar, list and icons of GNOME Files
├── utils/
│   ├── gtkStyle.js           # Adds a style for GTK apps and takes it out
│   ├── settings.js           # GSettings helper class
│   ├── keepWindowActive.js   # The window in use stays active while a menu is open
│   └── theme.js              # Dark/light/graphite theme tracking
└── schemas/
    └── org.gnome.shell.extensions.fusion-panel.gschema.xml
```

## Features

### Two Layouts, Switchable

- **Dock**: macOS-style top bar (logo menu with settings, sleep, restart, shut down and lock; app menu, now playing, status icons, Spotlight, Control Centre (frosted glass, sound output list; each status icon opens its own menu), clock; hides along with the dock when auto-hide is on) and a floating, magnifying glass dock with stacks and Trash
- **Desktop panel**: Windows / dash-to-panel style taskbar: start button, apps (left or centred), tray and status icons, a two-line clock that opens the calendar and notifications, and a show desktop button at the end
- **Dash-to-panel style** (Desktop panel → Style): GNOME's own tray, clock and workspace dots, full-height app tiles with a focus highlight, a dot per window (up to four) and a bar on the panel edge for the focused app. It matches dash-to-panel's look, measured side by side
- **Notification centre** (dock layout): the clock slides in a macOS-style column from the right, notifications on top and the calendar, events and weather below; new notifications slide in at the top right
- **Control centre** (dock layout): the status icons open GNOME's system menu as macOS-style cards: connections in one card, Do Not Disturb, thick Display and Sound sliders and what is playing. Click a round icon to switch something, its name to see the details
- **Window buttons** (off at first): red, yellow and green on the left of every window, with their signs under the pointer. A style beside `gtk.css` in `~/.config/gtk-3.0` and `gtk-4.0`, one line in there to load it, and GNOME's button layout, all put back when turned off. Snaps such as Chromium follow as well. Apps that draw their own buttons without GTK keep theirs. Brave and Chrome follow with Settings → Appearance → Theme → GTK
- **Terminal** (off at first): GNOME Terminal in the colours of the Clear Dark and Clear Light profiles of Apple's Terminal, following the system, with a low title bar. It is a profile of its own; yours stays and is the default again when turned off
- **Files** (off at first): GNOME Files in the look of the Finder: blue signs in a low sidebar, a plain toolbar, low rows and a full blue on what is selected. Only a style; Files works as before
- **Volume and brightness**: a small capsule low in the middle of the screen (above the dock while that shows), with 16 segments as on a Mac, instead of GNOME's large one, made when a key is pressed and gone after it
- **Screenshot thumbnail**: a new screenshot shows small in the bottom right corner for five seconds instead of a notification. Click to open it, drag it into any app, or swipe it away with two fingers. It runs only while it shows
- **Lock screen**: the clear wallpaper with the date and a large clock at the top, and your picture and name low in the middle, where the password field appears. It only rearranges GNOME's own lock screen; the password stays GNOME's business, and extensions stay off while the screen is locked
- **Status icons** (dock layout): Wi-Fi, Bluetooth and VPN stay in the top bar even when not connected, each icon with its own highlight and menu. In the menu, a switch beside the name turns Wi-Fi, Bluetooth, the VPN or the sound on and off. A moon shows while Do Not Disturb is on. Show or hide them, the battery, sound, Spotlight and all other icons under Dock → Show in Top Bar
- **Three-finger swipes**: up for the overview, up again for the apps, down to go back, left and right to slide to the next app in the order of the dock (or the next workspace), also on older touchpads that get no gestures from Linux. Those need permission once: Behavior → Touchpad → Allow
- With a menu open the window in use stays active, as on a Mac: no grey title bar, no flicker between menus
- Right-click an empty spot on the panel, dock or top bar to switch layouts, toggle auto-hide or open the settings
- Presets in the settings: macOS Dock, Floating Panel, Desktop Panel, Centred Taskbar

### Multi-Monitor Support

- Panels on all connected monitors
- Per-monitor configuration
- Auto-creation/removal on monitor connect/disconnect
- Primary monitor indicator

### Panel Customization

- **Position**: Place the panel at the top or bottom of the screen
- **Height**: Adjust panel height (24-80 pixels)
- **Margin**: Create a floating panel effect with side margins
- **Border Radius**: Round the panel corners (0-30 pixels)
- **Background Color**: Custom background color with alpha transparency
- **Auto-Hide**: the panel, or the dock and top bar, slide away and come back when the pointer touches its screen edge. It stays while the pointer, a menu, a preview or a dragged icon needs it, and never pops up while you drag a window (dash-to-panel's rules)
- **Fullscreen apps**: the dock, panel and top bar make way, with or without auto-hide. Push the pointer against the edge to bring them back, as on macOS

### Blur Effects

- **Live blur** (default): GPU background blur of everything behind the panel, windows included
- **Static blur**: blurs only the wallpaper; cheaper, and keeps exact rounded corners via a GLSL mask
- Adjustable intensity and brightness, follows wallpaper and monitor changes

### Taskbar

- Display favorite apps (pinned in GNOME)
- Show running applications
- Running indicator dots (white for running, blue for focused)
- Click actions:
  - **TOGGLE**: Focus window or minimize if focused
  - **CYCLE**: Cycle through windows
  - **CYCLE_MIN**: Cycle through the windows once, then minimize them all
  - **PREVIEW**: Show the window previews
  - **LAUNCH**: Always launch new window
- Shift+click minimizes all windows of an app; middle-click opens a new window
- Icon size adjustment (16-64 pixels)
- Workspace isolation option
- **Drag and Drop**: Reorder app icons by dragging
- **Window Previews**: Thumbnail previews on hover; middle-click closes a window, and resting on one peeks at it
- **Context Menu**: Right-click for app options
- **Notification Badges**: Show unread counts

### Mouse Pointer

- White or black macOS-style pointers, or any installed cursor theme, in any size
- Shake the mouse to enlarge the pointer for a moment
- Turning it off (or disabling the extension) brings the previous pointer back
- The Fusion pointers are drawn by `tools/build-cursors.py`; while in use they are linked into `~/.icons`

### Clock

Uses GNOME's own clock and calendar menu (format follows GNOME's Date & Time settings).

### Workspace Indicator

- Visual dots showing workspace count
- Active workspace highlighted in blue
- Click to switch workspaces

### System Indicators

- Network, Bluetooth, Volume, Power indicators
- Indicators from other extensions (network speed, app tray icons…), whenever they appear
- Quick Settings menu (GNOME 45+)
- Aggregate menu (GNOME 44 and below)

### Animations

- Smooth show/hide transitions
- Windows minimize into their app's icon, in the dock with the genie effect; click the icon to bring them back
- **Spotlight**: Super+Space (Settings → Behavior) or the magnifier in the top bar searches apps, power actions, files, settings and the web, and does sums. It asks the search providers enabled in GNOME's search settings
- Launch bounce that repeats until the app's window appears
- Icons grow in and shrink out as apps open and close; running dots fade
- Pressed icons darken; workspace pill and app name animate
- Follows GNOME's "reduce animation" setting

## Settings

All settings are stored in GSettings and can be configured via the Preferences window or dconf/gsettings commands.
The Preferences window has a live preview, one-click presets (macOS Dock, Floating Panel, Classic Panel),
and export/import/reset of all settings.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `layout-mode` | string | "DOCK" | DOCK (top bar + dock) or PANEL (desktop panel) |
| `panel-show-start-button` | boolean | true | Start button (opens the app grid) |
| `panel-taskbar-position` | string | "LEFT" | Desktop panel taskbar: LEFT or CENTER |
| `panel-clock-position` | string | "RIGHT" | Clock and notifications: RIGHT or CENTER |
| `panel-clock-stacked` | boolean | true | Date under the time (panels 34 px and taller) |
| `panel-show-desktop-button` | boolean | true | Show desktop button at the end of the panel |
| `panel-style` | string | FUSION | Desktop panel look: FUSION (glass) or DESKTOP (dash-to-panel) |
| `panel-hover-radius` | int | 8 | Dash-to-panel style: app highlight corner radius (0-19) |
| `panel-hover-inset` | int | 0 | Dash-to-panel style: space above and below app highlights (0-10) |
| `dock-icon-size` | int | 48 | Dock icon size |
| `dock-magnification` | double | 1.6 | Magnification under the pointer (1.0 = off) |
| `dock-margin` | int | 8 | Gap between dock and screen edge |
| `dock-border-radius` | int | 20 | Dock corner radius |
| `dock-show-apps-button` | boolean | true | Applications button in the dock |
| `topbar-height` | int | 30 | Top bar height |
| `topbar-show-window-title` | boolean | true | Window title next to the app name |
| `panel-position` | string | "BOTTOM" | Panel position: TOP or BOTTOM |
| `panel-height` | int | 48 | Panel height in pixels |
| `panel-margin` | int | 0 | Side margin for floating effect |
| `panel-border-radius` | int | 0 | Corner radius in pixels |
| `panel-bg-color` | string | "" | Background color (empty = theme tint) |
| `theme` | string | "AUTO" | AUTO, DARK, LIGHT or GRAPHITE |
| `glass-opacity` | double | 0.35 | Tint opacity over the blur |
| `blur-enabled` | boolean | true | Enable blur |
| `blur-mode` | string | "LIVE" | LIVE (windows too) or STATIC (wallpaper only) |
| `blur-sigma` | int | 30 | Blur intensity |
| `blur-brightness` | double | 0.85 | Blur brightness |
| `multi-monitor` | boolean | true | Show panel on all monitors |
| `auto-hide` | boolean | false | Auto-hide panel |
| `auto-hide-delay` | int | 1000 | Delay before hiding (ms) |
| `show-on-all-workspaces` | boolean | false | Show panel on all workspaces |
| `icon-size` | int | 32 | App icon size |
| `show-favorites` | boolean | true | Show favorite apps |
| `show-running-apps` | boolean | true | Show running apps |
| `isolate-workspaces` | boolean | false | Show only current workspace apps |
| `isolate-monitors` | boolean | false | Show only apps with windows on the panel's monitor |
| `click-action` | string | "TOGGLE" | App icon click behavior |
| `show-window-previews` | boolean | true | Show window thumbnails |
| `preview-delay` | int | 300 | Delay before showing preview (ms) |
| `preview-peek` | boolean | true | Hovering a preview shows the window in place and fades the others |
| `scroll-panel-action` | string | "WINDOWS" | Scroll on the panel, dock or top bar: WINDOWS, WORKSPACE, VOLUME or NONE |
| `indicator-icon-color` | boolean | true | Running indicators take the app icon's colour |
| `dynamic-opacity` | boolean | true | Panel and top bar get more solid while a window is next to them |
| `auto-hide-mode` | string | "ALWAYS" | ALWAYS, or WINDOWS to hide only while a window overlaps |
| `spotlight-shortcut` | strings | Super+Space | Opens Spotlight |
| `toggle-auto-hide-shortcut` | strings | Super+I | Turns auto-hide on or off |
| `login-to-desktop` | boolean | true | Skip the overview after login |
| `pointer-enabled` | boolean | false | Use the pointer chosen here |
| `pointer-theme` | string | "Fusion-White" | Cursor theme (Fusion-White, Fusion-Black or an installed one) |
| `pointer-size` | int | 24 | Pointer size in pixels (16-96) |
| `pointer-shake` | boolean | true | Shaking the mouse enlarges the pointer |
| `enable-drag-drop` | boolean | true | Enable drag and drop |
| `enable-badges` | boolean | true | Show notification badges |
| `show-workspace-indicator` | boolean | true | Show workspace dots |

## Architecture

### Extension Lifecycle

1. **init()**: Called when extension is loaded
2. **enable()**: 
   - Initialize SettingsManager
   - Create Animator for animations
   - Create WindowPreviewManager and BadgeManager
   - Create PanelManager and enable it (creates per-monitor panels)
   - Each panel draws its background with a GlassSurface
3. **disable()**:
   - Disable and destroy PanelManager (restores original GNOME panel)
   - Clean up settings

### Panel Structure

The panel uses a three-box layout:
- **Left Box**: Workspace indicator, Taskbar
- **Center Box**: Clock (optional)
- **Right Box**: System indicators

### Multi-Monitor Architecture

- `PanelInstance` class manages individual monitor panels
- `PanelManager` creates and coordinates multiple instances
- Each monitor gets its own panel with independent positioning
- Settings changes propagate to all instances

### Signal Handling

All components listen for:
- Settings changes (via GSettings signals)
- Workspace switches
- App state changes
- Monitor changes (for multi-monitor support)
- Window focus changes
- Drag and drop events

## Development

### Building

No build step required. This is a pure JavaScript extension.

### Compiling Schemas

After modifying the schema file, recompile:
```bash
glib-compile-schemas schemas/
```

### Debugging

View extension logs:
```bash
journalctl -f -o cat | grep "Fusion Panel"
```

Enable debugging in extension.js by adding more log statements.

### Testing

`tests/visual-test.sh` runs a headless GNOME Shell and plays through every
feature with a virtual pointer and keyboard (113 checks), with a live viewer
window. Settings stay in memory, so your desktop and dconf are untouched.
Screenshots and a video of the run end up in `/tmp/fusion-visual`.

```bash
tests/visual-test.sh            # needs cvlc and ffmpeg for the media check
KEEP=1 tests/visual-test.sh     # keep the viewer open afterwards
```

## Compatibility

- Tested on GNOME Shell 45, 46, 47
- Should work on 44+ with minor modifications to systemIndicators.js
- Wayland and X11 compatible

## License

MIT License

## Author

Kushal Shah

## Contributing

Contributions are welcome. Please submit pull requests or open issues on the GitHub repository.
