import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { DockItem } from './dockItem.js';
import { FusionMenu } from './contextMenu.js';

Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');

const REFRESH_DELAY_MS = 300;
const STACK_LIMIT = 12;

function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri,
            global.create_app_launch_context(0, -1));
    } catch (e) {
        Main.notifyError('Could not open', e.message);
    }
}

// Coalesces bursts of file monitor events into one refresh
class Debouncer {
    constructor(callback) {
        this._callback = callback;
        this._id = 0;
    }

    queue() {
        if (this._id)
            return;
        this._id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REFRESH_DELAY_MS, () => {
            this._id = 0;
            this._callback();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._id)
            GLib.source_remove(this._id);
        this._id = 0;
    }
}

// ============================================
// Trash
// ============================================

class TrashMenu extends FusionMenu {
    constructor(item) {
        super(item, 'BOTTOM');
        this._item = item;
    }

    _buildMenu() {
        this.menu.addAction('Open', () => openUri('trash:///'));
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        let empty = this.menu.addAction('Empty Trash…', () => this._item.emptyTrash());
        empty.setSensitive(this._item.itemCount > 0);
    }
}

/**
 * Trash at the end of the dock: full/empty icon, click opens it,
 * right-click offers Empty Trash, and dropping a pinned app removes it.
 */
export function createTrashItem(dock) {
    let item = new DockItem({
        iconName: 'user-trash',
        label: 'Trash',
        iconSize: dock.iconSize,
        maxScale: dock.maxScale,
        styleClass: 'fusion-dock-trash',
    });

    let file = Gio.File.new_for_uri('trash:///');
    let monitor = null;
    let cancellable = new Gio.Cancellable();
    item.itemCount = 0;

    let refresh = () => {
        file.query_info_async('trash::item-count', Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT, cancellable, (f, res) => {
                try {
                    let info = f.query_info_finish(res);
                    item.itemCount = info.get_attribute_uint32('trash::item-count');
                } catch (e) {
                    if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        return;
                    item.itemCount = 0;
                }
                item.setIcon({ iconName: item.itemCount > 0 ? 'user-trash-full' : 'user-trash' });
            });
    };
    let debouncer = new Debouncer(refresh);

    try {
        monitor = file.monitor_directory(Gio.FileMonitorFlags.NONE, null);
        monitor.connect('changed', () => debouncer.queue());
    } catch (e) {
        // No trash backend (gvfs missing): the icon just stays empty
    }
    refresh();

    item.emptyTrash = () => {
        Gio.DBus.session.call(
            'org.gnome.Nautilus',
            '/org/gnome/Nautilus/FileOperations2',
            'org.gnome.Nautilus.FileOperations2',
            'EmptyTrash',
            new GLib.Variant('(ba{sv})', [true, {}]),
            null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    conn.call_finish(res);
                } catch (e) {
                    // No Files app to ask for confirmation: show the trash instead
                    openUri('trash:///');
                }
            });
    };

    let menu = null;
    item.connect('activate', (actor, button) => {
        if (button === Clutter.BUTTON_SECONDARY) {
            menu ??= new TrashMenu(item);
            menu.popup();
        } else {
            openUri('trash:///');
        }
    });

    // Drag a pinned app onto the trash to remove it from the dock
    let favoriteOf = source => {
        let app = source?._app;
        return app && AppFavorites.getAppFavorites().isFavorite(app.get_id()) ? app : null;
    };
    let laterId = 0;
    item._delegate = {
        handleDragOver: source => {
            if (!favoriteOf(source))
                return DND.DragMotionResult.CONTINUE;
            item.add_style_pseudo_class('drop');
            return DND.DragMotionResult.MOVE_DROP;
        },
        acceptDrop: source => {
            item.remove_style_pseudo_class('drop');
            let app = favoriteOf(source);
            if (!app)
                return false;

            // After the drag finishes with the source icon
            laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                laterId = 0;
                AppFavorites.getAppFavorites().removeFavorite(app.get_id());
                return GLib.SOURCE_REMOVE;
            });
            return true;
        },
    };
    let dragMonitor = {
        dragMotion: event => {
            if (!item.contains(event.targetActor))
                item.remove_style_pseudo_class('drop');
            return DND.DragMotionResult.CONTINUE;
        },
    };
    DND.addDragMonitor(dragMonitor);

    item.connect('destroy', () => {
        DND.removeDragMonitor(dragMonitor);
        if (laterId)
            global.compositor.get_laters().remove(laterId);
        cancellable.cancel();
        debouncer.destroy();
        monitor?.cancel();
        menu?.destroy();
        menu = null;
    });

    return item;
}

