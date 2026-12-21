# Verifying a release

Use Node.js 22.18 or later and the Orca CLI from a clean checkout outside the application folder. Run the following from the repository root.

```sh
node test/run-tests.mjs
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

The suite checks the manifest, theme slots, settings normalization, worker lifecycle, bot handoffs, holiday calendar, translation catalog and a temporary renderer installation and rollback. The rollback test uses fixtures and leaves the running application alone.

## Browser checks

Serve this directory locally on a loopback address. Open `test/native-browser.html` in Chromium. It should display **PASS**. It uses synthetic messages, a simulated Orca settings bridge and the same interface modules shipped with the integration. It exercises all 11 languages, changing the host language, the published plugin key, cleanup after remount and settings changes in both directions. It does not contact live bots. The check covers switching and catalog completeness. Translation quality still benefits from native-speaker review.

For a visual check, open `test/preview.html#dark`. Other views include `#light`, `#overview`, `#events`, `#skin`, `#forest` and `#pets`. Run `node test/surface-pixels.mjs` with the path to Chrome or Edge in `CHROME_PATH` for the corner tests.

## Before tagging

- Check that the tag is `v` followed by the exact version in `orca-plugin.json`. Keep the repository topic `orca-plugin`.
- Check that the repository URL, owner in `native/host.js`, menu selectors and test fixture agree. Avoid renaming or moving a listed repository without coordinating with Orca.
- Keep local records, application backups, developer settings and private chat data out of the release. Generate screenshots from the example page.
- Publish a new tag for any change. The community catalog pins existing versions.
- Verify the [community directory entry](https://www.onorca.dev/plugins/starryhe37/obsidian-prism-orca) separately. Local validation does not establish catalog acceptance.
