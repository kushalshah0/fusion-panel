import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { QuickToggle, SystemIndicator } from 'resource:///org/gnome/shell/ui/quickSettings.js';
import { MacSwitch } from './macSwitch.js';
import { useCards } from './cards.js';
import { StatusIcons, statusItems } from './statusIcons.js';
import { GlassSurface } from '../blur/glass.js';

const COLUMNS = 2;
const SCREEN_GAP = 6;
const PADDING = 10;
const RADIUS = 22;
// More than the bars have: there is text to read on it
const SOFTNESS = 4;
const TINT = 0.66;
const OUT_OF_SIGHT = -10000;
const POINTER_POLL_MS = 50;
// How often to look for parts stuck in an old layout, and how often to help them
const STUCK_CHECK_TICKS = 8;
// The first opening makes all styles, icons and text, and after a pause the blur is slow
// for a frame. Both are done unseen beforehand: this long after the start, and when the
// pointer comes to an icon
const WARM_UP_DELAY_MS = 4000;
const WARM_UP_MS = 100;
const MAX_UNSTICKS = 5;
const SOUND_OUTPUT_ICON = import.meta.url.replace(/panel\/[^/]*$/, 'icons/fusion-sound-output-symbolic.svg');

// GNOME adds items with a column span through the layout, so ours has it too
const ItemMeta = GObject.registerClass({
    Properties: {
        'column-span': GObject.ParamSpec.int('column-span', '', '',
            GObject.ParamFlags.READWRITE, 1, 100, 1),
    },
}, class FusionControlCenterMeta extends Clutter.LayoutMeta {});

/**
 * The connections in one card on the left with toggles and small square tiles
 * beside it, the other toggles in two columns, then the full-width cards and the
 * row with the power button, all on one plate of glass. An open submenu (`submenus`) gets its room right below the
 * block it belongs to.
 */
const ControlCenterLayout = GObject.registerClass(
class FusionControlCenterLayout extends Clutter.LayoutManager {
    _init(submenus, center) {
        super._init();
        this._submenus = submenus;
        this._center = center;
        this._drops = new Map();
    }

    vfunc_get_child_meta_type() {
        return ItemMeta.$gtype;
    }

    // Up-to-date places for submenus, before the next layout
    refresh(container) {
        this._plan(container, container.width);
    }

    // From the top of an item to the bottom of its block: its submenu opens there
    dropOf(item) {
        return this._drops.get(item) ?? item.height;
    }

    _plan(container, fullWidth) {
        let width = fullWidth - 2 * PADDING;
        let gap = container.get_theme_node().get_length('spacing-rows');
        let column = Math.floor((width - gap) / COLUMNS);
        let [, submenuHeight] = this._submenus.get_preferred_height(fullWidth);
        let heightOf = items => Math.max(...items.map(i => i.get_preferred_height(-1)[1]));
        let { connections, toggles, tiles, wide, left, isPart } = this._center.group(container);
        let places = [], y = PADDING, shift = 0;
        let room = this._center.room();
        this._drops.clear();

        let endBlock = (items, bottom) => {
            places.filter(([item]) => items.includes(item))
                .forEach(([item, , top]) => this._drops.set(item, bottom - top));
            y = bottom + gap;
            if (items.some(item => item.menu?.actor.visible)) {
                y += submenuHeight;
                // Too low on a small screen: move up until all of the submenu shows
                shift = Math.max(0, y - gap + PADDING - room);
            }
        };

        let addWide = item => {
            let height = heightOf([item]);
            places.push([item, 0, y, width, height]);
            endBlock([item], y + height);
        };
        if (isPart)
            wide.splice(0).forEach(addWide);

        this._cardUnused = !connections.length;
        if (connections.length) {
            let card = this._center.connectionCard;
            let pad = gap / 2;
            let row = heightOf(connections);
            let height = connections.length * row + 2 * pad;
            places.push([card, 0, y, column, height]);
            connections.forEach((item, i) => places.push([item, 0, y + pad + i * row, column, row]));

            // The tiles at the bottom, if there is room for a toggle above them
            let free = height;
            let toggleHeight = toggles.length ? heightOf(toggles) : 0;
            // With room to spare the halves are the same height
            let tileHeight = tiles.length ? Math.max(heightOf(tiles),
                height < 2 * (toggleHeight + gap) + heightOf(tiles) ? Math.floor((height - gap) / 2) : 0) : 0;
            let tilesBeside = [];
            if (tiles.length && free - tileHeight - gap >= toggleHeight) {
                tilesBeside = tiles.splice(0);
                free -= tileHeight + gap;
                let count = tilesBeside.length;
                let tileWidth = (column - (count - 1) * gap) / count;
                tilesBeside.forEach((item, i) => places.push([item,
                    Math.round(column + gap + i * (tileWidth + gap)), y + free + gap,
                    Math.round(tileWidth), tileHeight]));
            }

            // As many toggles as fit share the rest of the height
            let beside = [];
            if (toggles.length) {
                let fit = Math.max(1, Math.floor((free + gap) / (toggleHeight + gap)));
                beside = toggles.splice(0, fit);
                let share = (free - (beside.length - 1) * gap) / beside.length;
                beside.forEach((item, i) => places.push([item, column + gap,
                    Math.round(y + i * (share + gap)), column, Math.round(share)]));
            }
            endBlock([...connections, ...beside, ...tilesBeside], y + height);
        }

        toggles.push(...tiles);
        while (toggles.length) {
            let pair = toggles.splice(0, COLUMNS);
            let height = heightOf(pair);
            // A last one on its own takes the whole row
            let itemWidth = pair.length === COLUMNS ? column : width;
            pair.forEach((item, i) => places.push([item, i * (column + gap), y, itemWidth, height]));
            endBlock(pair, y + height);
        }

        wide.forEach(addWide);

        places.forEach(place => {
            place[1] += PADDING;
            place[2] -= shift;
        });
        let height = Math.min(room, Math.max(0, y - gap + PADDING - shift));
        places.push([this._center.glass.actor, 0, 0, fullWidth, height]);
        // Never show or hide anything in here: a change in the middle of a layout
        // leaves the menu stuck in its old one
        if (this._cardUnused)
            places.push([this._center.connectionCard, OUT_OF_SIGHT, 0, 1, 1]);
        // Not part of what is shown now: out of sight, as hiding is up to GNOME
        left.forEach(item => places.push([item, OUT_OF_SIGHT, 0, width, heightOf([item])]));
        return { places, height, shift };
    }

    vfunc_get_preferred_width() {
        // The stylesheet sets the width of the grid
        return [0, 0];
    }

    vfunc_get_preferred_height(container, forWidth) {
        let width = forWidth > 0 ? forWidth : container.get_theme_node().get_width();
        let { height } = this._plan(container, width);
        return [height, height];
    }

    vfunc_allocate(container, box) {
        let width = box.get_width();
        let rtl = container.text_direction === Clutter.TextDirection.RTL;
        let childBox = new Clutter.ActorBox();
        this._submenus.allocate_available_size(0, 0, width, box.get_height());
        let { places, shift } = this._plan(container, width);
        // Only then something sticks out; otherwise the shadow of the glass does
        container.clip_to_allocation = shift > 0;
        places.forEach(([item, x, y, w, h]) => {
            childBox.set_origin(box.x1 + (rtl ? width - x - w : x), box.y1 + y);
            childBox.set_size(w, h);
            item.allocate(childBox);
        });
    }
});

