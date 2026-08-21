project(
    'airgradient-gnome-extension',
    # No version here on purpose: the git tag is the single source of truth, and
    # scripts/pack.sh stamps it into metadata.json at build time.
    meson_version: '>=1.3.0',
)

extension_uuid = 'airgradient@worxbend.dev'
extension_dir = join_paths(get_option('datadir'), 'gnome-shell', 'extensions', extension_uuid)

install_data(
    'airgradientAlerts.js',
    'airgradientHttpClient.js',
    'airgradientPopup.js',
    'airgradientPresentation.js',
    'airgradientSensors.js',
    'desktopConfig.js',
    'desktopConfigMonitor.js',
    'desktopConfigStore.js',
    'extension.js',
    'metadata.json',
    'prefs.js',
    'stylesheet.css',
    install_dir: extension_dir,
)
