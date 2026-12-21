import { test } from "orca/testing";
import { THEME_IDS, nextThemeId, normalizeSettings, parseSettingsPatch } from "../src/worker.ts";
test("Horizon day and night cycle and migrate the old daylight preset", () => {
  if (THEME_IDS.length !== 2 || nextThemeId("horizon-light") !== "obsidian-horizon" ||
      normalizeSettings({activeTheme:"daylight-caustics"}).activeTheme !== "horizon-light") throw Error("Theme migration failed");
});
test("Power Tools starts folded and native repair requires explicit opt-in", () => {
  const prefs = normalizeSettings({showMinis:true});
  if (prefs.followUpdates || prefs.expandStats || !prefs.edgeGlow || "showMinis" in prefs ||
      parseSettingsPatch({showMinis:true}).ok || !parseSettingsPatch({eventLog:false}).ok) throw Error("Unexpected settings");
});
