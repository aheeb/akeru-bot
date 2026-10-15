const { withXcodeProject } = require("expo/config-plugins");

// Expo only stamps ios.appleTeamId onto the targets it creates itself. The
// share extension target from expo-sharing is left without a team, so Xcode's
// automatic signing registers its App ID without the shared App Group and the
// build fails. Stamp the team onto every target. Must be registered before the
// plugins that add targets: same-type mods run last-registered-first.
module.exports = function withIosDevelopmentTeamOnAllTargets(config) {
  const teamId = config.ios?.appleTeamId;
  if (!teamId) return config;

  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    const buildConfigurations = project.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(buildConfigurations)) {
      if (typeof entry !== "object" || !entry.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER) continue;
      entry.buildSettings.DEVELOPMENT_TEAM = teamId;
    }

    const nativeTargets = project.pbxNativeTargetSection();
    for (const [uuid, target] of Object.entries(nativeTargets)) {
      if (typeof target !== "object") continue;
      project.addTargetAttribute("DevelopmentTeam", teamId, { uuid });
    }
    return modConfig;
  });
};
