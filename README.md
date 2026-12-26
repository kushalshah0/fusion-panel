# Fusion Panel

A Mac-style desktop for GNOME Shell in one extension: a top bar and a magnifying dock, or a single taskbar if you prefer that, with a Control Centre, Spotlight, notification centre, gestures and more.

Everything can be turned off, and turning the extension off brings back GNOME's own look.

![The dock with an icon growing under the pointer, and the top bar](docs/dock.png)

| Control Centre | Spotlight |
|---|---|
| ![The Control Centre open from the top bar](docs/control-centre.png) | ![Spotlight searching for "calc"](docs/spotlight.png) |

The desktop panel, in its dash-to-panel look:

![One taskbar with apps, tray and clock at the bottom of the screen](docs/panel.png)

- [Features](#features)
- [Installation](#installation)
- [Settings](#settings)
- [Performance](#performance)
- [Development](#development)

## Features

### Two layouts

- **Dock** (default): a thin glass top bar and a floating dock.
- **Desktop panel**: one taskbar with a start button, apps on the left or centred, tray, two-line clock and show desktop button. It has two looks: Fusion glass, or one that matches dash-to-panel.

Right-click an empty spot on any bar to switch layouts, turn on auto-hide or open the settings. Four presets set everything at once: macOS Dock, Floating Panel, Desktop Panel and Centred Taskbar.

### Dock and app icons

- Icons grow under the pointer, bounce while an app starts, and grow in and shrink out as apps open and close
- Dots for running apps, in the colour of the icon
- Unread counts and progress bars, from apps that report them
- Window previews on hover. Rest on one to see the window in place, middle-click it to close the window
- Windows minimize into their app's icon with the genie effect
- Drag icons to reorder them; drop a pinned app on the Trash to remove it
- Downloads and Documents stacks, and the Trash
- Super+1 to 9 open or focus the apps in dock order
- Middle-click opens a new window, Shift+click minimizes all windows of an app, right-click shows windows and actions
- Choose what a click does: focus or minimize, go through the windows, show previews or open a new window
- Scroll to go through windows, switch workspace or change the volume

### Top bar

- Logo menu with settings, sleep, restart, shut down and lock
- Name and menu of the app in use, and its window title
- What is playing, with controls
- Status icons that each open their own menu, with a switch for Wi-Fi, Bluetooth, VPN and sound. Choose which ones show
- **Internet speed** (off at first): download and upload in one line. Counts real network cards only, so a VPN or Docker isn't counted twice. Works in both layouts

### Control Centre and notifications

- **Control Centre**: connections, Do Not Disturb, thick Display and Sound sliders, sound output list and what is playing. Click a round icon to switch something, its name for the details
- **Notification centre**: click the clock for notifications, calendar, events and weather in a column on the right. New notifications slide in at the top right
- **Volume and brightness**: a small capsule low on the screen in place of GNOME's large one
- **Screenshot thumbnail**: a new screenshot shows in the corner for five seconds. Click to open it, drag it into any app, or swipe it away

The Control Centre and notification centre belong to the dock layout. The desktop panel uses GNOME's own menus.

### Spotlight

Super+Space, or the magnifier in the top bar, searches apps, files, settings, power actions and the web, and does sums. It asks the search providers that are turned on in GNOME's search settings.

If you use more than one keyboard layout, Super+Space keeps switching layouts. Pick another shortcut in Behavior → Spotlight.

### Three-finger swipes

Up for the overview, up again for all apps, down to go back, left and right for the next app or workspace.

Older touchpads that get no gestures from Linux work too, but Linux has to let you read them first. If Behavior → Touchpad says "Permission Needed", run this once:

```bash
echo 'SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_TOUCHPAD}=="1", TAG+="uaccess"' |
  sudo tee /etc/udev/rules.d/70-fusion-panel-touchpad.rules
sudo udevadm control --reload
sudo udevadm trigger --settle --action=change --subsystem-match=input --property-match=ID_INPUT_TOUCHPAD=1
```

Then turn Three-Finger Swipes off and on again. Any program you run can then read the touchpad, but not the keyboard. To undo it, delete that file and restart the computer.

### Auto-hide and fullscreen

- The bars slide away and come back when the pointer touches the screen edge: always, or only while a window overlaps them
- They stay while a menu, a preview or a dragged icon needs them, and don't pop up while you drag a window
- In fullscreen apps they make way too. Push the pointer against the edge to bring them back

### Look

- Light, dark or graphite glass, or following the system
- Live blur of the windows behind the bars, or a cheaper static blur of the wallpaper
- Bars get more solid while a window is next to them
- Animations follow GNOME's "Reduce Animation" setting

### Mac look for the rest of the desktop

- **Lock screen**: large clock at the top, your picture and name at the bottom. It only rearranges GNOME's own lock screen; GNOME still handles the password
- **Mouse pointer** (off at first): white or black Mac-style pointers, or any installed theme, in any size. Shake the mouse to find it
- **Window buttons** (off at first): red, yellow and green on the left. Apps that draw their own buttons without GTK keep theirs. In Brave and Chrome, choose Settings → Appearance → Theme → GTK
- **Terminal** (off at first): GNOME Terminal in the colours of Apple's Terminal, light or dark with the system, as a separate profile

Turning one of these off puts back what you had.

### Several monitors

A bar on every monitor or only the main one, and optionally only the apps that are open on that monitor. Bars come and go as monitors are connected.

## Installation

Needs GNOME Shell 45, 46 or 47, on X11 or Wayland. Shake to find on X11 and swipes on older touchpads also need `python3`.

```bash
git clone https://github.com/kushalshah0/fusion-panel.git \
  ~/.local/share/gnome-shell/extensions/fusion-panel@kushalshah0
```

Restart GNOME Shell: on X11 press Alt+F2, type `r` and press Enter; on Wayland log out and back in. Then turn it on:

```bash
gnome-extensions enable fusion-panel@kushalshah0
```

Turn off other extensions that replace the panel or dock, such as Dash to Panel, Dash to Dock and Ubuntu Dock. They compete for the same space.

## Settings

Open them from the Extensions app, or by right-clicking an empty spot on a bar. The window shows a live preview, and can export, import and reset everything.

The names below are for `gsettings` and `dconf`, under `/org/gnome/shell/extensions/fusion-panel/`.

### Layout

| Setting | Default | What it does |
|---|---|---|
| `layout-mode` | DOCK | `DOCK` (top bar and dock) or `PANEL` (one bar) |
| `multi-monitor` | on | Show on every monitor |

### Dock

| Setting | Default | What it does |
|---|---|---|
| `dock-icon-size` | 48 | Icon size, 24 to 96 px |
| `dock-magnification` | 1.6 | Growth under the pointer, 1.0 (off) to 2.5 |
| `dock-margin` | 8 | Gap to the screen edge, 0 to 40 px |
| `dock-border-radius` | 20 | Corner radius, 0 to 40 px |
| `dock-show-apps-button` | on | Applications button |
| `dock-show-downloads` | on | Downloads stack |
| `dock-show-documents` | off | Documents stack |
| `dock-show-trash` | on | Trash |

### Top bar

| Setting | Default | What it does |
|---|---|---|
| `topbar-height` | 30 | Height, 22 to 48 px |
| `topbar-show-window-title` | on | Window title next to the app name |
| `topbar-show-media` | on | What is playing |
| `topbar-show-wifi` | on | Wi-Fi, or the cable or mobile network in use |
| `topbar-show-bluetooth` | on | Bluetooth |
| `topbar-show-vpn` | on | VPN, once one is set up |
| `topbar-show-battery` | on | Battery |
| `topbar-show-sound` | on | Sound |
| `topbar-show-focus` | on | A moon while Do Not Disturb is on |
| `topbar-show-spotlight` | on | Spotlight |
| `topbar-show-other-icons` | on | All other status icons |

### Desktop panel

| Setting | Default | What it does |
|---|---|---|
| `panel-style` | FUSION | `FUSION` (glass) or `DESKTOP` (dash-to-panel look) |
| `panel-position` | BOTTOM | `BOTTOM` or `TOP` |
| `panel-height` | 45 | Height, 24 to 80 px |
| `panel-margin` | 0 | Gap around the panel, 0 to 20 px; makes it float |
| `panel-border-radius` | 0 | Corner radius, 0 to 30 px |
| `panel-bg-color` | empty | CSS colour; empty for the glass of the theme |
| `icon-size` | 32 | App icon size, 16 to 64 px |
| `icon-margin` | 4 | Space between icons, 0 to 16 px |
| `panel-show-start-button` | on | Start button |
| `panel-taskbar-position` | LEFT | Apps `LEFT` or `CENTER` |
| `panel-clock-position` | RIGHT | Clock `RIGHT` or `CENTER` |
| `panel-clock-stacked` | on | Date under the time, from 34 px height |
| `panel-show-desktop-button` | on | Show desktop button at the end |
| `show-workspace-indicator` | on | Workspace dots |
| `panel-hover-radius` | 8 | Dash-to-panel look: corner radius of highlights, 0 to 19 px |
| `panel-hover-inset` | 0 | Dash-to-panel look: space above and below highlights, 0 to 10 px |

### Theme and blur

| Setting | Default | What it does |
|---|---|---|
| `theme` | AUTO | `AUTO` (follows the system), `DARK`, `LIGHT` or `GRAPHITE` |
| `glass-opacity` | 0.35 | Tint over the blur, 0.0 to 1.0 |
| `blur-enabled` | on | Blur behind the bars |
| `blur-mode` | LIVE | `LIVE` (windows too) or `STATIC` (wallpaper only, cheaper) |
| `blur-sigma` | 30 | Blur strength |
| `blur-brightness` | 0.85 | Blur brightness |
| `dynamic-opacity` | on | More solid while a window is next to the bar |

### Apps

| Setting | Default | What it does |
|---|---|---|
| `show-favorites` | on | Pinned apps |
| `show-running-apps` | on | Open apps |
| `isolate-workspaces` | off | Only apps of the current workspace |
| `isolate-monitors` | off | Only apps with windows on the same monitor |
| `click-action` | TOGGLE | `TOGGLE`, `CYCLE`, `CYCLE_MIN`, `PREVIEW` or `LAUNCH` |
| `enable-drag-drop` | on | Reorder icons by dragging |
| `show-context-menu` | on | Right-click menu |
| `indicator-icon-color` | on | Running dots in the colour of the icon |
| `show-app-badges` | on | Unread counts |
| `show-app-progress` | on | Progress bars of downloads and copies |
| `app-hotkeys` | on | Super+1 to 9 open or focus the apps |
| `show-window-previews` | on | Window previews |
| `preview-width` | 240 | Preview width, 120 to 400 px |
| `preview-height` | 160 | Preview height, 80 to 300 px |
| `preview-delay` | 300 | Wait before a preview, in ms |
| `preview-peek` | on | Hovering a preview shows the window in place |

### Behaviour

| Setting | Default | What it does |
|---|---|---|
| `auto-hide` | off | Hide the bars until the pointer reaches the edge |
| `auto-hide-mode` | ALWAYS | `ALWAYS`, or `WINDOWS` for only while a window overlaps |
| `auto-hide-delay` | 1000 | Wait before hiding, in ms |
| `toggle-auto-hide-shortcut` | Super+I | Turns auto-hide on or off |
| `show-panel-on-overview` | on | Keep the bars in the overview |
| `spotlight-shortcut` | Super+Space | Opens Spotlight |
| `scroll-panel-action` | WINDOWS | Scrolling on the bars: `WINDOWS`, `WORKSPACE`, `VOLUME` or `NONE` |
| `touchpad-swipes` | on | Three-finger swipes on touchpads without their own |
| `swipe-sideways` | APPS | Swiping left or right: next app (`APPS`) or workspace (`WORKSPACES`) |
| `show-desktop-hot-corner` | off | Bottom-right corner shows the desktop |
| `login-to-desktop` | on | Skip the overview after login |
| `animation-type` | SLIDE | `SLIDE`, `FADE`, `SCALE` or `NONE` |
| `animation-duration` | 250 | Length of the animation, in ms |

### Desktop extras

| Setting | Default | What it does |
|---|---|---|
| `show-net-speed` | off | Internet speed among the status icons |
| `small-osd` | on | Small volume and brightness pop-up |
| `screenshot-thumbnail` | on | New screenshots show in the corner |
| `mac-lock-screen` | on | Mac lock screen |
| `mac-window-buttons` | off | Mac window buttons |
| `mac-terminal` | off | Mac look for GNOME Terminal |

### Mouse pointer

| Setting | Default | What it does |
|---|---|---|
| `pointer-enabled` | off | Use the pointer chosen here |
| `pointer-theme` | Fusion-White | `Fusion-White`, `Fusion-Black` or an installed theme |
| `pointer-size` | 24 | Size, 16 to 96 px |
| `pointer-shake` | on | Shaking the mouse enlarges the pointer |

## Performance

Measured on an older laptop (Intel HD 3000 graphics, 1366x768, GNOME 46). CPU figures are shares of one core used by GNOME Shell, in a separate headless session. They are short runs beside other programs, so read them as rough sizes.

| Situation | Extension off | Extension on |
|---|---|---|
| A window redrawing constantly, bars hidden | 14 to 16% | 8 to 13% |
| The same, bars shown with static blur | 12% | 13% |
| The same, bars shown with live blur | 12% | 36%, and fewer frames (51 instead of 65 per second) |
| Memory after start | 115 MB | 120 MB |

- **Live blur is the only costly part**, and only while a bar is on screen with something moving next to it. On a slow graphics chip, choose Static under Appearance → Blur, or turn on auto-hide.
- Shake to find takes about 0.5% of a core while the mouse moves, and nothing once it rests.
- Internet speed reads one small file every 3 seconds, about 0.3 ms each time.
- The two Python helpers (shake on X11, older touchpads) take about 6 MB each and use no CPU while they wait.

## Development

There is no build step. After changing the schema, run `glib-compile-schemas schemas/`.

To see the log:

```bash
journalctl -f -o cat /usr/bin/gnome-shell | grep "Fusion Panel"
```

To make the zip for a release, without the tests, tools and pictures:

```bash
git archive --format=zip -o fusion-panel@kushalshah0.zip HEAD
```

### Tests

`tests/visual-test.sh` runs a separate, headless GNOME Shell and plays through the features with a virtual pointer and keyboard (117 checks), with a live viewer window. Settings stay in memory, so your own aren't touched. Screenshots and a video end up in `/tmp/fusion-visual`.

```bash
tests/visual-test.sh            # needs cvlc and ffmpeg for the media check
KEEP=1 tests/visual-test.sh     # keep the viewer open afterwards
```

### How it fits together

`extension.js` turns each part on and off. `PanelManager` creates the bars of the chosen layout on every monitor and builds them again when a setting needs it. It moves GNOME's own status icons into them, so icons of other extensions come along, and puts them back when turned off. Each part cleans up after itself in `disable()` or `destroy()`.

```
fusion-panel@kushalshah0/
├── extension.js                  # Turns every part on and off
├── prefs.js                      # Preferences window (GTK4/Adwaita)
├── stylesheet.css                # All styling for panel components
├── metadata.json                 # Extension metadata
├── panel/
│   ├── panelManager.js           # Creates the bars on each monitor
│   ├── topBar.js                 # Top bar (Dock layout)
│   ├── logoMenu.js               # Menu of the logo: settings, sleep, shut down, lock
│   ├── dock.js                   # Floating dock (Dock layout)
│   ├── dockItem.js               # Non-app dock icons (Applications button, ...)
│   ├── dockExtras.js             # Downloads and Documents stacks, Trash
│   ├── magnifier.js              # Dock magnification
│   ├── taskbar.js                # App icons, favorites, running apps, DnD, badges
│   ├── scrollActions.js          # Scrolling on the bars
│   ├── hotkeys.js                # Super+1 to 9
│   ├── systemIndicators.js       # System tray reparenting
│   ├── notificationCenter.js     # macOS-style notification centre (dock layout)
│   ├── controlCenter.js          # macOS-style control centre (dock layout)
│   ├── appSwipes.js              # Three fingers sideways slide to the next app
│   ├── osd.js                    # Capsule for volume, brightness and the like
│   ├── overviewRoom.js           # Keeps the overview clear of the bar and dock
│   ├── macSwitch.js              # On/off switch with a sliding knob
│   ├── statusIcons.js            # Status icons in the top bar: which show, order, highlight
│   ├── mediaIndicator.js         # What is playing, with controls
│   ├── netSpeed.js               # Internet speed
│   ├── minimizeEffect.js         # Minimising into the app's dock icon
│   ├── spotlight.js              # Search in the middle of the screen
│   ├── strut.js                  # Space kept free of maximized windows
│   ├── showDesktop.js            # Show desktop, and its hot corner
│   ├── windowTracker.js          # Tells when a window is next to a bar
│   ├── cards.js                  # Card look shared by the control and notification centre
│   ├── workspaceIndicator.js     # Workspace dots
│   ├── windowPreview.js          # Thumbnail previews on hover
│   ├── contextMenu.js            # Right-click menus on app icons
│   ├── layoutMenu.js             # Right-click menu of the bars themselves
│   ├── tooltip.js                # Glass tooltips for icons
│   ├── appBadge.js               # Notification badges
│   ├── dragDrop.js               # Drag and drop for reordering
│   └── autoHide.js               # Auto-hide logic
├── pointer/
│   ├── pointerManager.js         # Applies and restores the cursor theme
│   ├── shakeToFind.js            # Enlarges the pointer when the mouse is shaken
│   ├── shakeDetector.js          # Recognises a shake
│   ├── big-pointer.py            # Enlarges the real pointer (X11, needs python3)
│   ├── overlayPointer.js         # Draws a big pointer (Wayland)
│   ├── touchpadSwipes.js         # Three-finger swipes for touchpads without gestures
│   ├── touchpad-swipes.py        # Reads such a touchpad
│   └── cursorThemes.js           # Finds and reads cursor themes (settings page)
├── cursors/                      # Fusion pointers, built by tools/build-cursors.py
├── tools/                        # Builds the pointers
├── docs/                          # Pictures for this page
├── tests/                        # Automated test on a separate desktop
├── blur/
│   ├── glass.js                  # Glass surface: live/static blur, tint, border
│   ├── wholeRedraw.js            # Keeps live blur free of faint boxes
│   └── roundedCorners.js         # GLSL rounded-corner mask for static blur
├── animations/
│   ├── genie.js                  # Genie effect for minimising into the dock
│   └── animator.js               # Animation effects (show/hide, transitions)
├── lock/
│   ├── lockScreen.js             # Lays out GNOME's lock screen as on a Mac
│   └── lock.css                  # Its look, loaded only with it
├── screenshots/
│   ├── screenshotThumbnail.js    # Puts a thumbnail in place of GNOME's notification
│   └── thumbnail-window.js       # The thumbnail, a small window that can be dragged into apps
├── windows/
│   ├── windowButtons.js          # Turns the Mac window buttons on and back off
│   ├── gtk3.css, gtk4.css        # Their look, for GTK 3 and GTK 4 apps
│   └── *.svg                     # Their signs
├── terminal/
│   ├── macTerminal.js            # Adds and removes the terminal profile
│   └── terminal.css              # Title bar and tabs of GNOME Terminal
├── utils/
│   ├── gtkStyle.js               # Adds a style for GTK apps and takes it out
│   ├── settings.js               # GSettings helper class
│   ├── keepWindowActive.js       # The window in use stays active while a menu is open
│   ├── iconColor.js              # Main colour of an app icon
│   └── theme.js                  # Dark/light/graphite theme tracking
└── schemas/
    └── org.gnome.shell.extensions.fusion-panel.gschema.xml
```

## Contributing

Pull requests and issues are welcome on [GitHub](https://github.com/kushalshah0/fusion-panel).

## License

[MIT](LICENSE). Made by Kushal Shah.
