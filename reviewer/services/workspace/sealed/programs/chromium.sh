#!/bin/sh
# Starts the image's headless Chromium for the app's browser test, which takes only the name of a
# program. Chromium's own sandbox needs rights that the sealed machine does not give. The machine
# is the boundary.
exec /ms-playwright/chromium_headless_shell-*/chrome-*/chrome-headless-shell --no-sandbox "$@"
