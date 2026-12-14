export const FIREBASE_HOSTING_URL = 'https://meeting-pulse-app.web.app/';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDkre3Dht6be_s1XAX3OzW9bbqF03kylv8',
  authDomain: 'meeting-pulse-app.firebaseapp.com',
  projectId: 'meeting-pulse-app',
  storageBucket: 'meeting-pulse-app.firebasestorage.app',
  messagingSenderId: '824090423590',
  appId: '1:824090423590:web:33fbd0434af7ca7ac391e7'
} as const;

export const FIREBASE_VAPID_KEY =
  'BGr469kNOKj5FxgSUb4CFAb5f1ViKwTUfd6Hltwxdkh-bjqVZGDzQHIaUQD_YedT7E0MxSzQQTVwTChhehFUlco';

export function isFirebaseConfigured(): boolean {
  return Boolean(
    FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.appId
  );
}
