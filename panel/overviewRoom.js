import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { ControlsState } from 'resource:///org/gnome/shell/ui/overviewControls.js';
import { WindowPreview } from 'resource:///org/gnome/shell/ui/windowPreview.js';

// How much higher the windows are, for the names below them
const RAISE = 20;
// Of the app icon below the edge of its window, and between that and the name
const BELOW_EDGE = 19, NAME_GAP = 6;
// Windows grow a little under the pointer
const GROWTH = 5;
const DOCK_GAP = 4;

// The name of a window is below its app icon. Where the dock is in the way it goes up
// as far as needed. Returns a function that undoes this
function keepNamesOffDock(getDockTop) {
    let { showOverlay } = WindowPreview.prototype;
    WindowPreview.prototype.showOverlay = function (...args) {
        let offset = this._title?.get_constraints().find(c =>
            c instanceof Clutter.BindConstraint && c.coordinate === Clutter.BindCoordinate.Y);
        if (offset) {
            let { scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
            let below = scaleFactor * (BELOW_EDGE + NAME_GAP);
            let [, y] = this.window_container.get_transformed_position();
            let bottom = y + this.window_container.height + below +
                this._title.get_preferred_height(-1)[1] + scaleFactor * (GROWTH + DOCK_GAP);
            offset.offset = below - Math.max(0, bottom - getDockTop());
            this.set_child_above_sibling(this._title, this._icon);
        }
        return showOverlay.apply(this, args);
    };
    return () => (WindowPreview.prototype.showOverlay = showOverlay);
}

/**
 * Keeps the overview clear of the top bar and the dock. With auto-hide they reserve
 * no space, but do show in the overview: over the search entry and the windows.
 *
 * Only for the open overview: the windows come from and go back to their real place.
 */
export class OverviewRoom {
    constructor(settings, getDockHeight) {
        this._settings = settings;
        this._getDockHeight = getDockHeight;
    }

    enable() {
        let layout = Main.overview._overview?.controls?.layout_manager;
        if (!layout?._workAreaBox)
            return;
        this._layout = layout;
        this._undoNames = keepNamesOffDock(() => this._dockTop());
        let {
            _updateWorkAreaBox: update,
            _computeWorkspacesBoxForState: windowsBox,
            _getAppDisplayBoxForState: appsBox,
        } = Object.getPrototypeOf(layout);

        // GNOME takes the top of the search entry from this box as well
        let desktop = new Clutter.ActorBox();
        layout._updateWorkAreaBox = () => {
            let box = layout._workAreaBox;
            update.call(layout);
            desktop.set_origin(...box.get_origin());
            desktop.set_size(...box.get_size());
            if (this._isShown())
                box.y1 = Math.max(box.y1, this._settings.get('topbar-height'));
        };
        // GNOME's own dash is hidden, but would still get its height: 0 instead
        layout._computeWorkspacesBoxForState = (state, box, searchHeight, dashHeight, thumbnailsHeight) => {
            if (state === ControlsState.HIDDEN)
                return desktop.copy();
            let windows = windowsBox.call(layout, state, this._aboveDock(box), searchHeight, 0, thumbnailsHeight);
            // Not over the small workspaces, when those are there
            if (state === ControlsState.WINDOW_PICKER && this._isShown() && !thumbnailsHeight)
                windows.set_origin(windows.x1, windows.y1 - RAISE);
            return windows;
        };
        layout._getAppDisplayBoxForState = (state, box, searchHeight, dashHeight, ...sizes) =>
            appsBox.call(layout, state,
                state === ControlsState.APP_GRID ? this._aboveDock(box) : box, searchHeight, 0, ...sizes);

        this._settingsIds = this._settings.connectKeys(['show-panel-on-overview'], () => this._refresh());
        this._refresh();
    }

    _isShown() {
        return this._settings.get('show-panel-on-overview') || !this._settings.get('auto-hide');
    }

    _aboveDock(box) {
        let above = box.copy();
        if (this._isShown())
            above.y2 = Math.min(box.y2, this._dockTop());
        return above;
    }

    _dockTop() {
        let { height } = Main.layoutManager.primaryMonitor;
        return this._isShown() ? height - this._getDockHeight() : height;
    }

    _refresh() {
        this._layout._updateWorkAreaBox();
        this._layout.layout_changed();
    }

    disable() {
        if (!this._layout)
            return;
        this._settings.disconnectIds(this._settingsIds);
        this._undoNames();
        delete this._layout._updateWorkAreaBox;
        delete this._layout._computeWorkspacesBoxForState;
        delete this._layout._getAppDisplayBoxForState;
        this._refresh();
        this._layout = null;
    }
}
