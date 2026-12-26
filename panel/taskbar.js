import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { AppContextMenu } from './contextMenu.js';
import { DragDropManager } from './dragDrop.js';
import { Tooltip } from './tooltip.js';
import { scrollStep } from './scrollActions.js';
import { iconColor } from '../utils/iconColor.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';

// Running dots per app, as in dash-to-panel
const MAX_DOTS = 4;

// Hovering a file drag over an icon this long brings the app forward
const SPRING_LOAD_MS = 700;

// ============================================
// Individual App Icon Button
// ============================================
export const AppIconButton = GObject.registerClass(
class AppIconButton extends St.Button {
    _init(app, settings, previewManager, badgeManager, animator, options) {
        super._init({
            style_class: 'fusion-app-button',
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.TWO | St.ButtonMask.THREE,
        });

        this._app = app;
        this._settings = settings;
        this._previewManager = previewManager;
        this._badgeManager = badgeManager;
        this._animator = animator;
        this._side = options.side ?? 'BOTTOM';
        this._monitorIndex = options.monitorIndex;
        this._contextMenu = null;
        this._tooltip = new Tooltip(this, () => this._app.get_name(), this._side);

        let iconSize = options.iconSize ?? settings.get('icon-size');
        this._iconSize = iconSize;

        // With magnification the icon is rendered at its largest size and scaled
        // down at rest, so it stays crisp when it grows
        this._maxScale = Math.max(options.maxScale ?? 1, 1);
        this._scale = 1;

        // Desktop panel (dash-to-panel look): full-height tiles with the
        // running indicator on the panel edge
        this._desktopStyle = !!options.desktopStyle;

        // Main container
        this._mainBox = this._desktopStyle
            ? new St.Widget({
                layout_manager: new Clutter.BinLayout(),
                width: iconSize + 20,
                y_expand: true,
            })
            : new St.BoxLayout({
                vertical: true,
                y_align: Clutter.ActorAlign.CENTER,
                x_align: Clutter.ActorAlign.CENTER,
            });
        if (this._desktopStyle) {
            this.add_style_class_name('fusion-desktop-button');
            this.y_expand = true;
        }

        // Icon container (for badge overlay)
        this._iconContainer = new St.Widget({
            style_class: 'fusion-app-icon-container',
            width: iconSize + 4,
            height: iconSize + 4,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        let renderSize = Math.round(iconSize * this._maxScale);
        this._icon = app.create_icon_texture(renderSize);
        this._icon.set_size(renderSize, renderSize);
        this._icon.set_pivot_point(0.5, 1.0);
        this._icon.set_position(
            Math.round((iconSize + 4 - renderSize) / 2),
            iconSize + 2 - renderSize);
        this._icon.set_scale(1 / this._maxScale, 1 / this._maxScale);
        this._iconContainer.add_child(this._icon);

        if (badgeManager && settings.get('show-app-badges')) {
            this._badgeWidget = badgeManager.createBadgeWidget(app.get_id());
            this._iconContainer.add_child(this._badgeWidget);
        }
        if (badgeManager && settings.get('show-app-progress')) {
            this._progressWidget = badgeManager.createProgressWidget(
                app.get_id(), Math.round(iconSize * 0.8));
            this._iconContainer.add_child(this._progressWidget);
        }
        this._positionOverlays();

        this._mainBox.add_child(this._iconContainer);

        // Running indicator
        this._indicator = new St.Widget({
            style_class: 'fusion-app-indicator',
            x_align: this._desktopStyle ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER,
            y_align: this._desktopStyle ? Clutter.ActorAlign.END : Clutter.ActorAlign.FILL,
            // BinLayout only honours the alignment of expanding children
            x_expand: this._desktopStyle,
            y_expand: this._desktopStyle,
        });
        this._mainBox.add_child(this._indicator);
        if (this._desktopStyle)
            this._buildDesktopIndicator();

        this.set_child(this._mainBox);
        this.set_style(`margin: 0 ${options.iconMargin ?? settings.get('icon-margin')}px;` +
            (options.hoverStyle ? ` ${options.hoverStyle}` : ''));

        this.updateRunningState();

        // === Event Handlers ===
        this.connect('clicked', (actor, button) => this._onClicked(button));
        this.connect('notify::hover', this._onHoverChanged.bind(this));
        this.connect('scroll-event', this._onScroll.bind(this));
        this.connect('destroy', this._onDestroy.bind(this));

        this._windowsChangedId = app.connect('windows-changed', () => {
            this.updateRunningState();
            this.queueIconGeometry();
            if (app.get_windows().length > 0)
                this._stopLaunchBounce();
        });

        // Minimize animations fly into this icon
        this._geometryId = 0;
        this.connect('notify::allocation', () => this.queueIconGeometry());

        // Pressed icons darken, like macOS
        this._pressEffect = new Clutter.BrightnessContrastEffect({ enabled: false });
        this._pressEffect.set_brightness(-0.25);
        this._icon.add_effect(this._pressEffect);
        this.connect('notify::pressed', () => {
            this._pressEffect.enabled = this.pressed;
        });

        // Drop target for drags from apps (files, text): spring-loading
        this._springId = 0;
        this._delegate = this;
    }

    // Dragging a file from an app over the icon brings that app's window
    // forward, so the file can be dropped into it (GNOME Shell only reports
    // the pointer position of such drags, never the dropped data)
    handleDragOver(source) {
        if (source !== Main.xdndHandler)
            return DND.DragMotionResult.CONTINUE;

        if (!this._springId && this._getWindows().length > 0) {
            this._springId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SPRING_LOAD_MS, () => {
                this._springId = 0;
                let [px, py] = global.get_pointer();
                let [x, y] = this.get_transformed_position();
                let [w, h] = this.get_transformed_size();
                if (px >= x && px < x + w && py >= y && py < y + h) {
                    let recent = [...this._getWindows()].sort((a, b) =>
                        b.get_user_time() - a.get_user_time())[0];
                    if (recent)
                        Main.activateWindow(recent);
                }
                return GLib.SOURCE_REMOVE;
            });
        }
        return DND.DragMotionResult.CONTINUE;
    }

    get app() {
        return this._app;
    }

    hideTooltip() {
        this._tooltip?.hide();
    }

    get baseIconSize() {
        return this._iconSize;
    }

    get magnification() {
        return this._scale;
    }

    // scale: 1 = rest, up to maxScale. Neighbours make room through the margins.
    setMagnification(scale, extraWidth = 0, iconShift = 0) {
        this._scale = Math.min(Math.max(scale, 1), this._maxScale);
        let visual = this._scale / this._maxScale;
        this._icon.set_scale(visual, visual);

        // Not margins: St resets those from CSS on every hover change
        this._iconContainer.width = this._iconSize + 4 + extraWidth;
        this._icon.translation_x = iconShift;

        this._positionOverlays();
        this._tooltip?.reposition(this._iconSize * (scale - 1));
    }

    // Badge follows the top-right corner of the (possibly magnified) icon,
    // the progress bar its bottom edge
    _positionOverlays() {
        let size = this._iconSize * this._scale;
        let center = (this._iconSize + 4) / 2 + this._icon.translation_x;
        let bottom = this._iconSize + 2;

        this._badgeWidget?.set_position(
            Math.round(center + size / 2 - 11),
            Math.round(bottom - size - 3));

        if (this._progressWidget) {
            this._progressWidget.set_scale(this._scale, this._scale);
            this._progressWidget.set_pivot_point(0.5, 1);
            this._progressWidget.set_position(
                Math.round(center - this._progressWidget.width / 2),
                Math.round(bottom - this._iconSize * 0.14 - 4));
        }
    }

    get icon() {
        return this._icon;
    }

    holds(win) {
        return this._getWindows().includes(win);
    }

    _onClicked(button) {
        if (button === Clutter.BUTTON_SECONDARY) {
            this._openContextMenu();
            return;
        }

        this._tooltip.hide();

        // Shift+click minimizes all of the app's windows
        if (button === Clutter.BUTTON_PRIMARY &&
            global.get_pointer()[2] & Clutter.ModifierType.SHIFT_MASK) {
            this._previewManager?.hidePreview();
            this._getWindows().forEach(w => w.minimize());
            return;
        }

        // Middle click always opens a new window
        if (button === Clutter.BUTTON_MIDDLE) {
            this._launchNew();
            return;
        }

        this._activate();
    }

    _launchNew() {
        let wasRunning = this._app.get_windows().length > 0;
        this._app.open_new_window(-1);

        if (wasRunning)
            this._animator?.animateBounce(this._iconContainer);
        else
            this._startLaunchBounce();
    }

    // Keep bouncing until the app shows a window (or give up after a while)
    _startLaunchBounce() {
        if (this._launching || !this._animator)
            return;

        // With animations off ease() completes instantly; don't loop on that
        if (!St.Settings.get().enable_animations)
            return;

        this._launching = true;
        this._launchTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
            this._launchTimeoutId = 0;
            this._stopLaunchBounce();
            return GLib.SOURCE_REMOVE;
        });

        let height = Math.round(this._iconSize * 0.45);
        let bounce = () => {
            if (!this._launching)
                return;
            this._animator.bounceOnce(this._iconContainer, height, bounce);
        };
        bounce();
    }

    _stopLaunchBounce() {
        this._launching = false;
        if (this._launchTimeoutId) {
            GLib.source_remove(this._launchTimeoutId);
            this._launchTimeoutId = 0;
        }
    }

    queueIconGeometry() {
        if (this._geometryId)
            return;

        this._geometryId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this._geometryId = 0;
            this._updateIconGeometry();
            return GLib.SOURCE_REMOVE;
        });
    }

    _updateIconGeometry() {
        if (!this.get_stage() || !this.mapped)
            return;

        let [x, y] = this._iconContainer.get_transformed_position();
        let [width, height] = this._iconContainer.get_transformed_size();
        if (!Number.isFinite(x) || width <= 0)
            return;

        let rect = new Mtk.Rectangle({
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(width),
            height: Math.round(height),
        });
        this._getWindows().forEach(win => win.set_icon_geometry(rect));
    }

    // Super+N: like a click, but never opens the preview popup
    activateFromKeyboard() {
        let windows = this._getWindows();
        if (windows.length > 0 && this._settings.get('click-action') === 'PREVIEW') {
            let recent = [...windows].sort((a, b) =>
                b.get_user_time() - a.get_user_time())[0];
            Main.activateWindow(recent);
            return;
        }
        this._activate();
    }

    _activate() {
        let windows = this.cycleWindows;
        let action = this._settings.get('click-action');

        if (windows.length === 0) {
            this._launchNew();
            return;
        }

        switch (action) {
            case 'TOGGLE': {
                let focusedWindow = global.display.get_focus_window();
                if (focusedWindow && windows.includes(focusedWindow)) {
                    if (windows.length > 1) {
                        let idx = windows.indexOf(focusedWindow);
                        Main.activateWindow(windows[(idx + 1) % windows.length]);
                    } else {
                        focusedWindow.minimize();
                    }
                } else {
                    // Most recently used first
                    let recent = [...windows].sort((a, b) =>
                        b.get_user_time() - a.get_user_time())[0];
                    Main.activateWindow(recent);
                }
                break;
            }

            case 'CYCLE': {
                let focused = global.display.get_focus_window();
                let currentIdx = windows.indexOf(focused);
                Main.activateWindow(windows[(currentIdx + 1) % windows.length]);
                break;
            }

            // Through every window once, then minimize them all
            case 'CYCLE_MIN': {
                let focused = global.display.get_focus_window();
                if (!windows.includes(focused)) {
                    this._cycleStart = [...windows].sort((a, b) =>
                        b.get_user_time() - a.get_user_time())[0];
                    Main.activateWindow(this._cycleStart);
                    break;
                }
                if (!windows.includes(this._cycleStart))
                    this._cycleStart = focused;
                let next = windows[(windows.indexOf(focused) + 1) % windows.length];
                if (next === this._cycleStart) {
                    this._cycleStart = null;
                    windows.forEach(w => w.minimize());
                } else {
                    Main.activateWindow(next);
                }
                break;
            }

            case 'PREVIEW':
                this._previewManager?.showPreview(this._app, this, { immediate: true });
                break;

            case 'LAUNCH':
                this._launchNew();
                break;

            default:
                Main.activateWindow(windows[0]);
        }

        if (action !== 'PREVIEW')
            this._previewManager?.hidePreview();

        this._badgeManager?.clearBadge(this._app.get_id());
    }

    _openContextMenu() {
        if (!this._settings.get('show-context-menu')) return;

        this._tooltip.hide();
        this._previewManager?.hidePreview();

        if (!this._contextMenu)
            this._contextMenu = new AppContextMenu(this, this._app, this._settings, this._side);

        this._contextMenu.popup();
    }

    // Name label first; for running apps the preview replaces it after a moment
    _onHoverChanged() {
        if (this.hover) {
            this._tooltip.show();
            if (this._getWindows().length > 0)
                this._previewManager?.showPreview(this._app, this);
        } else {
            this._previewManager?.cancelShow();
            this._tooltip.hide();
        }
    }

    _onScroll(actor, event) {
        let windows = this.cycleWindows;
        let step = scrollStep(event);
        if (windows.length <= 1 || step === 0) return Clutter.EVENT_PROPAGATE;

        let currentIdx = Math.max(windows.indexOf(global.display.get_focus_window()), 0);
        Main.activateWindow(windows[(currentIdx + step + windows.length) % windows.length]);
        return Clutter.EVENT_STOP;
    }

    // Windows of this app that belong on this taskbar
    _getWindows() {
        return filterWindows(this._app, this._settings, this._monitorIndex);
    }

    // How far the icon rises above the button when fully magnified (dock)
    get magnifiedRise() {
        return this._iconSize * (this._maxScale - 1);
    }

    // GNOME sorts windows by last use, which changes with every switch and
    // would only ever alternate between two: cycle in opening order instead
    get cycleWindows() {
        return this._getWindows().sort((a, b) =>
            a.get_stable_sequence() - b.get_stable_sequence());
    }

    updateRunningState() {
        let windows = this._getWindows();
        let count = windows.length;
        let focusedWindow = global.display.get_focus_window();
        let isFocused = count > 0 && focusedWindow && windows.includes(focusedWindow);

        // The dot keeps its space (so icons stay aligned) and fades in and out
        let running = count > 0;
        if (this._isRunning === undefined) {
            this._indicator.opacity = running ? 255 : 0;
        } else if (running !== this._isRunning) {
            this._indicator.ease({
                opacity: running ? 255 : 0,
                duration: 300,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
        this._isRunning = running;
        this._setClass('running', count > 0);
        this._setClass('focused', isFocused);
        this._setClass('multi-window', count > 1);

        // Switched to another app: the next click starts a new cycle
        if (focusedWindow && !isFocused)
            this._cycleStart = null;

        let color = this._settings.get('indicator-icon-color') ? iconColor(this._app) : null;
        let style = color ? `background-color: rgb(${color});` : null;
        if (this._desktopStyle)
            this._syncDesktopIndicator(count, isFocused, style);
        else
            this._indicator.set_style(style);
    }

    // Dash-to-panel look: a dot per window (up to four), or a bar across the
    // whole tile for the focused app
    _buildDesktopIndicator() {
        this._indicator.layout_manager = new Clutter.BinLayout();
        this._bar = new St.Widget({
            style_class: 'fusion-desktop-bar', x_expand: true, y_expand: true, scale_x: 0,
        });
        this._bar.set_pivot_point(0.5, 0.5);
        this._dots = new St.BoxLayout({
            style_class: 'fusion-desktop-dots', x_expand: true, x_align: Clutter.ActorAlign.CENTER,
        });
        this._indicator.add_child(this._bar);
        this._indicator.add_child(this._dots);
    }

    _syncDesktopIndicator(count, isFocused, style) {
        let dots = Math.min(count, MAX_DOTS);
        while (this._dots.get_n_children() > dots)
            this._dots.get_last_child().destroy();
        while (this._dots.get_n_children() < dots)
            this._dots.add_child(new St.Widget({ style_class: 'fusion-desktop-dot' }));

        this._bar.set_style(style);
        this._dots.get_children().forEach(dot => dot.set_style(style));

        if (!!isFocused === this._barShown)
            return;
        this._barShown = !!isFocused;
        this._dots.visible = false;
        this._bar.ease({
            scale_x: isFocused ? 1 : 0,
            duration: 200,
            mode: Clutter.AnimationMode.EASE_IN_OUT_CUBIC,
            onComplete: () => (this._dots.visible = !isFocused),
        });
    }

    _setClass(name, enabled) {
        if (enabled) {
            this.add_style_class_name(name);
            this._indicator.add_style_class_name(name);
        } else {
            this.remove_style_class_name(name);
            this._indicator.remove_style_class_name(name);
        }
    }

    // For drag and drop
    getDragActor() {
        return this._app.create_icon_texture(this._iconSize);
    }

    getDragActorSource() {
        return this._icon;
    }

    getApp() {
        return this._app;
    }

    _onDestroy() {
        this._stopLaunchBounce();
        if (this._springId) {
            GLib.source_remove(this._springId);
            this._springId = 0;
        }
        if (this._progressWidget) {
            this._badgeManager?.releaseBadgeWidget(this._progressWidget);
            this._progressWidget = null;
        }
        if (this._geometryId) {
            GLib.source_remove(this._geometryId);
            this._geometryId = 0;
        }

        if (this._windowsChangedId) {
            this._app.disconnect(this._windowsChangedId);
            this._windowsChangedId = 0;
        }

        this._tooltip?.destroy();
        this._tooltip = null;

        if (this._badgeWidget) {
            this._badgeManager?.releaseBadgeWidget(this._badgeWidget);
            this._badgeWidget = null;
        }

        this._contextMenu?.destroy();
        this._contextMenu = null;
    }
});

// Windows of an app that should count on a given taskbar
export function filterWindows(app, settings, monitorIndex) {
    let windows = app.get_windows().filter(w => !w.skip_taskbar);

    if (settings.get('isolate-workspaces')) {
        let ws = global.workspace_manager.get_active_workspace();
        windows = windows.filter(w => w.get_workspace() === ws || w.is_on_all_workspaces());
    }

    if (settings.get('isolate-monitors') && monitorIndex !== undefined)
        windows = windows.filter(w => w.get_monitor() === monitorIndex);

    return windows;
}


// ============================================
// Main Taskbar
// ============================================
export class Taskbar {
    constructor(settings, previewManager, badgeManager, animator, options = {}) {
        this._settings = settings;
        this._previewManager = previewManager;
        this._badgeManager = badgeManager;
        this._animator = animator;
        this._options = options;
        this._appButtons = new Map();
        this._runningOrder = [];
        this._refreshId = 0;
        this._dragDropManager = null;

        this.actor = new St.BoxLayout({
            style_class: 'fusion-taskbar',
            y_align: Clutter.ActorAlign.CENTER,
            x_align: Clutter.ActorAlign.START,
        });

        this._separator = new St.Widget({
            style_class: 'fusion-taskbar-separator',
            y_align: Clutter.ActorAlign.CENTER,
        });

        if (this._settings.get('enable-drag-drop'))
            this._dragDropManager = new DragDropManager(this, this._settings);

        this._refresh();
        this._built = true;

        let appSystem = Shell.AppSystem.get_default();
        let favorites = AppFavorites.getAppFavorites();

        this._signals = [
            [favorites, favorites.connect('changed', () => this._queueRefresh())],
            [appSystem, appSystem.connect('app-state-changed', () => this._queueRefresh())],
            [global.display, global.display.connect('notify::focus-window',
                () => this._updateAllStates())],
            [global.display, global.display.connect('window-entered-monitor',
                () => this._queueRefresh())],
            [global.workspace_manager, global.workspace_manager.connect('workspace-switched',
                () => this._queueRefresh())],
        ];

        this._settingsSignals = [
            ...this._settings.connectKeys(
                ['show-favorites', 'show-running-apps', 'isolate-workspaces', 'isolate-monitors'],
                () => this._queueRefresh()),
            // Size changes need fresh icons
            ...this._settings.connectKeys(
                ['icon-size', 'icon-margin', 'show-app-badges', 'show-app-progress',
                    'indicator-icon-color'],
                () => this._rebuild()),
        ];
    }

    // In on-screen order (a re-pinned app is last in the map, not in the bar);
    // icons still animating out aren't in the map, so they're skipped
    get buttons() {
        let live = new Set(this._appButtons.values());
        return this.actor?.get_children().filter(c => live.has(c)) ?? [];
    }

    // An icon is being dragged
    get dragging() {
        return !!this._dragDropManager?.dragging;
    }

    // Coalesce bursts of signals (an app start emits several) into one update
    _queueRefresh() {
        if (this._refreshId)
            return;

        this._refreshId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._refreshId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _rebuild() {
        this._appButtons.forEach(btn => btn.destroy());
        this._appButtons.clear();
        this._built = false;
        this._refresh();
        this._built = true;
    }

    _refresh() {
        if (!this.actor)
            return;

        let favorites = this._settings.get('show-favorites')
            ? AppFavorites.getAppFavorites().getFavorites()
            : [];
        let favoriteIds = new Set(favorites.map(app => app.get_id()));

        let running = this._settings.get('show-running-apps')
            ? this._getRunningApps().filter(app => !favoriteIds.has(app.get_id()))
            : [];

        let wanted = new Set([...favorites, ...running].map(app => app.get_id()));

        // Remove buttons that are no longer wanted
        for (let [id, button] of this._appButtons) {
            if (!wanted.has(id)) {
                this._appButtons.delete(id);
                this._removeButton(button);
            }
        }

        // Add new buttons and put everything in order, without recreating existing ones
        let previous = null;
        let place = actor => {
            if (actor.get_parent() !== this.actor)
                this.actor.add_child(actor);

            if (previous)
                this.actor.set_child_above_sibling(actor, previous);
            else
                this.actor.set_child_below_sibling(actor, null);
            previous = actor;
        };

        favorites.forEach(app => place(this._getOrCreateButton(app)));

        // The desktop panel runs pinned and open apps together (dash-to-panel)
        if (favorites.length > 0 && running.length > 0 && this._options.separator !== false) {
            place(this._separator);
        } else if (this._separator.get_parent()) {
            this.actor.remove_child(this._separator);
        }

        running.forEach(app => place(this._getOrCreateButton(app)));

        this._updateAllStates();
        this._onRefreshed();
    }

    _getOrCreateButton(app) {
        let id = app.get_id();
        let button = this._appButtons.get(id);

        if (!button) {
            button = new AppIconButton(
                app,
                this._settings,
                this._previewManager,
                this._badgeManager,
                this._animator,
                this._options
            );
            this._appButtons.set(id, button);
            this._dragDropManager?.makeDraggable(button);
            this._onButtonAdded(button);
        }

        return button;
    }

    // New icons grow in, except during the first build
    _onButtonAdded(button) {
        // On stage first: the animation measures it; _refresh then orders it
        this.actor.add_child(button);
        if (this._built)
            this._animator?.animateItemIn(button);
    }

    // Hook for the dock
    _onRefreshed() {}

    _removeButton(button) {
        button.hideTooltip();
        if (this._animator)
            this._animator.animateItemOut(button, () => button.destroy());
        else
            button.destroy();
    }

    // Window minimize targets follow the icons when the bar moves or resizes
    updateIconGeometries() {
        this._appButtons?.forEach(btn => btn.queueIconGeometry());
    }

    // Running apps in a stable, launch-based order so icons don't jump around
    _getRunningApps() {
        let running = Shell.AppSystem.get_default().get_running();
        let runningIds = new Set(running.map(app => app.get_id()));

        this._runningOrder = this._runningOrder.filter(id => runningIds.has(id));

        let firstSeen = app => Math.min(
            ...app.get_windows().map(w => w.get_stable_sequence()), Number.MAX_SAFE_INTEGER);

        running
            .filter(app => !this._runningOrder.includes(app.get_id()))
            .sort((a, b) => firstSeen(a) - firstSeen(b))
            .forEach(app => this._runningOrder.push(app.get_id()));

        return running
            .filter(app => filterWindows(app, this._settings, this._options.monitorIndex).length > 0)
            .sort((a, b) =>
                this._runningOrder.indexOf(a.get_id()) - this._runningOrder.indexOf(b.get_id()));
    }

    _updateAllStates() {
        this._appButtons.forEach(btn => btn.updateRunningState());
    }

    destroy() {
        if (this._refreshId) {
            GLib.source_remove(this._refreshId);
            this._refreshId = 0;
        }

        this._signals?.forEach(([source, id]) => {
            try { source.disconnect(id); } catch (e) {}
        });
        this._signals = null;

        this._settings.disconnectIds(this._settingsSignals);
        this._settingsSignals = null;

        this._dragDropManager?.destroy();
        this._dragDropManager = null;

        this._appButtons?.clear();
        this._appButtons = null;

        this._separator?.destroy();
        this.actor?.destroy();
        this.actor = null;
        this._separator = null;
    }
}
