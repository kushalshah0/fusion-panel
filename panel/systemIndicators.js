import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const CENTER_NAMES = ['dateMenu', 'messageIndicator', 'notifications'];

// These always stay at the far right, in this order
const PINNED_RIGHT = ['keyboard', 'a11y', 'quickSettings', 'aggregateMenu'];

/**
 * Borrows the status indicators from GNOME's (hidden) top panel.
 *
 * PANEL layout: clock/notifications go in `centerActor`, the rest in `actor`.
 * DOCK layout:  everything goes in `actor`, with the clock last (macOS style).
 */
export class SystemIndicators {
    constructor(settings, {
        layout = 'PANEL', clockInCenter = true, stackedClock = false,
        nativeStyle = false, activitiesTarget = null, buttonStyle = null,
    } = {}) {
        this._buttonStyle = buttonStyle;
        this._settings = settings;
        this._layout = layout;
        this._activitiesTarget = activitiesTarget;
        // Inside a container named 'panel', GNOME's own theme styles the
        // buttons (as with dash-to-panel), so ours must stay out of the way
        let styleClass = nativeStyle ? 'fusion-system-indicators-native' : 'fusion-system-indicators';
        this._clockInCenter = layout === 'PANEL' && clockInCenter;
        this._movedIndicators = [];

        this.centerActor = new St.BoxLayout({
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.actor = new St.BoxLayout({
            style_class: styleClass,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._stealIndicators();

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
        this._wallClock?.run_dispose();
        this._wallClock = null;

        this._stackedClock?.destroy();
        this._stackedClock = null;
        this._clockDisplay?.show();
        this._clockDisplay = null;
    }

    _stealIndicators() {
        let statusArea = Main.panel.statusArea;
        let allKeys = Object.keys(statusArea);

        const moveIndicator = (name, targetActor) => {
            let indicator = statusArea[name];
            if (!indicator?.container) return;
            let container = indicator.container;
            let parent = container.get_parent();
            if (!parent) return;

            this._movedIndicators.push({
                name,
                indicator,
                originalParent: parent,
                originalIndex: parent.get_children().indexOf(container),
                originalStyle: indicator.get_style?.() ?? null,
            });
            if (this._buttonStyle && indicator.set_style)
                indicator.set_style(this._buttonStyle);

            parent.remove_child(container);
            targetActor.add_child(container);
        };

        let centerTarget = this._clockInCenter ? this.centerActor : null;

        if (centerTarget) {
            for (let name of allKeys) {
                if (CENTER_NAMES.includes(name))
                    moveIndicator(name, centerTarget);
            }
        }

        // GNOME's workspace dots: only where asked (desktop panel, left end),
        // never in the tray
        if (this._activitiesTarget && statusArea.activities) {
            moveIndicator('activities', this._activitiesTarget);
        }

        // Third-party / unknown indicators
        for (let name of allKeys) {
            if (CENTER_NAMES.includes(name) || PINNED_RIGHT.includes(name) || name === 'activities')
                continue;
            moveIndicator(name, this.actor);
        }

        // Desktop panel (dash-to-panel): tray, then the clock, then the
        // system menu at the far right. Top bar: the clock goes last (macOS)
        let clockBeforeSystem = !centerTarget && this._layout === 'PANEL' &&
            !!statusArea.quickSettings;
        const moveClock = () => {
            for (let name of CENTER_NAMES) {
                if (statusArea[name])
                    moveIndicator(name, this.actor);
            }
        };

        for (let name of PINNED_RIGHT) {
            if (clockBeforeSystem && name === 'quickSettings')
                moveClock();
            if (statusArea[name])
                moveIndicator(name, this.actor);
        }

        if (!centerTarget && !clockBeforeSystem)
            moveClock();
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

        this._movedIndicators.forEach(({ indicator, originalParent, originalIndex, originalStyle }) => {
            if (this._buttonStyle)
                indicator.set_style?.(originalStyle);
            let container = indicator.container;
            container.get_parent()?.remove_child(container);

            if (originalParent) {
                if (originalIndex >= 0 && originalIndex < originalParent.get_children().length)
                    originalParent.insert_child_at_index(container, originalIndex);
                else
                    originalParent.add_child(container);
            }
        });

        this._movedIndicators = [];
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