// The filled part and the knob of a slider, each as tall as the track
const SliderLookLayout = GObject.registerClass(
class FusionSliderLookLayout extends Clutter.LayoutManager {
    _init(slider) {
        super._init();
        this._slider = slider;
    }

    vfunc_get_preferred_width() {
        return [0, 0];
    }

    vfunc_get_preferred_height() {
        return [0, 0];
    }

    vfunc_allocate(container, box) {
        let [width, height] = box.get_size();
        let { value, maximumValue } = this._slider;
        let x = Math.round((width - height) * value / maximumValue);
        let rtl = container.text_direction === Clutter.TextDirection.RTL;
        let place = (actor, start, size) => {
            let childBox = new Clutter.ActorBox();
            childBox.set_origin(box.x1 + (rtl ? width - start - size : start), box.y1);
            childBox.set_size(size, height);
            actor.allocate(childBox);
        };
        let [fill, knob] = container.get_children();
        place(fill, 0, x + height);
        place(knob, x, height);
    }
});

// GNOME's slider can only draw flat shapes: it keeps handling the input,
// unseen, on top of this
function createSliderLook(slider) {
    let layout = new SliderLookLayout(slider);
    let look = new St.Widget({ style_class: 'fusion-cc-track', layout_manager: layout, x_expand: true });
    look.add_child(new St.Widget({ style_class: 'fusion-cc-track-fill' }));
    look.add_child(new St.Widget({ style_class: 'fusion-cc-track-knob' }));
    let update = () => layout.layout_changed();
    slider.connectObject('notify::value', update, 'notify::maximum-value', update, look);
    return look;
}

