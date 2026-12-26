Pod::Spec.new do |s|
  s.name           = 'EthpayCloud'
  s.version        = '1.0.0'
  s.summary        = 'EthPay cloud backup'
  s.description    = 'The encrypted backup of a secret phrase, kept in the app\'s own iCloud container.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CloudKit'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
