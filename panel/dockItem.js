import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import { Tooltip } from './tooltip.js';

/**
 * A non-app dock icon (Show Applications, Trash, folders).
 * Shares the magnification contract with AppIconButton.
 */
export const DockItem = GObject.registerClass({
    Signals: {
        'activate': { param_types: [GObject.TYPE_UINT] },
    },
}, class DockItem extends St.Button {
    _init({ iconName = null, gicon = null, label, iconSize, maxScale = 1, styleClass = '' }) {
        super._init({
            style_class: `fusion-app-button fusion-dock-item ${styleClass}`.trim(),
            reactive: true,
            can_focus: true,
            track_hover: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE,
        });

        this._iconSize = iconSize;
        this._maxScale = Math.max(maxScale, 1);
        this._scale = 1;
        this._label = label;
        this._tooltip = new Tooltip(this, () => this._label, 'BOTTOM');

        let box = new St.BoxLayout({
            vertical: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._iconContainer = new St.Widget({
            style_class: 'fusion-app-icon-container',
            width: iconSize + 4,
            height: iconSize + 4,
            x_align: Clutter.ActorAlign.CENTER,
        });

        let renderSize = Math.round(iconSize * this._maxScale);
        this._icon = new St.Icon({
            style_class: 'fusion-dock-item-icon',
            icon_size: renderSize,
            width: renderSize,
            height: renderSize,
        });
        this.setIcon({ iconName, gicon });
        this._icon.set_pivot_point(0.5, 1.0);
        this._icon.set_position(
            Math.round((iconSize + 4 - renderSize) / 2),
            iconSize + 2 - renderSize);
        this._icon.set_scale(1 / this._maxScale, 1 / this._maxScale);
        this._iconContainer.add_child(this._icon);
        box.add_child(this._iconContainer);

        // Keeps the same height as app buttons (which have a running dot)
        this._indicator = new St.Widget({
            style_class: 'fusion-app-indicator',
            x_align: Clutter.ActorAlign.CENTER,
            opacity: 0,
        });
        box.add_child(this._indicator);

        this.set_child(box);

        this.connect('clicked', (actor, button) => {
            this._tooltip.hide();
            this.emit('activate', button);
        });
        this.connect('notify::hover', () => {
            if (this.hover)
                this._tooltip.show();
            else
                this._tooltip.hide();
        });
        this.connect('destroy', () => {
            this._tooltip.destroy();
            this._tooltip = null;
        });
    }

    get baseIconSize() {
        return this._iconSize;
    }

    get magnification() {
        return this._scale;
    }

    get icon() {
        return this._icon;
    }

    setIcon({ iconName = null, gicon = null }) {
        if (gicon)
            this._icon.gicon = gicon;
        else if (iconName)
            this._icon.icon_name = iconName;
    }

    setLabel(label) {
        this._label = label;
    }

    hideTooltip() {
        this._tooltip?.hide();
    }

    setMagnification(scale) {
        scale = Math.min(Math.max(scale, 1), this._maxScale);
        // Skip tiny steps, but always land exactly on rest size
        if (scale === this._scale || (scale !== 1 && Math.abs(scale - this._scale) < 0.001))
            return;

        this._scale = scale;
        let visual = scale / this._maxScale;
        this._icon.set_scale(visual, visual);

        let extra = Math.round((this._iconSize + 4) * (scale - 1) / 2);
        this._iconContainer.margin_left = extra;
        this._iconContainer.margin_right = extra;
        this._tooltip?.reposition(this._iconSize * (scale - 1));
    }
});