// "Now playing": follows the player the top bar shows
class MediaCard {
    constructor(media) {
        this._media = media;
        this.actor = new St.BoxLayout({ style_class: 'fusion-cc-media' });
        this._cover = new St.Icon({ style_class: 'fusion-media-cover', icon_size: 36 });
        this._title = new St.Label({ style_class: 'fusion-cc-title' });
        this._artist = new St.Label({ style_class: 'fusion-cc-subtitle' });
        let text = new St.BoxLayout({ vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
        [this._title, this._artist].forEach(label => {
            label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
            text.add_child(label);
        });
        this._play = this._button('media-playback-start-symbolic', player => player.playPause());
        this._next = this._button('media-skip-forward-symbolic', player => player.next());
        [this._cover, text, this._play, this._next].forEach(child => this.actor.add_child(child));
    }

    _button(iconName, action) {
        let button = new St.Button({
            style_class: 'fusion-cc-media-button',
            y_align: Clutter.ActorAlign.CENTER,
            can_focus: true,
            child: new St.Icon({ icon_name: iconName, icon_size: 16 }),
        });
        button.connect('clicked', () => {
            let player = this._media.player;
            if (player)
                action(player);
        });
        return button;
    }

    update() {
        let player = this._media.player;
        this.actor.visible = !!player;
        if (!player)
            return;
        this._cover.gicon = player.coverUrl
            ? new Gio.FileIcon({ file: Gio.File.new_for_uri(player.coverUrl) })
            : player.app?.get_icon() ?? new Gio.ThemedIcon({ name: 'audio-x-generic-symbolic' });
        this._title.text = player.title;
        this._artist.text = player.artist || player.name;
        this._play.child.icon_name = player.playing
            ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._next.visible = player.canGoNext;
    }
}

/**
 * macOS-style Control Centre for the dock layout, made of GNOME's own system
 * menu: its toggles, sliders and submenus are only arranged and styled anew, so
 * they (and those of other extensions) keep working.
 *
 * A status icon shows only its own part of the menu, right below it: the networks
 * for Wi-Fi, the slider and devices for the sound, and so on.
 */
export class ControlCenter {
    constructor(settings, media, barHeight, button) {
        this._settings = settings;
        this._media = media;
        this._barHeight = barHeight;
        this._button = button;
        this._part = null; // what a status icon shows: { icon, items }
    }

    enable() {
        let system = Main.panel.statusArea.quickSettings;
        this._menu = system?.menu;
        this._grid = this._menu?._grid;
        this._gnomeLayout = this._grid?.layout_manager;
        if (!this._gnomeLayout?._overlay)
            return;

        // GNOME fills the menu a moment after it starts, the background apps last
        let isFilled = () =>
            system._backgroundApps?.quickSettingsItems.at(-1)?.get_parent() === this._grid;
        if (isFilled()) {
            this._build(system);
            return;
        }
        this._grid.connectObject('child-added', () => {
            if (!isFilled())
                return;
            this._grid.disconnectObject(this);
            this._buildId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._buildId = 0;
                this._build(system);
                return GLib.SOURCE_REMOVE;
            });
        }, this);
    }

