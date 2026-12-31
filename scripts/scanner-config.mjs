// Called by the CI configuration tests. Only the gateway and readiness
// Worker run the page probe. The tenant uses a fixed DNS resolver.
export function checkScannerConfig(config) {
  const flags = config.compatibility_flags;
  if (
    !Array.isArray(flags) ||
    !flags.includes('global_fetch_strictly_public') ||
    flags.includes('global_fetch_private_origin')
  )
    throw new Error('Page probes require public fetch routing');
}
