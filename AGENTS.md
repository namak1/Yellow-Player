# Yellow Player

Yellow Player ships as a web player and an installable macOS app. Apply every requested player change to both editions. Keep shared features, bug fixes, defaults, styles, and settings in the common frontend under `src/`.

Run the shared build and tests and verify the affected behavior in the web player and the packaged macOS app before calling the change complete. Publish the web deployment and macOS installer from the same commit when releasing an update.

Platform integrations such as Finder's Open With menu belong in `desktop/`. Check that platform integrations preserve the shared player behavior in both editions.
