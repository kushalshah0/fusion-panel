import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { SystemIndicators } from './systemIndicators.js';
import { AutoHideManager, revealForMenus } from './autoHide.js';
import { addStrut } from './strut.js';
import { Animator } from '../animations/animator.js';
import { AppContextMenu } from './contextMenu.js';
import { MediaIndicator } from './mediaIndicator.js';
import { attachLayoutMenu } from './layoutMenu.js';
import { attachPanelScroll } from './scrollActions.js';
import { WindowTracker, DYNAMIC_OPACITY_DISTANCE } from './windowTracker.js';
import { GlassSurface } from '../blur/glass.js';
import { trackTheme } from '../utils/theme.js';

/**
 * Thin translucent bar at the top of the primary monitor (macOS menu bar style):
 *   [logo] [App Name] [window title] ............ [now playing] [tray] [status] [clock]
 */
export class TopBar {
    constructor(settings, shared = {}) {
        this._settings = settings;
        this._shared = shared;
        this._monitorIndex = Main.layoutManager.primaryIndex;
        this._focusWindow = null;
        this._titleId = 0;
        this._appMenu = null;
    }

    enable() {
        let monitor = Main.layoutManager.primaryMonitor;
        let height = this._settings.get('topbar-height');

        this._glass = new GlassSurface(this._settings, {
            monitorIndex: this._monitorIndex,
            styleClass: 'fusion-topbar',
        });
        this.actor = this._glass.actor;
        this.actor.set({
            name: 'fusionTopBar',
            reactive: true,
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height,
        });
        trackTheme(this.actor);

        let box = new St.BoxLayout({
            style_class: 'fusion-topbar-box',
            x_expand: true,
            y_expand: true,
        });
        this._glass.setContent(box);

        // === Left: logo, app name, window title ===
        let left = new St.BoxLayout({
            style_class: 'fusion-topbar-left',
            x_expand: true,
        });
        box.add_child(left);

        this._logo = new St.Button({
            style_class: 'fusion-topbar-button fusion-topbar-logo',
            child: new St.Icon({ icon_name: 'start-here-symbolic', style_class: 'fusion-topbar-logo-icon' }),
        });
        this._logo.connect('clicked', () => Main.overview.toggle());
        left.add_child(this._logo);

        this._appButton = new St.Button({
            style_class: 'fusion-topbar-button fusion-topbar-app',
        });
        this._appLabel = new St.Label({
            style_class: 'fusion-topbar-app-name',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._appButton.set_child(this._appLabel);
        this._appButton.connect('clicked', () => this._openAppMenu());
        left.add_child(this._appButton);

        this._titleLabel = new St.Label({
            style_class: 'fusion-topbar-title',
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._titleLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        left.add_child(this._titleLabel);

        // === Right: now playing, status icons, clock ===
        let right = new St.BoxLayout({
            style_class: 'fusion-topbar-right',
            y_align: Clutter.ActorAlign.FILL,
            x_align: Clutter.ActorAlign.END,
        });
        box.add_child(right);

        if (this._settings.get('topbar-show-media')) {
            this._media = new MediaIndicator();
            right.add_child(this._media.actor);
        }

        this._systemIndicators = new SystemIndicators(this._settings, {
            layout: 'DOCK',
        });
        this._systemIndicators.actor.y_align = Clutter.ActorAlign.FILL;
        right.add_child(this._systemIndicators.actor);

        Main.layoutManager.addChrome(this.actor, {
            affectsStruts: false,
            trackFullscreen: false,
        });
        this._glass.trackActor(this.actor);
        this._glass.followInput(this.actor);
        let rect = { x: monitor.x, y: monitor.y, width: monitor.width, height };
        if (!this._settings.get('auto-hide'))
            this._strut = addStrut(this.actor, rect);

        this._autoHide = new AutoHideManager(this.actor, this._settings, new Animator(this._settings),
            { monitor, position: 'TOP', getRect: () => rect });
        this._autoHide.enable();
        this._undoReveal = revealForMenus(this._autoHide);

        this._detachMenu = attachLayoutMenu(this.actor, {
            side: 'TOP',
            settings: this._settings,
            openPrefs: this._shared.openPrefs,
        });

        attachPanelScroll(this.actor, this._settings, this._shared.getAppButtons);

        if (this._settings.get('dynamic-opacity')) {
            this._tracker = new WindowTracker(
                () => ({ x: monitor.x, y: monitor.y, width: monitor.width, height }),
                DYNAMIC_OPACITY_DISTANCE, touching => this._glass.setSolid(touching));
            this._tracker.start();
        }

        // === Focus tracking ===
        let tracker = Shell.WindowTracker.get_default();
        this._signals = [
            [global.display, global.display.connect('notify::focus-window', () => this._sync())],
            [tracker, tracker.connect('notify::focus-app', () => this._sync())],
            [Main.overview, Main.overview.connect('showing', () => this._sync())],
            [Main.overview, Main.overview.connect('hidden', () => this._sync())],
        ];
        this._settingsIds = this._settings.connectKeys(
            ['topbar-show-window-title'], () => this._sync());

        this._sync();
    }

    _focusedApp() {
        if (Main.overview.visible)
            return null;
        return Shell.WindowTracker.get_default().focus_app;
    }

    _sync() {
        let window = Main.overview.visible ? null : global.display.focus_window;
        // Something of the shell has the keyboard for a moment, a dialog for example:
        // the app stays the current one, as on a Mac
        if (!window && !Main.overview.visible && this._focusWindow && global.stage.get_key_focus())
            return;
        this._watchTitle(window);

        let app = this._focusedApp();
        let name = Main.overview.visible
            ? 'Overview'
            : app?.get_name() ?? 'Desktop';

        // Quick crossfade when the focused app changes
        if (this._appLabel.text !== name) {
            this._appLabel.text = name;
            this._appLabel.remove_all_transitions();
            this._appLabel.opacity = 80;
            this._appLabel.ease({
                opacity: 255,
                duration: 180,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }

        let title = window?.get_title() ?? '';
        let showTitle = this._settings.get('topbar-show-window-title') &&
            title && title !== app?.get_name();
        this._titleLabel.text = showTitle ? title : '';
        this._titleLabel.visible = !!showTitle;
    }

    _watchTitle(window) {
        if (window === this._focusWindow)
            return;

        if (this._focusWindow && this._titleId) {
            try { this._focusWindow.disconnect(this._titleId); } catch (e) {}
        }
        this._titleId = 0;
        this._focusWindow = window;

        if (window)
            this._titleId = window.connect('notify::title', () => this._sync());
    }

    _openAppMenu() {
        let app = this._focusedApp();
        if (!app)
            return;

        this._appMenu?.destroy();
        this._appMenu = new AppContextMenu(this._appButton, app, this._settings, 'TOP');
        this._appMenu.menu.connect('open-state-changed', (menu, open) => (this._appButton.checked = open));
        this._appMenu.popup();
    }

    disable() {
        this._undoReveal?.();
        this._undoReveal = null;
        this._autoHide?.disable();
        this._autoHide = null;
        this._strut?.destroy();
        this._strut = null;

        this._detachMenu?.();
        this._detachMenu = null;

        this._tracker?.destroy();
        this._tracker = null;

        this._signals?.forEach(([source, id]) => {
            try { source.disconnect(id); } catch (e) {}
        });
        this._signals = null;

        this._settings.disconnectIds(this._settingsIds);
        this._settingsIds = null;

        this._watchTitle(null);

        this._appMenu?.destroy();
        this._appMenu = null;

        this._media?.destroy();
        this._media = null;

        // Hand the indicators back before our actors are destroyed
        this._systemIndicators?.destroy();
        this._systemIndicators = null;

        if (this.actor) {
            Main.layoutManager.removeChrome(this.actor);
            this.actor = null;
        }

        this._glass?.destroy();
        this._glass = null;
    }
}
