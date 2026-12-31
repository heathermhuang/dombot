const {
  withXcodeProject,
  withEntitlementsPlist,
} = require('expo/config-plugins');

module.exports = ({ config }) => {
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  if (projectId) config.extra = { ...config.extra, eas: { projectId } };
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  config.extra = {
    ...config.extra,
    androidPushConfigured: !!googleServicesFile,
  };
  if (googleServicesFile)
    config.android.googleServicesFile = googleServicesFile;
  if (process.env.DOMAINS_IOS_ARCHIVE !== '1') return config;

  const team = 'KAN26DP8R6';
  config.ios.appleTeamId = team;
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults['aps-environment'] = 'production';
    return mod;
  });
  return withXcodeProject(config, (mod) => {
    const buildConfigs = mod.modResults.pbxXCBuildConfigurationSection();
    const release = Object.values(buildConfigs).find(
      (entry) =>
        entry.name === 'Release' &&
        entry.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER?.replaceAll('"', '') ===
          config.ios.bundleIdentifier,
    );
    if (!release) throw new Error('Missing Domains release target');
    Object.assign(release.buildSettings, {
      DEVELOPMENT_TEAM: team,
      CODE_SIGN_STYLE: 'Manual',
      CODE_SIGN_IDENTITY: '"Apple Distribution"',
      PROVISIONING_PROFILE_SPECIFIER: '"Domains App Store Beta"',
    });
    return mod;
  });
};