    _build(system) {
        let itemsOf = (...indicators) => indicators.flatMap(i => i?.quickSettingsItems ?? []);
        this._connections = new Set(itemsOf(system._network, system._bluetooth, system._rfkill));
        this._sliderTitles = new Map([
            ...itemsOf(system._brightness).map(item => [item, 'Display']),
            ...itemsOf(system._volumeOutput).map(item => [item, 'Sound']),
            ...itemsOf(system._volumeInput).map(item => [item, 'Microphone']),
        ]);
        this._systemItems = new Set(itemsOf(system._system));
        this._soundOutput = itemsOf(system._volumeOutput)[0];
        this._brightness = itemsOf(system._brightness)[0];
        this._tiles = new Set(itemsOf(system._nightLight, system._darkMode));
        this._undo = new Map();
        // Items that look different in the menu of their own icon
        this._partLooks = new Map();
        this._cardStyle = '';

        this.glass = new GlassSurface(this._settings, {
            monitorIndex: Main.layoutManager.primaryIndex,
            styleClass: 'fusion-cc-glass',
            radius: RADIUS,
            softness: SOFTNESS,
        });
        this.glass.trackActor(this._menu.actor);
        // Glass needs the screen behind it. GNOME draws the menu offscreen first,
        // and does so again to darken it around an open submenu
        let popup = this._menu._boxPointer;
        this._gnomeRedirect = popup.offscreen_redirect;
        popup.offscreen_redirect = 0;
        this._menu._setDimmed = () => {};

        // Behind the connections, which are laid out on top of it
        this.connectionCard = new St.Widget({ style_class: 'fusion-cc-card' });
        this._focus = new QuickToggle({
            title: 'Do Not Disturb',
            iconName: 'weather-clear-night-symbolic',
            toggleMode: true,
        });
        this._focus.add_style_class_name('fusion-cc-focus');
        this._notificationSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.notifications' });
        this._notificationSettings.bind('show-banners', this._focus, 'checked',
            Gio.SettingsBindFlags.INVERT_BOOLEAN);

        this._spans = new Map(this._grid.get_children().map(item => [item, this._span(item)]));
        this._layout = new ControlCenterLayout(this._gnomeLayout._overlay, this);
        this._grid.layout_manager = this._layout;
        this._spans.forEach((span, item) =>
            this._layout.child_set_property(this._grid, item, 'column-span', span));

        this._grid.insert_child_at_index(this.glass.actor, 0);
        this._grid.insert_child_at_index(this.connectionCard, 1);
        this._grid.insert_child_at_index(this._focus, 2);
        if (this._media) {
            this._mediaCard = new MediaCard(this._media);
            this._grid.add_child(this._mediaCard.actor);
            this._media.onChange = () => this._mediaCard.update();
            this._mediaCard.update();
        }

        this._grid.get_children().forEach(item => this._decorate(item));
        this._grid.connectObject(
            'child-added', (grid, item) => this._decorate(item),
            'child-removed', (grid, item) => {
                this._undo.delete(item);
                this._partLooks.delete(item);
            }, this);
        this.glass.followInput(this._grid);
        this._releaseCards = useCards(this._menu, 'fusion-control-center', (style, { rgb, isLight }) => {
            this._tintGlass = () => this.glass.setSurfaceStyle(
                `background-color: rgba(${rgb}, ${this.glass.mode === 'NONE' ? 0.98 : TINT});`);
            this._tintGlass();
            this._cardStyle = `background-color: rgba(255, 255, 255, ${isLight ? 0.6 : 0.11});`;
            this._grid.get_children().forEach(item => this._colour(item));
        });
        this._settingsIds = this._settings.connectKeys(['blur-enabled'], () => this._tintGlass());

        this._menu.connectObject('open-state-changed', (menu, open) => {
            if (open) {
                this.glass.setLiveBlur(true);
                this._showPart(this._nextPart ?? null);
                this._followPointer();
            } else {
                this._stopFollowing();
                this._light(null);
                this._button.checked = false;
            }
        }, this);
        system.connectObject('captured-event', (actor, event) => this._onIconPressed(event), this);
        this._addFocusIcon(system);
        this._statusIcons = new StatusIcons(this._settings, system,
            [[this._focusIndicator, 'topbar-show-focus']]);
        this._warmUpId = GLib.timeout_add(GLib.PRIORITY_LOW, WARM_UP_DELAY_MS, () => {
            this._warmUpId = 0;
            this._warmUp();
            return GLib.SOURCE_REMOVE;
        });
        [system, this._button].forEach(actor => actor.connectObject('enter-event', () => {
            this._warmUp();
            return Clutter.EVENT_PROPAGATE;
        }, this));
    }

