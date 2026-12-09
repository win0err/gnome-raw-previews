#!/usr/bin/make -f

.PHONY : install uninstall

PREFIX ?= $(HOME)/.local
DATADIR = $(PREFIX)/share

SUSHI_PLUGIN = $(DATADIR)/sushi/plugins-1/rawPreview.js
THUMBNAILER = $(DATADIR)/thumbnailers/rawThumbnailer.thumbnailer

install :
	install -Dm644 src/rawPreview.js $(SUSHI_PLUGIN)
	install -Dm644 src/rawThumbnailer.thumbnailer $(THUMBNAILER)

uninstall :
	rm -f $(SUSHI_PLUGIN) $(THUMBNAILER)
