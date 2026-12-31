Pod::Spec.new do |s|
  s.name = 'DomainsWindow'
  s.version = '1.0.0'
  s.summary = 'Report the current iOS window layout to Domains.'
  s.author = 'Magic Crystal Limited'
  s.homepage = 'https://domains.domains'
  s.license = 'AGPL-3.0'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/heathermhuang/dombot.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
