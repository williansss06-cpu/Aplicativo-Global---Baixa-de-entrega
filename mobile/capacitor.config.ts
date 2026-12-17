import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'br.com.globaldriver.app',
  appName: 'Global Driver',
  webDir: 'www',
  bundledWebRuntime: false,
  backgroundColor: '#111417',
  ios: {
    contentInset: 'automatic',
    backgroundColor: '#111417',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
