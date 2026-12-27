import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Taskbar } from './taskbar.js';
import { WorkspaceIndicator } from './workspaceIndicator.js';
import { SystemIndicators } from './systemIndicators.js';
import { WindowPreviewManager } from './windowPreview.js';
import { BadgeManager } from './appBadge.js';
import { AutoHideManager, revealForMenus } from './autoHide.js';
import { Animator } from '../animations/animator.js';
import { GlassSurface } from '../blur/glass.js';
import { Dock } from './dock.js';
import { TopBar } from './topBar.js';
import { addStrut } from './strut.js';
import { OverviewRoom } from './overviewRoom.js';
import { AppSwipes } from './appSwipes.js';
import { Osd } from './osd.js';
import { MinimizeEffect } from './minimizeEffect.js';
import { Spotlight } from './spotlight.js';
import { currentTheme, trackTheme } from '../utils/theme.js';
import { AppHotkeys } from './hotkeys.js';
import { ShowDesktopCorner, DesktopToggle } from './showDesktop.js';
import { attachLayoutMenu } from './layoutMenu.js';
import { attachPanelScroll } from './scrollActions.js';
import { WindowTracker, DYNAMIC_OPACITY_DISTANCE } from './windowTracker.js';

const AUTO_HIDE_SHORTCUT = 'toggle-auto-hide-shortcut';

// Keys that change the structure of the panel and need a full rebuild
const REBUILD_KEYS = [
    'layout-mode', 'multi-monitor', 'panel-position', 'panel-height', 'panel-margin',
    'auto-hide', 'auto-hide-mode', 'dynamic-opacity', 'show-workspace-indicator',
    'dock-icon-size', 'dock-magnification', 'dock-margin', 'dock-show-apps-button',
    'topbar-height', 'topbar-show-media',
    'dock-show-trash', 'dock-show-downloads', 'dock-show-documents',
    'panel-show-start-button', 'panel-taskbar-position', 'panel-clock-position',
    'panel-clock-stacked', 'panel-show-desktop-button', 'panel-style',
    'panel-hover-radius', 'panel-hover-inset',
];

// Stacked time/date needs room for two lines
const STACKED_CLOCK_MIN_HEIGHT = 34;

/**
 * Desktop panel for one monitor (Windows / dash-to-panel style):
 *   [start] [workspaces] [taskbar] ...... [tray] [status] [clock] [|]
 * The taskbar and the clock can move to the centre.
 */
class PanelInstance {
    constructor(monitorIndex, settings, animator, previewManager, badgeManager, shared = {}) {
        this._shared = shared;
        this._monitorIndex = monitorIndex;
        this._settings = settings;
        this._animator = animator;
        this._previewManager = previewManager;
        this._badgeManager = badgeManager;
        this._isPrimary = monitorIndex === Main.layoutManager.primaryIndex;

        this._panel = null;
        this._glass = null;
        this._taskbar = null;
        this._workspaceIndicator = null;
        this._systemIndicators = null;
        this._autoHideManager = null;
    }

