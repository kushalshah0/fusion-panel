import St from 'gi://St';
import Clutter from 'gi://Clutter';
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
    constructor(settings, { layout = 'PANEL' } = {}) {
        this._settings = settings;
        this._layout = layout;
        this._movedIndicators = [];

        this.centerActor = new St.BoxLayout({
            style_class: 'fusion-system-indicators',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this.actor = new St.BoxLayout({
            style_class: 'fusion-system-indicators',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._stealIndicators();

        if (this._layout === 'PANEL')
            this._syncMainPanelPosition();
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
            });

            parent.remove_child(container);
            targetActor.add_child(container);
        };

        let centerTarget = this._layout === 'DOCK' ? null : this.centerActor;

        if (centerTarget) {
            for (let name of allKeys) {
                if (CENTER_NAMES.includes(name))
                    moveIndicator(name, centerTarget);
            }
        }

        // Third-party / unknown indicators
        for (let name of allKeys) {
            if (CENTER_NAMES.includes(name) || PINNED_RIGHT.includes(name))
                continue;
            moveIndicator(name, this.actor);
        }

        // System indicators at the far right
        for (let name of PINNED_RIGHT) {
            if (statusArea[name])
                moveIndicator(name, this.actor);
        }

        // In the top bar the clock sits after everything else
        if (!centerTarget) {
            for (let name of CENTER_NAMES) {
                if (statusArea[name])
                    moveIndicator(name, this.actor);
            }
        }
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
    }

    destroy() {
        this._movedIndicators.forEach(({ indicator, originalParent, originalIndex }) => {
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