// ============================================
// Folder stacks (Downloads, Documents)
// ============================================

class StackMenu extends FusionMenu {
    constructor(item, folder, label) {
        super(item, 'BOTTOM');
        this._item = item;
        this._folder = folder;
        this._label = label;
        this.menu.actor.add_style_class_name('fusion-stack-menu');
    }

    _buildMenu() {
        let entries = this._item.entries;
        if (entries.length === 0) {
            let empty = new PopupMenu.PopupMenuItem('No items', { reactive: false });
            empty.add_style_class_name('fusion-stack-empty');
            this.menu.addMenuItem(empty);
        }

        entries.forEach(entry => {
            let menuItem = new PopupMenu.PopupImageMenuItem(entry.name, entry.icon);
            menuItem.add_style_class_name('fusion-stack-entry');
            menuItem.label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
            menuItem.connect('activate', () => openUri(entry.uri));
            this.menu.addMenuItem(menuItem);
        });

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction(`Open ${this._label}`, () => openUri(this._folder.get_uri()));
    }
}

/**
 * Folder in the dock that pops up its most recent files (macOS stack).
 * Returns null when the folder doesn't exist.
 */
export function createFolderStackItem(dock, directory, label, iconName) {
    let path = GLib.get_user_special_dir(directory);
    if (!path || !GLib.file_test(path, GLib.FileTest.IS_DIR) || path === GLib.get_home_dir())
        return null;

    let folder = Gio.File.new_for_path(path);
    let item = new DockItem({
        iconName,
        label,
        iconSize: dock.iconSize,
        maxScale: dock.maxScale,
        styleClass: 'fusion-dock-stack',
    });
    item.entries = [];

    let cancellable = new Gio.Cancellable();
    let refresh = async () => {
        try {
            let enumerator = await folder.enumerate_children_async(
                'standard::name,standard::display-name,standard::icon,standard::is-hidden,standard::is-backup,time::modified',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, cancellable);

            let infos = [];
            for (;;) {
                let batch = await enumerator.next_files_async(100, GLib.PRIORITY_LOW, cancellable);
                if (batch.length === 0)
                    break;
                infos.push(...batch.filter(i => !i.get_is_hidden() && !i.get_is_backup()));
            }
            enumerator.close_async(GLib.PRIORITY_LOW, null, null);

            item.entries = infos
                .sort((a, b) =>
                    b.get_attribute_uint64('time::modified') - a.get_attribute_uint64('time::modified'))
                .slice(0, STACK_LIMIT)
                .map(info => ({
                    name: info.get_display_name(),
                    icon: info.get_icon(),
                    uri: folder.get_child(info.get_name()).get_uri(),
                }));
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                item.entries = [];
        }
    };
    let debouncer = new Debouncer(() => refresh());

    let monitor = null;
    try {
        monitor = folder.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        monitor.connect('changed', () => debouncer.queue());
    } catch (e) {}
    refresh();

    let menu = null;
    item.connect('activate', (actor, button) => {
        if (button === Clutter.BUTTON_SECONDARY) {
            openUri(folder.get_uri());
            return;
        }
        menu ??= new StackMenu(item, folder, label);
        menu.popup();
    });

    item.connect('destroy', () => {
        cancellable.cancel();
        debouncer.destroy();
        monitor?.cancel();
        menu?.destroy();
        menu = null;
    });

    return item;
}
