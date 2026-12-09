/* SPDX-License-Identifier: GPL-3.0-or-later
 * SPDX-FileCopyrightText: 2026 Sergei Kolesnikov
 *
 * Preview of camera RAW images for GNOME Sushi, installed as a plugin in
 * ~/.local/share/sushi/plugins-1/
 *
 * Sushi has no loader for RAW images. Without one, glycin decodes TIFF-based RAW
 * files (NEF, CR2, ARW, ...) as plain TIFFs, which yields the tiny thumbnail in
 * the first directory, and can't display the other RAW formats at all.
 *
 * Cameras embed a fully processed image in their RAW files. Exiv2 lists and
 * extracts those, and the largest one glycin can decode is displayed. Formats
 * glycin supports itself are left to the built-in image renderer.
 *
 * The extraction logic is a port of the plugin for Sushi <= 50 by Erick Salamanca at
 * https://github.com/histerick/sushi-raw-preview
 */

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';
import Gly from 'gi://Gly';
import GlyGtk4 from 'gi://GlyGtk4';

import {Renderer, ResizePolicy} from 'resource:///org/gnome/NautilusPreviewer/plugin-api-1.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
Gio._promisify(Gly.Loader.prototype, 'load_async', 'load_finish');
Gio._promisify(Gly.Image.prototype, 'next_frame_async', 'next_frame_finish');

const EXIV2 = GLib.find_program_in_path('exiv2');

/** Raw image formats Exiv2 can read, as declared by shared-mime-info.
 *  Other raw formats, such as Sigma X3F, are left to Sushi. */
const RAW_CONTENT_TYPES = [
    'image/x-adobe-dng',
    'image/x-canon-cr2',
    'image/x-canon-cr3',
    'image/x-epson-erf',
    'image/x-fuji-raf',
    'image/x-hasselblad-3fr',
    'image/x-hasselblad-fff',
    'image/x-kodak-dcr',
    'image/x-kodak-k25',
    'image/x-kodak-kdc',
    'image/x-leaf-mos',
    'image/x-mamiya-mef',
    'image/x-minolta-mrw',
    'image/x-nikon-nef',
    'image/x-nikon-nrw',
    'image/x-olympus-orf',
    'image/x-panasonic-rw',
    'image/x-panasonic-rw2',
    'image/x-pentax-pef',
    'image/x-phaseone-iiq',
    'image/x-samsung-srw',
    'image/x-sinar-sti',
    'image/x-sony-arw',
    'image/x-sony-sr2',
    'image/x-sony-srf',
];

/** A texture displaying the EXIF orientation of the raw file it was extracted from.
 *  Previews rarely carry a usable orientation of their own. */
const OrientedTexture = GObject.registerClass({
    Implements: [Gdk.Paintable],
}, class OrientedTexture extends GObject.Object {
    constructor(texture, orientation) {
        super();
        this._texture = texture;
        this._orientation = orientation;
    }

    get #isRotated() {
        return this._orientation >= 5;
    }

    vfunc_get_intrinsic_width() {
        return this.#isRotated ? this._texture.get_height() : this._texture.get_width();
    }

    vfunc_get_intrinsic_height() {
        return this.#isRotated ? this._texture.get_width() : this._texture.get_height();
    }

    vfunc_snapshot(snapshot, width, height) {
        // The texture is centred on the origin, so that the transform keeps it so
        const textureWidth = this.#isRotated ? height : width;
        const textureHeight = this.#isRotated ? width : height;
        const textureRect = new Graphene.Rect();
        textureRect.init(-textureWidth / 2, -textureHeight / 2, textureWidth, textureHeight);

        const center = new Graphene.Point();
        center.init(width / 2, height / 2);

        snapshot.save();
        snapshot.translate(center);
        // The operations are applied to the texture from bottom to top
        switch (this._orientation) {
        case 2: // Flip horizontally
            snapshot.scale(-1, 1);
            break;
        case 3: // Rotate by 180°
            snapshot.rotate(180);
            break;
        case 4: // Flip vertically
            snapshot.scale(1, -1);
            break;
        case 5: // Rotate by 90° clockwise, flip horizontally
            snapshot.scale(-1, 1);
            snapshot.rotate(90);
            break;
        case 6: // Rotate by 90° clockwise
            snapshot.rotate(90);
            break;
        case 7: // Rotate by 90° counter-clockwise, flip horizontally
            snapshot.scale(-1, 1);
            snapshot.rotate(-90);
            break;
        case 8: // Rotate by 90° counter-clockwise
            snapshot.rotate(-90);
            break;
        }
        snapshot.append_node(Gsk.TextureNode.new(this._texture, textureRect));
        snapshot.restore();
    }
});

