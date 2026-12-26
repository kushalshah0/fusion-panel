import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Taskbar } from './taskbar.js';
import { DockItem } from './dockItem.js';
import { createTrashItem, createFolderStackItem } from './dockExtras.js';
import { Magnifier } from './magnifier.js';
import { AutoHideManager } from './autoHide.js';
import { attachLayoutMenu } from './layoutMenu.js';
import { attachPanelScroll } from './scrollActions.js';
import { GlassSurface } from '../blur/glass.js';
import { trackTheme } from '../utils/theme.js';

const SHRINK_DELAY_MS = 260;

// Taskbar that tells the dock when its icons change
class DockTaskbar extends Taskbar {
    constructor(dock, ...args) {
        super(...args);
        this._dock = dock;
    }

    _onRefreshed() {
        this._dock?.onItemsChanged();
    }
}

// Slides the dock with translation, so its real position can keep tracking
// its size (magnification headroom) while it animates
class DockAnimator {
    constructor(settings) {
        this._settings = settings;
    }

    animateShow(actor, _position, callback) {
        let duration = this._settings.get('animation-duration');
        actor.remove_transition('translation-y');
        if (!actor.visible) {
            actor.translation_y = actor.height;
            actor.show();
        }
        actor.ease({
            translation_y: 0,
            duration,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => callback?.(),
        });
    }

    animateHide(actor, _position, callback) {
        let duration = this._settings.get('animation-duration');
        actor.remove_transition('translation-y');
        actor.ease({
            translation_y: actor.height,
            duration,
            mode: Clutter.AnimationMode.EASE_IN_CUBIC,
            onComplete: () => {
                actor.hide();
                callback?.();
            },
        });
    }
}

// Keeps the dock centred at the bottom of its monitor as part of layout.
// Moving it from size-change handlers instead re-queues a relayout in the
// middle of the allocation pass, every frame while icons magnify.
const DockPlacement = GObject.registerClass(
class DockPlacement extends Clutter.Constraint {
    _init(monitor) {
        super._init();
        this._monitor = monitor;
    }

    vfunc_update_allocation(actor, box) {
        let m = this._monitor;
        let [width, height] = box.get_size();
        box.set_origin(
            Math.round(m.x + (m.width - width) / 2),
            m.y + m.height - height);
    }
});

/**
 * Floating, centred macOS-style dock for one monitor.
 *
 *   actor (input zone, grows upward while hovered to fit magnified icons)
 *   └── glass (rounded frosted surface, anchored to the bottom)
 *       └── box: [Show Applications] [apps…] [| extras]
 */
export class Dock {
    constructor(monitorIndex, settings, animator, previewManager, badgeManager, shared = {}) {
        this._shared = shared;
        this._monitorIndex = monitorIndex;
        this._settings = settings;
        this._animator = animator;
        this._previewManager = previewManager;
        this._badgeManager = badgeManager;
        this._extraItems = [];
        this._shrinkId = 0;
    }

    get actor() {
        return this._zone;
    }

    get monitor() {
        return this._monitor;
    }

    get iconSize() {
        return this._iconSize;
    }

    get maxScale() {
        return this._maxScale;
    }

