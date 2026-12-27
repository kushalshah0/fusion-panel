import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GnomeDesktop from 'gi://GnomeDesktop';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// GNOME 45 has the older name
const CHILD_ADDED = GObject.signal_lookup('child-added', Clutter.Actor.$gtype)
    ? 'child-added' : 'actor-added';

/**
 * Borrows GNOME's (hidden) top panel: its left, centre and right boxes move
 * over whole, as dash-to-panel does. Extensions keep adding and removing their
 * indicators in those boxes at any time, and they show up here in place.
 *
 * The workspace dots, clock and system menu are placed on their own:
 * PANEL layout: tray, clock (or in `centerActor`), system menu.
 * DOCK layout:  tray, system menu, `beforeClock`, clock (macOS style).
 */
export class SystemIndicators {
    constructor(settings, {
        layout = 'PANEL', clockInCenter = true, stackedClock = false,
        nativeStyle = false, activitiesTarget = null,
        leftTarget = null, centerTarget = null, beforeClock = [],
    } = {}) {
        this._settings = settings;
        this._layout = layout;
        // Inside a container named 'panel', GNOME's own theme styles the
        // buttons (as with dash-to-panel), so ours must stay out of the way
        let styleClass = nativeStyle ? 'fusion-system-indicators-native' : 'fusion-system-indicators';
        this._clockInCenter = layout === 'PANEL' && clockInCenter;

        this.centerActor = new St.BoxLayout({
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.actor = new St.BoxLayout({
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._beforeClock = beforeClock;
        this._takeBoxes(activitiesTarget, leftTarget ?? this.actor, centerTarget ?? this.actor);

        if (stackedClock)
            this._stackClock();

        if (this._layout === 'PANEL')
            this._syncMainPanelPosition();
    }

    // Windows-style clock: time over date, inside GNOME's own clock button so
    // it still opens the calendar and notifications
    _stackClock() {
        let dateMenu = Main.panel.statusArea.dateMenu;
        let display = dateMenu?._clockDisplay;
        let parent = display?.get_parent();
        if (!parent)
            return;

        this._clockDisplay = display;
        this._stackedClock = new St.BoxLayout({
            vertical: true,
            style_class: 'fusion-stacked-clock',
            y_align: Clutter.ActorAlign.CENTER,
        });
        let time = new St.Label({ style_class: 'fusion-stacked-clock-time', x_align: Clutter.ActorAlign.END });
        let date = new St.Label({ style_class: 'fusion-stacked-clock-date', x_align: Clutter.ActorAlign.END });
        this._stackedClock.add_child(time);
        this._stackedClock.add_child(date);
        parent.insert_child_above(this._stackedClock, display);
        display.hide();

        // Follows the user's 12/24-hour setting
        this._wallClock = new GnomeDesktop.WallClock({ time_only: true });
        let update = () => {
            time.text = this._wallClock.clock;
            date.text = GLib.DateTime.new_now_local().format('%x');
        };
        this._wallClockId = this._wallClock.connect('notify::clock', update);
        update();
    }

    _unstackClock() {
        if (this._wallClockId) {
            this._wallClock.disconnect(this._wallClockId);
            this._wallClockId = 0;
        }
        // It keeps its timer until disposed, not just unreferenced (GNOME Shell does the same)
        this._wallClock?.run_dispose();
        this._wallClock = null;

        this._stackedClock?.destroy();
        this._stackedClock = null;
        this._clockDisplay?.show();
        this._clockDisplay = null;
    }

    _takeBoxes(activitiesTarget, leftTarget, centerTarget) {
        let { _leftBox: left, _centerBox: center, _rightBox: right, statusArea } = Main.panel;

        // Buttons with a place of their own, wherever GNOME has them.
        // Without a target (workspace dots) a button stays in the hidden panel
        let clock = [statusArea.dateMenu, this._clockInCenter ? this.centerActor : this.actor];
        let system = [statusArea.quickSettings, this.actor];
        this._ownButtons = [
            [statusArea.activities, activitiesTarget],
            ...this._layout === 'DOCK' ? [system, clock] : [clock, system],
        ].filter(([button]) => button?.container.get_parent()).map(([button, target]) => {
            let container = button.container, home = container.get_parent();
            return { container, target, home, first: container === home.get_first_child() };
        });

        this._boxes = [[left, leftTarget], [center, centerTarget], [right, this.actor]]
            .map(([box, target]) => {
                let home = box.get_parent();
                home?.remove_child(box);
                target.add_child(box);
                // GNOME puts its own buttons back when the session mode changes
                let id = box.connect(CHILD_ADDED, () => this._queuePlaceOwnButtons());
                return { box, home, id };
            });
        this._placeOwnButtons();
    }

    _placeOwnButtons() {
        this._ownButtons.forEach(({ container, target }) => {
            container.get_parent()?.remove_child(container);
            (target ?? Main.panel).add_child(container);
        });
        let clock = Main.panel.statusArea.dateMenu.container;
        this._beforeClock.forEach(button => {
            button.get_parent()?.remove_child(button);
            this.actor.insert_child_below(button, clock);
        });
    }

    // Not while GNOME is still adding the button
    _queuePlaceOwnButtons() {
        if (this._placeId || !this._ownButtons.some(o => o.container.get_parent() === o.home))
            return;
        this._placeId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._placeId = 0;
            this._placeOwnButtons();
            return GLib.SOURCE_REMOVE;
        });
    }

    _returnBoxes() {
        if (this._placeId) {
            GLib.source_remove(this._placeId);
            this._placeId = 0;
        }
        this._boxes.forEach(({ box, home, id }) => {
            box.disconnect(id);
            box.get_parent()?.remove_child(box);
            home?.add_child(box);
        });
        this._ownButtons.forEach(({ container, home, first }) => {
            container.get_parent()?.remove_child(container);
            home.insert_child_at_index(container, first ? 0 : -1);
        });
        this._boxes = this._ownButtons = [];
    }

    // Classic panel: move GNOME's (hidden) panel box to where our panel is,
    // so shell UI anchored to it lines up with the panel
    _syncMainPanelPosition() {
        let panelHeight = this._settings.get('panel-height');
        let panelPosition = this._settings.get('panel-position');
        let panelMargin = this._settings.get('panel-margin');
        let monitor = Main.layoutManager.primaryMonitor;

        let y = panelPosition === 'BOTTOM'
            ? monitor.y + monitor.height - panelHeight - panelMargin
            : monitor.y + panelMargin;

        Main.layoutManager.panelBox.set_position(monitor.x, y);
        Main.layoutManager.panelBox.set_size(monitor.width, panelHeight);
        this._movedPanelBox = true;

        // GNOME's (empty) panel box reserves its own strip of the screen.
        // Our panel decides that itself: with auto-hide it must slide over
        // windows, so the box must not keep a gap there
        this._setPanelBoxStrut(false);
    }

    _setPanelBoxStrut(enabled) {
        let layout = Main.layoutManager;
        let data = layout._trackedActors?.find(t => t.actor === layout.panelBox);
        if (!data || data.affectsStruts === enabled)
            return;
        data.affectsStruts = enabled;
        this._panelBoxStrutChanged = !enabled;
        layout._queueUpdateRegions();
    }

    destroy() {
        this._unstackClock();
        if (this._panelBoxStrutChanged)
            this._setPanelBoxStrut(true);

        this._returnBoxes();
        this.centerActor?.destroy();
        this.centerActor = null;
        this.actor?.destroy();
        this.actor = null;

        if (this._movedPanelBox) {
            // Where GNOME itself puts it
            let primary = Main.layoutManager.primaryMonitor;
            Main.layoutManager.panelBox.set_position(primary.x, primary.y);
            Main.layoutManager.panelBox.set_size(primary.width, -1);
            this._movedPanelBox = false;
        }
    }
}