export const Klass = class RawPreview extends Adw.Bin {
    static {
        GObject.registerClass({
            Implements: [Renderer],
        }, this);
    }

    _handleClick(numClicks) {
        if (numClicks === 2)
            this.activate_action('win.fullscreen', null);
    }

    constructor(file, _fileInfo, constructProperties = {}) {
        super({
            halign: Gtk.Align.CENTER,
            valign: Gtk.Align.CENTER,
            ...constructProperties,
        });

        this._picture = new Gtk.Picture({content_fit: Gtk.ContentFit.SCALE_DOWN});
        this.set_child(this._picture);

        const clickHandler = new Gtk.GestureClick();
        clickHandler.connect_object(
            'pressed',
            (_, numClicks) => this._handleClick(numClicks),
            this, GObject.ConnectFlags.DEFAULT
        );
        this.add_controller(clickHandler);

        this._loadFile(file)
            .catch(error => this.markFailed(error));

        this.markInitialized();
    }

    cleanup() {
        this._picture.set_paintable(null);
        this._paintable = null;
    }

    async _loadFile(file) {
        const path = file.get_path();
        if (path) {
            try {
                if (await this.#loadPreview(path))
                    return;
            } catch (error) {
                if (this.cancellable.is_cancelled())
                    throw error;
                console.warn(`Failed to extract a preview of ${path}`, error);
            }
        }

        await this.#display(Gly.Loader.new(file));
    }

    /** @param {string} path of a local file
     *  @returns {Promise<boolean>} whether a preview is displayed */
    async #loadPreview(path) {
        const previews = await this.#listPreviews(path);
        if (previews.length === 0)
            return false;

        const tmpDir = GLib.dir_make_tmp('sushi-raw-XXXXXX');
        try {
            const orientation = await this.#readOrientation(path);
            await this.#run([EXIV2, '-ep', '-l', tmpDir, path]);
            const files = this.#listExtractedPreviews(tmpDir);

            for (const index of previews) {
                const file = files.get(index);
                if (!file)
                    continue;

                const loader = Gly.Loader.new(file);
                loader.set_apply_transformations(orientation === null);
                try {
                    await this.#display(loader, orientation);
                    return true;
                } catch (error) {
                    if (this.cancellable.is_cancelled())
                        throw error;
                    // Exiv2 also lists previews that aren't images, such as raw data of reduced size
                    console.warn(`Failed to load preview ${index} of ${path}`, error);
                }
            }
            return false;
        } finally {
            this.#deleteDirectory(tmpDir);
        }
    }

    /** @param {Gly.Loader} loader
     *  @param {number?} orientation EXIF orientation to display the image with,
     *      or null to apply the one of the image itself */
    async #display(loader, orientation = 1) {
        const image = await loader.load_async(this.cancellable);
        const frame = await image.next_frame_async(this.cancellable);
        const texture = GlyGtk4.frame_get_texture(frame);
        this._paintable = orientation > 1 ? new OrientedTexture(texture, orientation) : texture;
        this._picture.set_paintable(this._paintable);
        this.markReady();
    }

    /** @param {string[]} argv
     *  @returns {Promise<string>} the output on stdout */
    async #run(argv) {
        const flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE;
        const subprocess = Gio.Subprocess.new(argv, flags);
        const [stdout] = await subprocess.communicate_utf8_async(null, this.cancellable);
        if (!subprocess.get_successful())
            throw new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED,
                `${argv.join(' ')} ${subprocess.get_if_exited()
                    ? `exited with status ${subprocess.get_exit_status()}`
                    : `was killed by signal ${subprocess.get_term_sig()}`}`);
        return stdout;
    }

    /** @param {string} path
     *  @returns {Promise<number[]>} indexes of the previews of the file, largest first */
    async #listPreviews(path) {
        const listing = await this.#run([EXIV2, '-pp', path]);
        // Exiv2 lists the previews by size, smallest first
        return [...listing.matchAll(/^Preview (\d+):/gm)].map(match => Number(match[1])).reverse();
    }

    /** @param {string} directory exiv2 extracted the previews into
     *  @returns {Map<number, Gio.File>} by preview index */
    #listExtractedPreviews(directory) {
        const files = new Map();
        const dir = Gio.File.new_for_path(directory);
        const enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (const info of enumerator) {
            const match = info.get_name().match(/-preview(\d+)\./);
            if (match)
                files.set(Number(match[1]), dir.get_child(info.get_name()));
        }
        enumerator.close(null);
        return files;
    }

    /** @param {string} path
     *  @returns {Promise<number?>} the EXIF orientation of the file, from 1 to 8 */
    async #readOrientation(path) {
        const output = await this.#run([EXIV2, '-K', 'Exif.Image.Orientation', '-Pv', path]);
        const orientation = Number(output.trim());
        return orientation >= 1 && orientation <= 8 ? orientation : null;
    }

    /** @param {string} path */
    #deleteDirectory(path) {
        const dir = Gio.File.new_for_path(path);
        try {
            const enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (const info of enumerator)
                dir.get_child(info.get_name()).delete(null);
            dir.delete(null);
        } catch (error) {
            console.warn(`Failed to delete ${path}`, error);
        }
    }

    vfunc_measure(orientation, _forSize) {
        const scaleFactor = this._getFractionalScaleFactor();
        const size = orientation === Gtk.Orientation.VERTICAL
            ? this._paintable?.get_intrinsic_height()
            : this._paintable?.get_intrinsic_width();
        return [1, (size ?? scaleFactor) / scaleFactor, -1, -1];
    }

    get resizePolicy() {
        return ResizePolicy.SCALED;
    }

    get topBarStyle() {
        return Adw.ToolbarStyle.RAISED_BORDER;
    }

    /**
     * Similar to {@link Gtk.Widget.get_scale_factor} but returns
     * a fraction instead rounding up to the nearest integer.
     *
     * @returns {number} */
    _getFractionalScaleFactor() {
        return this.get_native()?.get_surface()?.get_scale() ?? 1;
    }
};

// Leave formats to the built-in image renderer for which glycin provides a loader
const GLYCIN_CONTENT_TYPES = Gly.Loader.get_mime_types();

export const contentTypes = EXIV2
    ? RAW_CONTENT_TYPES.filter(type => !GLYCIN_CONTENT_TYPES.includes(type))
    : [];
