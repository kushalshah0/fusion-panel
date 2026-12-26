import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { ControlsState } from 'resource:///org/gnome/shell/ui/overviewControls.js';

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
        layout._computeWorkspacesBoxForState = (state, box, ...sizes) =>
            state === ControlsState.HIDDEN
                ? desktop.copy()
                : windowsBox.call(layout, state, this._aboveDock(box), ...sizes);
        layout._getAppDisplayBoxForState = (state, box, ...sizes) =>
            appsBox.call(layout, state,
                state === ControlsState.APP_GRID ? this._aboveDock(box) : box, ...sizes);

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
        delete this._layout._updateWorkAreaBox;
        delete this._layout._computeWorkspacesBoxForState;
        delete this._layout._getAppDisplayBoxForState;
        this._refresh();
        this._layout = null;
    }
}