    enable() {
        let monitor = Main.layoutManager.monitors[this._monitorIndex];
        if (!monitor) return;

        let panelHeight = this._settings.get('panel-height');
        let panelPosition = this._settings.get('panel-position');
        let panelMargin = this._settings.get('panel-margin');

        let yPos = panelPosition === 'TOP'
            ? monitor.y + panelMargin
            : monitor.y + monitor.height - panelHeight - panelMargin;

        this._glass = new GlassSurface(this._settings, {
            monitorIndex: this._monitorIndex,
            styleClass: 'fusion-panel',
            radius: this._settings.get('panel-border-radius'),
        });

        this._panel = this._glass.actor;
        this._panel.set({
            name: `fusionPanel-${this._monitorIndex}`,
            reactive: true,
            track_hover: true,
            x: monitor.x + panelMargin,
            y: yPos,
            width: monitor.width - (panelMargin * 2),
            height: panelHeight,
        });
        this._panel.add_style_class_name(panelPosition === 'TOP' ? 'top' : 'bottom');
        trackTheme(this._panel);
        this.updateStyle();

        // Overlay layout: the centre box is truly centred, whatever the
        // widths of the left and right boxes
        let box = new St.Widget({
            style_class: 'fusion-panel-box',
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
        });

        this._leftBox = new St.BoxLayout({
            style_class: 'fusion-panel-left',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.FILL,
            x_expand: true,
            y_expand: true,
        });

        this._centerBox = new St.BoxLayout({
            style_class: 'fusion-panel-center',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.FILL,
            x_expand: true,
            y_expand: true,
        });

        this._rightBox = new St.BoxLayout({
            style_class: 'fusion-panel-right',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.FILL,
            x_expand: true,
            y_expand: true,
        });

        // Dash-to-panel style: GNOME's own theme draws the tray, clock and
        // workspace dots, as it does for dash-to-panel (which reuses the
        // GNOME panel). The theme only styles them inside an actor named 'panel'
        let desktopStyle = this._settings.get('panel-style') === 'DESKTOP';
        if (desktopStyle) {
            this._panel.add_style_class_name('fusion-desktop-style');
            box.set({ name: 'panel' });
            box.set_style(`background-color: transparent; height: ${panelHeight}px;`);
        }

        box.add_child(this._leftBox);
        box.add_child(this._centerBox);
        box.add_child(this._rightBox);
        this._glass.setContent(box);

        let side = panelPosition === 'TOP' ? 'TOP' : 'BOTTOM';
        let centered = this._settings.get('panel-taskbar-position') === 'CENTER';
        let clockCentered = this._settings.get('panel-clock-position') === 'CENTER';

        // === Start button ===
        if (this._settings.get('panel-show-start-button')) {
            this._startButton = new St.Button({
                style_class: 'fusion-panel-start',
                child: new St.Icon({ icon_name: 'start-here-symbolic', style_class: 'fusion-panel-start-icon' }),
                y_align: Clutter.ActorAlign.CENTER,
                can_focus: true,
            });
            this._startButton.connect('clicked', () => {
                if (Main.overview.visible)
                    Main.overview.hide();
                else
                    Main.overview.showApps();
            });
            // With a centred taskbar it leads the apps in the middle (Windows 11)
            (centered ? this._centerBox : this._leftBox).add_child(this._startButton);
        }

        // GNOME's own workspace dots (primary monitor), or ours
        let gnomeDots = desktopStyle && this._isPrimary &&
            this._settings.get('show-workspace-indicator') && Main.panel.statusArea.activities;
        if (gnomeDots) {
            this._activitiesBox = new St.BoxLayout({ y_align: Clutter.ActorAlign.FILL });
            this._leftBox.add_child(this._activitiesBox);
        } else if (this._settings.get('show-workspace-indicator')) {
            this._workspaceIndicator = new WorkspaceIndicator(this._settings);
            this._workspaceIndicator.actor.y_align = Clutter.ActorAlign.CENTER;
            this._leftBox.add_child(this._workspaceIndicator.actor);
        }

        // Buttons extensions add left of or at the centre of GNOME's panel go
        // before and after the taskbar, like dash-to-panel
        let extrasBefore = new St.BoxLayout({ y_align: Clutter.ActorAlign.FILL });
        let extrasAfter = new St.BoxLayout({ y_align: Clutter.ActorAlign.FILL });
        this._leftBox.add_child(extrasBefore);

        // === Taskbar ===
        this._taskbar = new Taskbar(
            this._settings,
            this._previewManager,
            this._badgeManager,
            this._animator,
            {
                monitorIndex: this._monitorIndex, side: panelPosition,
                // Pinned and open apps run together, like dash-to-panel
                separator: !desktopStyle, desktopStyle,
                hoverStyle: desktopStyle ? this._hoverStyle() : null,
            }
        );
        this._taskbar.actor.y_align = desktopStyle
            ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER;
        (centered ? this._centerBox : this._leftBox).add_child(this._taskbar.actor);
        this._leftBox.add_child(extrasAfter);

        // === Tray, status, clock and notifications (primary monitor) ===
        if (this._isPrimary) {
            let stacked = this._settings.get('panel-clock-stacked') &&
                panelHeight >= STACKED_CLOCK_MIN_HEIGHT;
            this._systemIndicators = new SystemIndicators(this._settings, {
                layout: 'PANEL',
                // A centred taskbar takes the middle, so the clock stays right
                clockInCenter: clockCentered && !centered,
                stackedClock: stacked,
                nativeStyle: desktopStyle,
                activitiesTarget: gnomeDots ? this._activitiesBox : null,
                leftTarget: extrasBefore,
                centerTarget: extrasAfter,
            });
            // Full-height buttons: their menus open from the panel's edge
            this._systemIndicators.centerActor.y_align = Clutter.ActorAlign.FILL;
            this._systemIndicators.actor.y_align = Clutter.ActorAlign.FILL;
            this._centerBox.add_child(this._systemIndicators.centerActor);
            this._rightBox.add_child(this._systemIndicators.actor);
        }

        // === Show desktop: thin strip at the very end, like Windows ===
        if (this._settings.get('panel-show-desktop-button') && this._shared.desktopToggle) {
            this._desktopButton = new St.Button({
                style_class: 'fusion-panel-show-desktop',
                y_expand: true,
                y_align: Clutter.ActorAlign.FILL,
                accessible_name: 'Show Desktop',
            });
            this._desktopButton.connect('clicked', () => this._shared.desktopToggle.toggle());
            this._rightBox.add_child(this._desktopButton);
        }

        // Right-click on empty panel space: switch layout, settings
        this._detachMenu = attachLayoutMenu(this._panel, {
            side,
            settings: this._settings,
            openPrefs: this._shared.openPrefs,
        });

        attachPanelScroll(this._panel, this._settings, () => this.appButtons);

        // Reserve screen space unless the panel auto-hides, so maximized
        // windows don't end up underneath it
        Main.layoutManager.addChrome(this._panel, {
            affectsStruts: false,
            // Shown and hidden by AutoHideManager, in fullscreen too
            trackFullscreen: false,
        });
        this._glass.trackActor(this._panel);

        let rect = {
            x: monitor.x + panelMargin, y: yPos,
            width: monitor.width - panelMargin * 2, height: panelHeight,
        };
        if (!this._settings.get('auto-hide'))
            this._strut = addStrut(this._panel, rect);
        if (this._settings.get('dynamic-opacity')) {
            this._tracker = new WindowTracker(() => rect, DYNAMIC_OPACITY_DISTANCE,
                // GNOME's own tray and clock are white: a solid light panel hides them
                touching => this._glass.setSolid(
                    touching && !(desktopStyle && currentTheme() === 'light')));
            this._tracker.start();
        }

        this._autoHideManager = new AutoHideManager(
            this._panel, this._settings, this._animator,
            { monitor, position: panelPosition, getRect: () => rect }
        );
        this._autoHideManager.setHoldCheck(() =>
            this._previewManager?.isOpen || this._taskbar?.dragging);
        this._autoHideManager.enable();
        if (this._systemIndicators)
            this._undoReveal = revealForMenus(this._autoHideManager);

        // Entrance animation
        if (this._animator) {
            this._panel.hide();
            this._animator.animateShow(this._panel, panelPosition);
        }
    }