    enable() {
        let monitor = Main.layoutManager.monitors[this._monitorIndex];
        if (!monitor) return;
        this._monitor = monitor;

        this._iconSize = this._settings.get('dock-icon-size');
        this._maxScale = Math.max(this._settings.get('dock-magnification'), 1);
        this._margin = this._settings.get('dock-margin');

        this._zone = new St.Widget({
            name: `fusionDock-${this._monitorIndex}`,
            style_class: 'fusion-dock-zone',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            track_hover: true,
        });
        // Not a margin on the dock itself: the theme takes those away again
        this._zone.set_style(`padding-bottom: ${this._margin}px;`);
        trackTheme(this._zone);

        this._glass = new GlassSurface(this._settings, {
            monitorIndex: this._monitorIndex,
            styleClass: 'fusion-dock',
        });
        this._glass.actor.set({
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.END,
            // Without it the layout centres the dock while there is room above it
            y_expand: true,
        });
        this._updateRadius();
        this._zone.add_child(this._glass.actor);

        this._box = new St.BoxLayout({
            style_class: 'fusion-dock-box',
            y_align: Clutter.ActorAlign.END,
        });
        this._glass.setContent(this._box);

        // === Items ===
        if (this._settings.get('dock-show-apps-button')) {
            this._showApps = new DockItem({
                iconName: 'view-app-grid-symbolic',
                label: 'Show Applications',
                iconSize: this._iconSize,
                maxScale: this._maxScale,
                styleClass: 'fusion-show-apps',
            });
            this._showApps.connect('activate', () => {
                if (Main.overview.visible)
                    Main.overview.hide();
                else
                    Main.overview.showApps();
            });
            this._box.add_child(this._showApps);
        }

        this._taskbar = new DockTaskbar(
            this,
            this._settings,
            this._previewManager,
            this._badgeManager,
            this._animator,
            {
                monitorIndex: this._monitorIndex,
                side: 'BOTTOM',
                iconSize: this._iconSize,
                iconMargin: 0,
                maxScale: this._maxScale,
            }
        );
        this._box.add_child(this._taskbar.actor);

        // Stacks and Trash after a separator, like macOS
        if (this._settings.get('dock-show-downloads')) {
            let item = createFolderStackItem(this, GLib.UserDirectory.DIRECTORY_DOWNLOAD,
                'Downloads', 'folder-download');
            if (item)
                this.addExtraItem(item);
        }
        if (this._settings.get('dock-show-documents')) {
            let item = createFolderStackItem(this, GLib.UserDirectory.DIRECTORY_DOCUMENTS,
                'Documents', 'folder-documents');
            if (item)
                this.addExtraItem(item);
        }
        if (this._settings.get('dock-show-trash'))
            this.addExtraItem(createTrashItem(this));

        // === Magnification ===
        this._magnifier = new Magnifier({
            reactiveActor: this._zone,
            getItems: () => this.magnifiableItems,
            getCenterX: () => this._monitor.x + this._monitor.width / 2,
            maxScale: this._maxScale,
            onApply: () => this._glass.followChange(),
        });

        // === Placement ===
        Main.layoutManager.addChrome(this._zone, {
            affectsStruts: false,
            // Shown and hidden by AutoHideManager, in fullscreen too
            trackFullscreen: false,
        });
        this._glass.trackActor(this._zone);

        this._zoneIds = [
            this._zone.connect('notify::hover', () => this._onHoverChanged()),
            this._zone.connect('notify::allocation', () => this._taskbar?.updateIconGeometries()),
        ];
        this._glassHeightId = this._glass.actor.connect('notify::height', () => this._updateStrut());

        if (!this._settings.get('auto-hide'))
            this._createStrut();

        this._settingsIds = this._settings.connectKeys(
            ['dock-border-radius'], () => this._updateRadius());

        // === Auto-hide ===
        this._autoHide = new AutoHideManager(
            this._zone, this._settings, new DockAnimator(this._settings),
            { monitor, position: 'BOTTOM', getRect: () => this._restRect() });
        this._autoHide.setHoldCheck(() =>
            this._previewManager?.isOpen || this._taskbar?.dragging);
        this._autoHide.enable();

        this._zone.add_constraint(new DockPlacement(monitor));

        // Right-click between icons: switch layout, settings
        this._detachMenu = attachLayoutMenu(this._zone, {
            side: 'BOTTOM',
            settings: this._settings,
            openPrefs: this._shared.openPrefs,
        });

        attachPanelScroll(this._zone, this._settings, () => this.appButtons);

        // Entrance
        this._zone.translation_y = 200;
        this._zone.ease({
            translation_y: 0,
            duration: 420,
            mode: Clutter.AnimationMode.EASE_OUT_BACK,
        });
    }

    // App icons in dock order, for Super+1..9
    get appButtons() {
        return this._taskbar?.buttons.filter(b => b.get_parent()) ?? [];
    }

    get magnifiableItems() {
        let items = [];
        if (this._showApps)
            items.push(this._showApps);
        if (this._taskbar)
            items.push(...this._taskbar.buttons.filter(b => b.get_parent()));
        items.push(...this._extraItems);
        return items;
    }

