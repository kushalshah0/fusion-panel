import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { ControlsState } from 'resource:///org/gnome/shell/ui/overviewControls.js';
import { WindowPreview } from 'resource:///org/gnome/shell/ui/windowPreview.js';

// GNOME hangs the name of a window below its app icon, where the windows near the dock
// have no room for it: it goes right above the icon. Returns a function that undoes this
const ICON_ABOVE_EDGE = 45, NAME_GAP = 6;
function keepNamesOnWindows() {
    let { showOverlay } = WindowPreview.prototype;
    WindowPreview.prototype.showOverlay = function (...args) {
        let constraints = this._title?.get_constraints() ?? [];
        let offset = constraints.find(c =>
            c instanceof Clutter.BindConstraint && c.coordinate === Clutter.BindCoordinate.Y);
        let align = constraints.find(c =>
            c instanceof Clutter.AlignConstraint && c.align_axis === Clutter.AlignAxis.Y_AXIS);
        if (offset && align) {
            let { scaleFactor } = St.ThemeContext.get_for_stage(global.stage);
            offset.offset = -scaleFactor * (ICON_ABOVE_EDGE + NAME_GAP);
            align.pivot_point = new Graphene.Point({ x: -1, y: 1 });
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
        this._undoNames = keepNamesOnWindows();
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
        layout._computeWorkspacesBoxForState = (state, box, searchHeight, dashHeight, ...sizes) =>
            state === ControlsState.HIDDEN
                ? desktop.copy()
                : windowsBox.call(layout, state, this._aboveDock(box), searchHeight, 0, ...sizes);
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
            above.y2 = Math.min(box.y2, Main.layoutManager.primaryMonitor.height - this._getDockHeight());
        return above;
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