    updateStyle() {
        if (!this._glass) return;
        this._glass.setRadius(this._settings.get('panel-border-radius'));
        // An explicit colour overrides the theme tint
        let color = this._settings.get('panel-bg-color').trim();
        this._glass.setSurfaceStyle(color ? `background-color: ${color};` : '');
    }

    // Highlight shape of the app tiles (dash-to-panel style)
    _hoverStyle() {
        let inset = this._settings.get('panel-hover-inset');
        return `border-radius: ${this._settings.get('panel-hover-radius')}px; ` +
            `margin-top: ${inset}px; margin-bottom: ${inset}px;`;
    }

    get appButtons() {
        return this._taskbar?.buttons.filter(b => b.get_parent()) ?? [];
    }

    getPanelActor() {
        return this._panel;
    }

    getMonitorIndex() {
        return this._monitorIndex;
    }

    disable() {
        this._detachMenu?.();
        this._detachMenu = null;

        this._tracker?.destroy();
        this._tracker = null;

        this._undoReveal?.();
        this._undoReveal = null;
        this._autoHideManager?.disable();
        this._autoHideManager = null;
        this._strut?.destroy();
        this._strut = null;

        this._workspaceIndicator?.destroy();
        this._workspaceIndicator = null;

        this._taskbar?.destroy();
        this._taskbar = null;

        // Must run before the panel is destroyed so the indicators get handed back
        this._systemIndicators?.destroy();
        this._systemIndicators = null;

        if (this._panel) {
            Main.layoutManager.removeChrome(this._panel);
            this._panel = null;
        }

        // This is the bar itself: destroys it with everything on it
        this._glass?.destroy();
        this._glass = null;
    }
}


// ============================================
// Main Panel Manager (Multi-Monitor)
// ============================================
export class PanelManager {
    constructor(settings, extension = null) {
        this._settings = settings;
        this._extension = extension;
        this._panels = [];
        this._animator = null;
        this._previewManager = null;
        this._badgeManager = null;
        this._rebuildId = 0;
    }

    enable() {
        this._animator = new Animator(this._settings);
        this._previewManager = new WindowPreviewManager(this._settings, this._animator);
        this._badgeManager = new BadgeManager(this._settings);

        // Hide original GNOME panel and dash
        Main.panel.hide();
        Main.overview.dash.hide();

        // Shared by every panel, dock and the top bar
        this._desktopToggle = new DesktopToggle();
        this._shared = {
            dir: this._extension.dir,
            desktopToggle: this._desktopToggle,
            openSpotlight: () => this._spotlight.toggle(),
            openPrefs: () => this._extension?.openPreferences(),
            getAppButtons: () => this._primaryPanel()?.appButtons ?? [],
        };

        this._spotlight = new Spotlight(this._settings);
        this._spotlight.enable();

        this._buildPanels();

        // Background actors are recreated on monitor changes too, so wait for that first
        this._monitorsChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._queueRebuild());