    // Drawn for a moment, too faint to see. Without the live blur, which would show at
    // full strength all the same
    _warmUp() {
        let { actor, _boxPointer: popup, sourceActor } = this._menu;
        if (actor.visible)
            return;
        if (this._warmUpId)
            GLib.source_remove(this._warmUpId);
        popup.setPosition(sourceActor, 0);
        popup.opacity = 1;
        this.glass.setLiveBlur(false);
        popup.show();
        actor.show();
        this._warmUpId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WARM_UP_MS, () => {
            this._warmUpId = 0;
            // Opened meanwhile: then it stays
            if (!this._menu.isOpen) {
                popup.hide();
                actor.hide();
            }
            this.glass.setLiveBlur(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    // A moon while Do Not Disturb is on, as on a Mac, with a menu like the others
    _addFocusIcon(system) {
        this._focusIndicator = new SystemIndicator();
        this._focusIndicator.quickSettingsItems = [this._focus];
        this._moon = this._focusIndicator._addIndicator();
        this._moon.icon_name = 'weather-clear-night-symbolic';
        system._indicators.add_child(this._focusIndicator);

        this._bell = Main.panel.statusArea.dateMenu?._indicator;
        this._bell?.connectObject('notify::visible', () => this._syncFocusIcon(), this);
        this._focus.connect('notify::checked', () => this._syncFocusIcon());
        this._menu.connectObject('menu-closed', () => this._syncFocusIcon(), this);
        this._focusSettingsIds = this._settings.connectKeys(['topbar-show-focus'], () => {
            this._bell?._sync();
            this._syncFocusIcon();
        });
        this._syncFocusIcon();
    }

    _syncFocusIcon() {
        // Switched off in its own menu: it stays until that closes
        let inUse = this._menu.actor.visible && this._part?.icon === this._focusIndicator;
        this._moon.visible = this._focus.checked || inUse;
        // GNOME says the same with a bell at the clock
        if (this._bell?.visible && this._focus.checked && this._settings.get('topbar-show-focus'))
            this._bell.visible = false;
    }

    // An actor waiting for a layout ignores further requests. If its parent does not
    // wait for one as well, it would wait forever, and the menu stay as it was with
    // new parts drawn over it: ask the parent then
    _unstick(actor = this._menu.actor, parent = actor.get_parent()) {
        if (!actor.visible)
            return false;
        let isStuck = !actor.has_allocation() && parent.has_allocation();
        if (isStuck)
            parent.queue_relayout();
        return actor.get_children().reduce((any, child) => this._unstick(child, actor) || any, isStuck);
    }

    // The icon at a place on the bar, with the items it stands for
    _partAt(x) {
        let system = Main.panel.statusArea.quickSettings;
        let network = system._network;
        let found = statusItems(system).find(([icon]) => {
            if (!icon.mapped)
                return false;
            let [left] = icon.get_transformed_position();
            return x >= left && x < left + icon.width;
        });
        if (!found)
            return null;

        let [icon, indicator] = found;
        let itemsOf = i => i?.quickSettingsItems ?? [];
        let items = itemsOf(indicator);
        if (indicator === network) {
            let isVpn = item => item === network._vpnToggle;
            items = items.filter(item => isVpn(item) === (icon === network._vpnIndicator));
        } else if (indicator === system._system) {
            items = [...items, ...itemsOf(system._powerProfiles)];
        } else if (indicator === system._nightLight) {
            items = [...itemsOf(system._brightness), ...items, ...itemsOf(system._darkMode)];
        }
        items = items.filter(item => item.visible);
        // Of several networks, the one in use
        if (indicator === network && items.length > 1) {
            items = [items.find(item => item === network._primaryIndicatorBinding.source) ??
                items.find(item => item === network._wirelessToggle) ?? items[0]];
        }
        return items.length ? { icon, items } : null;
    }

    _onIconPressed(event) {
        let type = event.type();
        if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.TOUCH_BEGIN)
            return Clutter.EVENT_PROPAGATE;
        let part = this._menu.isOpen ? null : this._partAt(event.get_coords()[0]);
        if (!part)
            return Clutter.EVENT_PROPAGATE;
        this._nextPart = part;
        this._menu.open(1);
        this._nextPart = null;
        return Clutter.EVENT_STOP;
    }

    // As on a Mac: with a menu open, sliding along the bar opens the others.
    // No events come from outside an open menu, so look where the pointer is
    _followPointer() {
        let last = global.get_pointer(), ticks = 0;
        this._pointerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POINTER_POLL_MS, () => {
            if (++ticks % STUCK_CHECK_TICKS === 0 && this._unsticks < MAX_UNSTICKS && this._unstick())
                this._unsticks++;
            let [x, y] = global.get_pointer();
            if (x === last[0] && y === last[1])
                return GLib.SOURCE_CONTINUE;
            last = [x, y];

            let bar = Main.layoutManager.primaryMonitor;
            if (y < bar.y || y >= bar.y + this._barHeight)
                return GLib.SOURCE_CONTINUE;
            let [left] = this._button.get_transformed_position();
            if (x >= left && x < left + this._button.width) {
                if (this._part)
                    this._showPart(null);
            } else {
                let part = this._partAt(x);
                if (part && part.icon !== this._part?.icon)
                    this._showPart(part);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopFollowing() {
        if (this._pointerId)
            GLib.source_remove(this._pointerId);
        this._pointerId = 0;
    }

    // Without a part: everything
    _showPart(part) {
        this._undoPart?.();
        this._undoPart = null;
        // A list opened in the full menu is in another place there
        this._menu._activeMenu?.close(0);
        this._part = part;
        this._unsticks = 0;
        this._light(part?.icon);
        this._button.checked = !part;
        this._partLooks.forEach((look, item) => look(!!part?.items.includes(item)));

        let { actor, _boxPointer: popup } = this._menu;
        if (part) {
            actor.add_style_class_name('fusion-cc-part');
            this._setSmall(part.items);
            popup.setPosition(part.icon, 0);
        } else {
            actor.remove_style_class_name('fusion-cc-part');
            this._setSmall([]);
            popup.setPosition(this._menu.sourceActor, 0);
        }
        this._grid.get_children().forEach(item => this._colour(item));
        this._grid.queue_relayout();

        // Its list is open from the start; the last item has it at the bottom
        let item = part?.items.at(-1);
        if (!item?.menu || !item.menuEnabled)
            return;
        let { menu, _menuButton: arrow } = item;
        let header = menu._header;
        header?.hide();
        arrow?.hide();
        this._layout.refresh(this._grid);
        // GNOME closes a list on any click beside it, but the switch and the slider
        // above it belong to it here
        item._menuManager.removeMenu(menu);
        menu.open(0);
        // Something was chosen from the list: then the rest has no use either
        let id = menu.connect('open-state-changed', (m, open) => {
            if (!open)
                this._menu.close(1);
        });
        this._undoPart = () => {
            menu.disconnect(id);
            menu.close(0);
            item._menuManager.addMenu(menu);
            header?.show();
            if (arrow)
                arrow.visible = item.menuEnabled;
        };
    }

    // Focus, VPN and Bluetooth have only a few short lines
    _setSmall(items) {
        let { _network: network, _bluetooth: bluetooth } = Main.panel.statusArea.quickSettings;
        let short = [this._focus, network?._vpnToggle, ...bluetooth?.quickSettingsItems ?? []];
        if (items.some(item => short.includes(item)))
            this._menu.actor.add_style_class_name('fusion-cc-small');
        else
            this._menu.actor.remove_style_class_name('fusion-cc-small');
    }

    _light(icon) {
        this._litIcon?.remove_style_class_name('fusion-status-open');
        this._litIcon = icon;
        icon?.add_style_class_name('fusion-status-open');
    }

    _span(item) {
        return this._grid.layout_manager.get_child_meta(this._grid, item)?.columnSpan ?? 1;
    }

    // Visible items by their place in the menu, in the order they are shown
    group(container) {
        let connections = [], toggles = [], tiles = [], wide = [], left = [];
        let isShown = item => !this._part || this._part.items.includes(item);
        for (let item of container) {
            if (!item.visible || this._isBackdrop(item))
                continue;
            if (!isShown(item))
                left.push(item);
            else if (this._tiles.has(item))
                tiles.push(item);
            else if (this._part)
                wide.push(item);
            else if (this._connections.has(item))
                connections.push(item);
            else if (this._systemItems.has(item) || this._isWide(item))
                wide.push(item);
            else
                toggles.push(item);
        }
        let order = [...this._sliderTitles.keys()];
        let rank = item => {
            if (order.includes(item))
                return order.indexOf(item);
            if (item === this._mediaCard?.actor)
                return 100;
            return this._systemItems.has(item) ? 102 : 101;
        };
        if (this._part)
            wide.sort((a, b) => this._part.items.indexOf(a) - this._part.items.indexOf(b));
        else
            wide.sort((a, b) => rank(a) - rank(b));
        return { connections, toggles, tiles, wide, left, isPart: !!this._part };
    }

    _isBackdrop(item) {
        return item === this._gnomeLayout._overlay || item === this.connectionCard ||
            item === this.glass.actor;
    }

    _isWide(item) {
        return item === this._mediaCard?.actor || !!item.slider || this._span(item) > 1;
    }

    // Height between the bar and the bottom of the screen, less the gaps
    room() {
        return Main.layoutManager.primaryMonitor.height - this._barHeight - 2 * SCREEN_GAP;
    }

    _colour(item) {
        // The row at the bottom is right on the glass
        if (item !== this._gnomeLayout._overlay && item !== this.glass.actor &&
            !this._connections.has(item) && !this._systemItems.has(item))
            item.set_style(this._part && !this._tiles.has(item) ? 'background-color: transparent; border-color: transparent;' : this._cardStyle);
    }

    // Everything done to an item of GNOME's is undone by its entry in _undo
    _decorate(item) {
        if (this._isBackdrop(item))
            return;
        let undo = [() => item.set_style(null)];
        this._undo.set(item, undo);
        this._colour(item);

        if (item !== this._focus && item !== this._mediaCard?.actor) {
            let name = this._connections.has(item) ? 'fusion-cc-connection'
                : this._systemItems.has(item) ? 'fusion-cc-system' : 'fusion-cc-card';
            item.add_style_class_name(name);
            undo.push(() => item.remove_style_class_name(name));
        } else {
            item.add_style_class_name('fusion-cc-card');
        }

        // The toggle itself, or the one inside a toggle with a submenu
        let toggle = item instanceof QuickToggle ? item : item._box?.get_first_child();
        if (this._tiles.has(item) && toggle instanceof QuickToggle)
            this._decorateTile(toggle, undo);
        else if (toggle instanceof QuickToggle)
            this._decorateToggle(item, toggle, undo);
        if (item.slider && item._iconButton && item._menuButton)
            this._decorateSlider(item, undo);
        if (item.menu)
            this._placeSubmenu(item, undo);

        if (item === this._brightness) {
            let { iconName } = item;
            item.iconName = 'weather-clear-symbolic';
            undo.push(() => (item.iconName = iconName));
        } else if (item === this._soundOutput) {
            this._decorateSoundOutput(item, undo);
        }
    }

    // The round button beside the slider lists the devices to play on. GNOME
    // hides it with one device; here it stays, as it also leads to the settings.
    // As on a Mac, the card itself opens the list too
    _decorateSoundOutput(item, undo) {
        let button = item._menuButton;
        let icon = button.child;
        let gnomeIcon = icon.icon_name;
        icon.gicon = Gio.icon_new_for_string(SOUND_OUTPUT_ICON);
        button.add_style_class_name('fusion-cc-round-button');
        item._sync = () => {
            Object.getPrototypeOf(item)._sync.call(item);
            item.menuEnabled = true;
        };
        item._sync();
        item.reactive = true;
        let id = item.connect('clicked', () => item.menu.open());
        undo.push(() => {
            item.disconnect(id);
            item.reactive = false;
            delete item._sync;
            item._sync();
            button.remove_style_class_name('fusion-cc-round-button');
            icon.icon_name = gnomeIcon;
        });
    }

    // A small square: the icon with the name below it
    _decorateTile(toggle, undo) {
        let { _box: box, _icon: icon, _title: title, _subtitle: subtitle } = toggle;
        let labels = title.get_parent();
        let hideState = () => subtitle.hide();
        let id = toggle.connect('notify::subtitle', hideState);
        hideState();
        box.vertical = true;
        box.y_align = Clutter.ActorAlign.CENTER;
        [icon, labels, title].forEach(actor => (actor.x_align = Clutter.ActorAlign.CENTER));
        toggle.add_style_class_name('fusion-cc-tile');
        undo.push(() => {
            toggle.remove_style_class_name('fusion-cc-tile');
            icon.x_align = Clutter.ActorAlign.FILL;
            [labels, title].forEach(actor => (actor.x_align = Clutter.ActorAlign.START));
            box.y_align = Clutter.ActorAlign.FILL;
            box.vertical = false;
            toggle.disconnect(id);
            toggle.notify('subtitle');
        });
    }

    _decorateToggle(item, toggle, undo) {
        // Say "On" or "Off" when there is nothing better to say. The row of
        // background apps only opens its own menu: nothing to switch there.
        let isSwitch = toggle !== item || !item.menu;
        let showState = () => {
            // Beside a switch it says nothing new
            if (isSwitch && !toggle.subtitle) {
                toggle._subtitle.set({
                    text: toggle.checked ? 'On' : 'Off',
                    visible: !this._hasSwitch(item),
                });
            }
        };
        if (isSwitch)
            this._addSwitch(item, toggle, showState, undo);
        let ids = ['notify::subtitle', 'notify::checked'].map(s => toggle.connect(s, showState));
        showState();
        // A circle, not stretched to the height of the card
        toggle._icon.y_align = Clutter.ActorAlign.CENTER;
        undo.push(() => {
            toggle._icon.y_align = Clutter.ActorAlign.FILL;
            ids.forEach(id => toggle.disconnect(id));
            toggle.notify('subtitle');
        });
        if (toggle === item)
            return;

        // As on a Mac: the round icon switches, the rest opens the details
        let onDetails = false;
        let clickId = toggle.connect('captured-event', (actor, event) => {
            let type = event.type();
            if (type === Clutter.EventType.BUTTON_PRESS) {
                let [x] = event.get_coords();
                let [iconX] = toggle._icon.get_transformed_position();
                let [iconWidth] = toggle._icon.get_transformed_size();
                onDetails = event.get_button() === 1 && item.menuEnabled && !this._hasSwitch(item) &&
                    (x < iconX - iconWidth / 2 || x > iconX + iconWidth * 1.2);
                return onDetails;
            }
            if (type === Clutter.EventType.BUTTON_RELEASE && onDetails) {
                onDetails = false;
                item.menu.open();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        // GNOME brightens the arrow through an offscreen effect; the flat one needs none
        let effects = item._menuButton?.get_effects().filter(e => e.enabled) ?? [];
        effects.forEach(effect => effect.set_enabled(false));
        undo.push(() => {
            toggle.disconnect(clickId);
            effects.forEach(effect => effect.set_enabled(true));
        });
    }

    _hasSwitch(item) {
        return this._partLooks.has(item) && !!this._part?.items.includes(item);
    }

    // In the menu of its own icon: the name with a switch, as on a Mac. A click
    // anywhere on that line switches. The power mode is a choice, not on or off
    _addSwitch(item, toggle, showState, undo) {
        let { _powerProfiles: power, _network: network } = Main.panel.statusArea.quickSettings;
        if (power?.quickSettingsItems.includes(item))
            return;
        let look = new MacSwitch();
        let sync = () => look.set(toggle.checked);
        let id = toggle.connect('notify::checked', sync);
        sync();
        look.actor.hide();
        toggle._box.add_child(look.actor);
        this._partLooks.set(item, isPart => {
            look.actor.visible = isPart;
            toggle._icon.visible = !isPart;
            showState();
            // The only VPN is named in this line already
            if (item === network?._vpnToggle)
                item._itemsSection.actor.visible = !(isPart && item._items.size === 1);
        });
        undo.push(() => {
            this._partLooks.delete(item);
            toggle.disconnect(id);
            look.actor.destroy();
        });
    }

    // For the sound: off is muted
    _addMuteSwitch(item, line, undo) {
        let look = new MacSwitch();
        let sync = () => look.set(item.iconName !== 'audio-volume-muted-symbolic');
        let id = item.connect('notify::icon-name', sync);
        sync();
        let button = new St.Button({
            child: look.actor,
            accessible_name: 'Sound',
            can_focus: true,
            visible: false,
        });
        // What a click on GNOME's icon does
        button.connect('clicked', () => item.emit('icon-clicked'));
        line.add_child(button);
        this._partLooks.set(item, isPart => (button.visible = isPart));
        undo.push(() => {
            this._partLooks.delete(item);
            item.disconnect(id);
        });
    }

    // Name on top, the icon inside the thick track
    _decorateSlider(item, undo) {
        let row = item.get_child();
        let bin = item.slider.get_parent();
        let { _iconButton: icon, _menuButton: arrow } = item;
        [icon, bin, arrow].forEach(child => row.remove_child(child));

        let card = new St.BoxLayout({ vertical: true, x_expand: true });
        let title = this._sliderTitles.get(item);
        if (title) {
            let line = new St.BoxLayout();
            line.add_child(new St.Label({
                style_class: 'fusion-cc-title',
                text: title,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            }));
            if (item === this._soundOutput)
                this._addMuteSwitch(item, line, undo);
            card.add_child(line);
        }
        let track = new St.Widget({ layout_manager: new Clutter.BinLayout(), x_expand: true });
        track.add_child(createSliderLook(item.slider));
        track.add_child(bin);
        track.add_child(icon);
        icon.x_align = Clutter.ActorAlign.START;
        icon.y_align = Clutter.ActorAlign.CENTER;
        icon.x_expand = true;
        icon.add_style_class_name('fusion-cc-slider-icon');
        // It is where the knob is at zero, and must not catch the drag
        let { iconReactive } = item;
        item.iconReactive = false;
        let line = new St.BoxLayout({ style_class: 'fusion-cc-slider-line', x_expand: true });
        line.add_child(track);
        line.add_child(arrow);
        card.add_child(line);
        item.set_child(card);
        // Clutter shows an actor that gets a new parent
        arrow.visible = item.menuEnabled;

        undo.push(() => {
            item.iconReactive = iconReactive;
            track.remove_child(bin);
            track.remove_child(icon);
            line.remove_child(arrow);
            icon.x_align = icon.y_align = Clutter.ActorAlign.FILL;
            icon.x_expand = false;
            icon.remove_style_class_name('fusion-cc-slider-icon');
            [icon, bin, arrow].forEach(child => row.add_child(child));
            arrow.visible = item.menuEnabled;
            item.set_child(row);
            card.destroy();
        });
    }

    _placeSubmenu(item, undo) {
        let { menu } = item;
        let constraint = menu.actor.get_constraints()
            .find(c => c instanceof Clutter.BindConstraint);
        if (!constraint)
            return;
        // GNOME goes by the button, which may be inside a row
        constraint.source = item;
        let id = menu.connect('open-state-changed', (m, open) => {
            if (open)
                constraint.offset = this._layout.dropOf(item);
        });
        undo.push(() => {
            menu.disconnect(id);
            menu.close(0);
            constraint.source = menu.sourceActor;
            constraint.offset = menu.sourceActor.height;
        });
    }

    disable() {
        this._grid?.disconnectObject(this);
        if (this._buildId)
            GLib.source_remove(this._buildId);
        this._buildId = 0;
        if (!this._layout)
            return;
        if (this._warmUpId)
            GLib.source_remove(this._warmUpId);
        this._warmUpId = 0;
        if (!this._menu.isOpen)
            this._menu.actor.hide();
        this._menu.close(0);
        this._showPart(null);
        this._menu.disconnectObject(this);
        this._stopFollowing();
        this._statusIcons.destroy();
        this._statusIcons = null;
        this._settings.disconnectIds(this._focusSettingsIds);
        this._bell?.disconnectObject(this);
        this._bell?._sync();
        this._bell = null;
        this._focusIndicator.destroy();
        this._focusIndicator = this._moon = null;
        Main.panel.statusArea.quickSettings.disconnectObject(this);
        this._button.disconnectObject(this);
        this._button.checked = false;
        delete this._menu._setDimmed;
        this._menu._boxPointer.offscreen_redirect = this._gnomeRedirect;
        this._settings.disconnectIds(this._settingsIds);
        this._releaseCards();
        if (this._media)
            this._media.onChange = null;

        let spans = new Map([...this._undo.keys()].map(item => [item, this._span(item)]));
        this._undo.forEach(undo => undo.reverse().forEach(step => step()));
        this._undo.clear();

        this._mediaCard?.actor.destroy();
        Gio.Settings.unbind(this._focus, 'checked');
        [this._focus, this.connectionCard].forEach(actor => {
            spans.delete(actor);
            actor.destroy();
        });
        spans.delete(this._mediaCard?.actor);
        this.glass.destroy();

        this._grid.clip_to_allocation = false;
        this._grid.layout_manager = this._gnomeLayout;
        spans.forEach((span, item) =>
            this._gnomeLayout.child_set_property(this._grid, item, 'column-span', span));
        this._mediaCard = this._focus = this.connectionCard = this._layout = null;
    }
}
