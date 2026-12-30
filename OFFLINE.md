# Offline web game

Open the game once online and wait for **Ready to play offline**. The installable manifest supports adding Liora to an Android home screen. Existing Godot userfs and preferences are unchanged.

The service worker prepares a complete snapshot of the active index and its referenced pack chunks, engine, learning voices, audio worklets, icon, splash and music. It keeps the last complete release until the next release is fully cached. Content is cached only under the game scope; no save storage is cleared. Online navigation checks the current site; offline navigation falls back to the completed release. The regular and secret playtest routes still maintain their usual independent saves.

For future releases, preserve the manifest and offline script tags and the startup promise in index.html. Use unique pack chunk names per release, as the existing publisher does; do not overwrite previously published chunk content. The service worker extracts the current pack list from each HTML loader rather than requiring a manually updated asset list. When adding new external runtime assets (not in the Godot PCK), include them in the worker's required asset list. Test offline with the server actually stopped and then resume a saved game. Do not clear browser site data as a release step.

The browser manages local storage; clearing site data or storage eviction can remove offline resources and saved progress. A fresh device needs one online download.