    // Extra dock items (trash, folders) go after a separator at the end
    addExtraItem(item) {
        if (this._extraItems.length === 0) {
            this._extraSeparator = new St.Widget({
                style_class: 'fusion-taskbar-separator fusion-dock-separator',
                y_align: Clutter.ActorAlign.CENTER,
            });
            this._box.add_child(this._extraSeparator);
        }
        this._extraItems.push(item);
        this._box.add_child(item);
        this.onItemsChanged();
    }

    // Where an icon is, in screen pixels; at the screen edge while the dock is hidden
    placeOf(item) {
        let m = this._monitor;
        let [x, y] = item.get_transformed_position();
        let width = Math.max(item.width, 1);
        if (!Number.isFinite(x))
            x = m.x + (m.width - width) / 2;
        return { x, width, y: this._zone.visible ? y + item.height / 2 : m.y + m.height };
    }

    onItemsChanged() {
        this._magnifier?.invalidate();
    }

    _updateRadius() {
        this._glass?.setRadius(this._settings.get('dock-border-radius'));
    }

    // Room above the dock for magnified icons, only while the pointer is over it
    _onHoverChanged() {
        if (this._shrinkId) {
            GLib.source_remove(this._shrinkId);
            this._shrinkId = 0;
        }

        if (this._zone.hover && this._maxScale > 1) {
            let headroom = Math.ceil(this._iconSize * (this._maxScale - 1)) + 8;
            this._zone.height = this._restHeight() + headroom;
        } else {
            this._shrinkId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SHRINK_DELAY_MS, () => {
                this._shrinkId = 0;
                if (this._zone && !this._zone.hover)
                    this._zone.height = -1;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _restHeight() {
        let [, natHeight] = this._glass.actor.get_preferred_height(-1);
        return natHeight + this._margin;
    }

    // From the edge of the screen, with the icons at their normal size
    get height() {
        return this._restHeight();
    }

    get isHidden() {
        return this._autoHide.isHidden;
    }

    get monitorIndex() {
        return this._monitorIndex;
    }

    // Calls back when it slides in; returns a function that ends that
    onRevealed(callback) {
        let id = this._zone.connect('notify::visible', zone => zone.visible && callback());
        return () => this._zone?.disconnect(id);
    }

    // Where the dock sits when shown, without magnification headroom
    _restRect() {
        let m = this._monitor;
        let width = this._glass.actor.width, height = this._restHeight();
        return { x: m.x + (m.width - width) / 2, y: m.y + m.height - height, width, height };
    }

    // Reserve space so maximized windows stop above the dock
    _createStrut() {
        this._strut = new Clutter.Actor({ reactive: false });
        Main.layoutManager.addChrome(this._strut, {
            affectsStruts: true,
            affectsInputRegion: false,
            trackFullscreen: true,
        });
        // Drag and drop picks non-reactive actors too: keep the strut under
        // the dock so drops reach the icons and the Trash
        this._strut.get_parent()?.set_child_below_sibling(this._strut, this._zone);
        this._updateStrut();
    }

    _updateStrut() {
        if (!this._strut || !this._monitor)
            return;

        let m = this._monitor;
        let height = Math.max(this._restHeight(), 1);
        this._strut.set_position(m.x, m.y + m.height - height);
        this._strut.set_size(m.width, height);
    }

    disable() {
        if (this._shrinkId) {
            GLib.source_remove(this._shrinkId);
            this._shrinkId = 0;
        }

        this._detachMenu?.();
        this._detachMenu = null;

        this._settings.disconnectIds(this._settingsIds);
        this._settingsIds = null;

        this._autoHide?.disable();
        this._autoHide = null;

        this._magnifier?.destroy();
        this._magnifier = null;

        this._taskbar?.destroy();
        this._taskbar = null;

        if (this._strut) {
            Main.layoutManager.removeChrome(this._strut);
            this._strut.destroy();
            this._strut = null;
        }

        if (this._zone) {
            this._zoneIds.forEach(id => this._zone.disconnect(id));
            this._glass.actor.disconnect(this._glassHeightId);
            Main.layoutManager.removeChrome(this._zone);
        }

        this._extraItems = [];
        this._glass?.destroy();
        this._glass = null;

        this._zone?.destroy();
        this._zone = null;
    }
}