        this._hotkeys = new AppHotkeys(() => this._primaryPanel()?.appButtons ?? []);
        this._showDesktop = new ShowDesktopCorner(this._desktopToggle);
        this.appSwipes = new AppSwipes(this._settings, this._shared.getAppButtons);
        this.appSwipes.enable();
        this._osd = new Osd(this._settings,
            index => this.docks.find(dock => dock.monitorIndex === index));
        this._osd.enable();
        this._syncExtras();

        Main.wm.addKeybinding(AUTO_HIDE_SHORTCUT, this._settings.gsettings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._settings.set('auto-hide', !this._settings.get('auto-hide')));

        this._settingsSignals = [
            ...this._settings.connectKeys(
                ['app-hotkeys', 'show-desktop-hot-corner'], () => this._syncExtras()),
            ...this._settings.connectKeys(REBUILD_KEYS, () => this._queueRebuild()),
            ...this._settings.connectKeys(
                ['panel-border-radius', 'panel-bg-color'],
                () => this._panels.forEach(p => p.updateStyle?.())),
        ];
    }

    _buildPanels() {
        let multiMonitor = this._settings.get('multi-monitor');
        let monitorCount = Main.layoutManager.monitors.length;
        let indexes = multiMonitor && monitorCount > 1
            ? [...Array(monitorCount).keys()]
            : [Main.layoutManager.primaryIndex];

        let dockMode = this._settings.get('layout-mode') === 'DOCK';

        if (dockMode) {
            this._topBar = new TopBar(this._settings, this._shared);
            this._topBar.enable();
        }

        for (let i of indexes) {
            let PanelClass = dockMode ? Dock : PanelInstance;
            let panel = new PanelClass(
                i, this._settings, this._animator,
                this._previewManager, this._badgeManager, this._shared
            );
            panel.enable();
            this._panels.push(panel);
        }

        if (dockMode && this._panels.length) {
            this._minimizeEffect = new MinimizeEffect(this._panels, this._desktopToggle);
            this._minimizeEffect.enable();
            this._overviewRoom = new OverviewRoom(this._settings, () => this._panels[0].height);
            this._overviewRoom.enable();
        }
    }

    _primaryPanel() {
        let primary = Main.layoutManager.primaryIndex;
        return this._panels.find(p => p._monitorIndex === primary) ?? this._panels[0];
    }

    // Features that don't depend on the panel layout
    _syncExtras() {
        if (this._settings.get('app-hotkeys'))
            this._hotkeys.enable();
        else
            this._hotkeys.disable();

        this._showDesktop.disable();
        if (this._settings.get('show-desktop-hot-corner'))
            this._showDesktop.enable();
    }

    get docks() {
        return this._panels.filter(p => p instanceof Dock);
    }

    _destroyPanels() {
        this._minimizeEffect?.disable();
        this._minimizeEffect = null;
        this._overviewRoom?.disable();
        this._overviewRoom = null;

        this._panels.forEach(p => p.disable());
        this._panels = [];

        this._topBar?.disable();
        this._topBar = null;
    }

    _queueRebuild() {
        if (this._rebuildId)
            return;

        this._rebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildId = 0;
            this._previewManager?.hidePreview();
            this._destroyPanels();
            this._buildPanels();
            // The corner follows the primary monitor
            this._syncExtras();
            return GLib.SOURCE_REMOVE;
        });
    }

    getPanelActor() {
        return this._panels[0]?.getPanelActor?.() || null;
    }

    disable() {
        if (this._rebuildId) {
            GLib.source_remove(this._rebuildId);
            this._rebuildId = 0;
        }

        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = null;
        }

        this._settings.disconnectIds(this._settingsSignals);
        this._settingsSignals = null;

        Main.wm.removeKeybinding(AUTO_HIDE_SHORTCUT);
        this._hotkeys?.disable();
        this._hotkeys = null;
        this._showDesktop?.disable();
        this._showDesktop = null;
        this.appSwipes?.disable();
        this.appSwipes = null;
        this._osd?.disable();
        this._osd = null;
        this._desktopToggle?.destroy();
        this._desktopToggle = null;

        this._destroyPanels();
        this._spotlight?.disable();
        this._spotlight = null;

        this._previewManager?.destroy();
        this._previewManager = null;

        this._badgeManager?.destroy();
        this._badgeManager = null;

        this._animator?.destroy();
        this._animator = null;

        Main.overview.dash.show();
        Main.panel.show();
    }
}
