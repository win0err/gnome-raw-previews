# RAW Previews for GNOME

**RAW Previews** shows camera RAW photos in GNOME the way the camera saw them: \
in the preview on <kbd>Space</kbd> in Files, and in the Files thumbnails themselves. \
It works with every RAW format [Exiv2](https://exiv2.org/) can read previews from.

## Requirements

- GNOME 51 or newer. Older versions aren't supported.
  Tested on Fedora 45 with Sushi 51.2 and Files 51.1.
- [Exiv2](https://exiv2.org/), the only dependency: `sudo dnf install exiv2`
- ImageMagick, optional. Without it, thumbnails of vertical shots are sideways. \
  Exiftool doesn't help there: it edits metadata instead of pixels.

## Installation

Clone this repository, navigate to the cloned directory and run:
```bash
$ git clone https://github.com/win0err/gnome-raw-previews.git
$ cd gnome-raw-previews
$ make install
```
Both files go into `~/.local/share`. No root needed.

#### After installation:
1. The Sushi preview is used from the next start of Sushi. It exits by itself about twelve
   seconds after the last preview is closed;
2. Files keeps the thumbnails it has made, so have it start over:
```bash
$ nautilus -q && rm -rf ~/.cache/thumbnails
```

## Uninstallation
```bash
$ make uninstall
```

## Credits

The extraction logic and the idea of applying the raw file's orientation come from
[sushi-raw-preview](https://github.com/histerick/sushi-raw-preview) by Erick Salamanca, a plugin
for Sushi up to 50. The thumbnailer follows the approach of
[nautilus-raw-thumbnails](https://github.com/emuskardin/nautilus-raw-thumbnails). The renderer is
modelled on the image viewer of [GNOME Sushi](https://gitlab.gnome.org/GNOME/sushi).

GPL-3.0-or-later, see [LICENSE](LICENSE).

---
_Vibecoded by [Sergei Kolesnikov](https://github.com/win0err)_
