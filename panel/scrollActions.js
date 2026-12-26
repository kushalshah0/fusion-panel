import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const THROTTLE_US = 100 * 1000;

// -1 for up/left, 1 for down/right, 0 for anything else
export function scrollStep(event) {
    switch (event.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
        case Clutter.ScrollDirection.LEFT:
            return -1;
        case Clutter.ScrollDirection.DOWN:
        case Clutter.ScrollDirection.RIGHT:
            return 1;
        default:
            return 0;
    }
}

/**
 * Scrolling over the panel, dock or top bar: go through the open windows in
 * icon order, switch workspace or change the volume.
 */
export function attachPanelScroll(actor, settings, getButtons) {
    let last = 0;

    let cycleWindows = step => {
        let windows = getButtons().flatMap(b => b.cycleWindows).filter(w => !w.minimized);
        if (windows.length === 0)
            return;
        let index = windows.indexOf(global.display.get_focus_window());
        let next = index < 0 ? 0 : (index + step + windows.length) % windows.length;
        Main.activateWindow(windows[next]);
    };

    actor.connect('scroll-event', (a, event) => {
        let action = settings.get('scroll-panel-action');
        if (action === 'WORKSPACE')
            return Main.wm.handleWorkspaceScroll(event);

        if (action === 'VOLUME') {
            let volume = Main.panel.statusArea.quickSettings?._volumeOutput;
            // Without an audio output GNOME's handler crashes the shell
            if (!volume?._output?.stream)
                return Clutter.EVENT_PROPAGATE;
            return volume._handleScrollEvent(volume._output, event);
        }

        let step = scrollStep(event);
        if (action !== 'WINDOWS' || step === 0)
            return Clutter.EVENT_PROPAGATE;

        let now = GLib.get_monotonic_time();
        if (now - last >= THROTTLE_US) {
            last = now;
            cycleWindows(step);
        }
        return Clutter.EVENT_STOP;
    });
}
