Pod::Spec.new do |s|
  s.name           = 'EthpayGuard'
  s.version        = '1.0.0'
  s.summary        = 'EthPay native guard'
  s.description    = 'The clock nobody can set, shared by the PIN wait, the auto-lock and the 24-hour window.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
