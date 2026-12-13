import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Taskbar } from './taskbar.js';
import { WorkspaceIndicator } from './workspaceIndicator.js';
import { SystemIndicators } from './systemIndicators.js';
import { WindowPreviewManager } from './windowPreview.js';
import { BadgeManager } from './appBadge.js';
import { AutoHideManager } from './autoHide.js';
import { Animator } from '../animations/animator.js';
import { GlassSurface } from '../blur/glass.js';
import { Dock } from './dock.js';
import { TopBar } from './topBar.js';
import { trackTheme } from '../utils/theme.js';
import { AppHotkeys } from './hotkeys.js';
import { ShowDesktopCorner } from './showDesktop.js';

// Keys that change the structure of the panel and need a full rebuild
const REBUILD_KEYS = [
    'layout-mode', 'multi-monitor', 'panel-position', 'panel-height', 'panel-margin',
    'auto-hide', 'show-workspace-indicator',
    'dock-icon-size', 'dock-magnification', 'dock-margin', 'dock-show-apps-button',
    'topbar-height', 'topbar-show-media',
    'dock-show-trash', 'dock-show-downloads', 'dock-show-documents',
];

// Single monitor panel instance (classic full-width bar)
class PanelInstance {
    constructor(monitorIndex, settings, animator, previewManager, badgeManager) {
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

        let box = new St.BoxLayout({
            style_class: 'fusion-panel-box',
            x_expand: true,
            y_expand: true,
        });

        this._leftBox = new St.BoxLayout({
            style_class: 'fusion-panel-left',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });

        this._centerBox = new St.BoxLayout({
            style_class: 'fusion-panel-center',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });

        this._rightBox = new St.BoxLayout({
            style_class: 'fusion-panel-right',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });

        box.add_child(this._leftBox);
        box.add_child(this._centerBox);
        box.add_child(this._rightBox);
        this._glass.setContent(box);

        // === Components ===

        if (this._settings.get('show-workspace-indicator')) {
            this._workspaceIndicator = new WorkspaceIndicator(this._settings);
            this._leftBox.add_child(this._workspaceIndicator.actor);
        }

        this._taskbar = new Taskbar(
            this._settings,
            this._previewManager,
            this._badgeManager,
            this._animator,
            { monitorIndex: this._monitorIndex, side: panelPosition }
        );
        this._leftBox.add_child(this._taskbar.actor);

        // System indicators (primary monitor only)
        if (this._isPrimary) {
            this._systemIndicators = new SystemIndicators(this._settings);
            this._centerBox.add_child(this._systemIndicators.centerActor);
            this._rightBox.add_child(this._systemIndicators.actor);
        }

        // Reserve screen space unless the panel auto-hides, so maximized
        // windows don't end up underneath it
        Main.layoutManager.addChrome(this._panel, {
            affectsStruts: !this._settings.get('auto-hide'),
            trackFullscreen: true,
        });
        this._glass.trackActor(this._panel);

        this._autoHideManager = new AutoHideManager(
            this._panel, null, this._settings, this._animator, this._monitorIndex
        );
        this._autoHideManager.setPopupCheck(() => this._previewManager?.isOpen);
        this._autoHideManager.enable();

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
        this._autoHideManager?.disable();
        this._autoHideManager = null;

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

        this._glass?.destroy();
        this._glass = null;
    }
}


// ============================================
// Main Panel Manager (Multi-Monitor)
// ============================================
export class PanelManager {
    constructor(settings) {
        this._settings = settings;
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

        this._buildPanels();

        // Background actors are recreated on monitor changes too, so wait for that first
        this._monitorsChangedId = Main.layoutManager.connect(
            'monitors-changed', () => this._queueRebuild());

        this._hotkeys = new AppHotkeys(() => this._primaryPanel()?.appButtons ?? []);
        this._showDesktop = new ShowDesktopCorner();
        this._syncExtras();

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
            this._topBar = new TopBar(this._settings);
            this._topBar.enable();
        }

        for (let i of indexes) {
            let PanelClass = dockMode ? Dock : PanelInstance;
            let panel = new PanelClass(
                i, this._settings, this._animator,
                this._previewManager, this._badgeManager
            );
            panel.enable();
            this._panels.push(panel);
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

        this._hotkeys?.disable();
        this._hotkeys = null;
        this._showDesktop?.disable();
        this._showDesktop = null;

        this._destroyPanels();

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
