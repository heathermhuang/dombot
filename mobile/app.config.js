module.exports = ({ config }) => {
  const projectId =
    process.env.EXPO_PUBLIC_EAS_PROJECT_ID || config.extra?.eas?.projectId;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  if (
    process.env.EAS_BUILD_PROFILE === 'beta' &&
    (!projectId ||
      (process.env.EAS_BUILD_PLATFORM === 'android' && !googleServicesFile))
  ) {
    throw new Error(
      'Beta requires an EAS project and Android Firebase configuration.',
    );
  }
  return {
    ...config,
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    extra: { ...config.extra, ...(projectId ? { eas: { projectId } } : {}) },
  };
};
