Pod::Spec.new do |s|
  s.name             = 'GlobalDriverBackground'
  s.version          = '0.1.0'
  s.summary          = 'Background location tracking and persistent upload queue for Global Driver.'
  s.description      = 'Capacitor 8 iOS plugin for background location tracking with a SQLite queue and Keychain-protected credentials.'
  s.license          = { :type => 'UNLICENSED' }
  s.author           = 'Global Driver'
  s.homepage         = 'https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega'
  s.source           = { :git => 'https://github.com/williansss06-cpu/Aplicativo-Global---Baixa-de-entrega.git', :tag => s.version.to_s }
  s.ios.deployment_target = '15.0'
  s.swift_version    = '5.9'
  s.source_files     = 'ios/Sources/GlobalDriverBackground/**/*.swift'
  s.frameworks       = 'CoreLocation', 'Security', 'UIKit'
  s.dependency       'Capacitor', '~> 8.0'
end
