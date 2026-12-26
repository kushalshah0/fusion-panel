import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Keeps maximized windows clear of a bar. The bar itself can't do it: it slides
 * away in fullscreen apps, and the windows behind would be resized each time.
 * Returns the actor to destroy when the bar goes.
 */
export function addStrut(bar, { x, y, width, height }) {
    let strut = new Clutter.Actor({ reactive: false, x, y, width, height });
    Main.layoutManager.addChrome(strut, {
        affectsStruts: true,
        affectsInputRegion: false,
        trackFullscreen: true,
    });
    // Drag and drop picks non-reactive actors too
    strut.get_parent()?.set_child_below_sibling(strut, bar);
    return strut;
}
